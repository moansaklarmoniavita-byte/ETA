"""Temporary ETA Portal Assist (Playwright + visible Chrome).

Workaround while waiting for a corporate e-Seal USB token (needed for ERP API
submissionChannel=1 without ISFX305). Uses the official ETA web portal
(invoicing.eta.gov.eg, submissionChannel=3) inside a real visible Google Chrome
window so the user logs in once manually and completes ITIDA signing/PIN
themselves. Never stores portal passwords, token PINs, or bypasses CAPTCHAs.
"""
import argparse
import json
import os
import re
import sys
import time
import unicodedata
from typing import Any, Optional

import requests
from playwright.sync_api import Page, TimeoutError as PwTimeout, sync_playwright

from dpapi_store import DB_DIR, LocalStore

PORTAL_BASE = "https://invoicing.eta.gov.eg"
PROFILE_DIR = os.path.join(DB_DIR, "portal_profile")
DEBUG_FILE = os.path.join(DB_DIR, "portal_debug.json")

GOV_AR_TO_NORM = str.maketrans("أإآىة", "ااايه")


def norm_ar(text: str) -> str:
    s = unicodedata.normalize("NFKC", str(text or "")).strip().lower()
    s = re.sub(r"[\u064b-\u065f\u0670]", "", s)  # strip tashkeel
    s = s.translate(GOV_AR_TO_NORM)
    s = re.sub(r"\s+", " ", s)
    return s


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def dump_debug(page: Page, stage: str, err: str) -> None:
    try:
        snapshot = page.evaluate(
            """() => {
                const vis = (el) => {
                    const r = el.getBoundingClientRect();
                    return r.width > 0 && r.height > 0;
                };
                const pick = (sel) => Array.from(document.querySelectorAll(sel))
                    .filter(vis)
                    .slice(0, 60)
                    .map(el => ({
                        tag: el.tagName.toLowerCase(),
                        text: (el.innerText || el.textContent || "").trim().slice(0, 80),
                        placeholder: el.getAttribute("placeholder") || "",
                        aria: el.getAttribute("aria-label") || "",
                        role: el.getAttribute("role") || "",
                        id: el.id || "",
                        name: el.getAttribute("name") || "",
                        cls: (typeof el.className === "string" ? el.className : "").slice(0, 60),
                    }));
                return {
                    url: location.href,
                    title: document.title,
                    buttons: pick("button, [role='button']"),
                    inputs: pick("input, textarea, select"),
                    combos: pick("[role='combobox'], .ms-Dropdown, .ms-ComboBox"),
                };
            }"""
        )
        snapshot["stage"] = stage
        snapshot["error"] = err
        os.makedirs(DB_DIR, exist_ok=True)
        with open(DEBUG_FILE, "w", encoding="utf-8") as f:
            json.dump(snapshot, f, ensure_ascii=False, indent=2)
        log(f"ℹ تم حفظ تشخيص الصفحة في: {DEBUG_FILE}")
    except Exception as exc:
        log(f"! تعذر حفظ ملف التشخيص: {exc}")


def check_live_agent_running() -> bool:
    if os.name != "nt":
        return False
    import subprocess

    try:
        out = subprocess.check_output(
            ["tasklist", "/FI", "IMAGENAME eq ETA-Signing-Agent.exe", "/NH"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        return "ETA-Signing-Agent.exe" in out
    except Exception:
        return False


class ErpQueueClient:
    def __init__(self, store: LocalStore):
        self.server_url = (store.get_config("server_url", "") or "").rstrip("/")
        self.api_key = store.get_secret("agent_api_key")
        if not self.server_url or not self.api_key:
            raise RuntimeError(
                "إعدادات الـ ERP أو Agent API Key غير محفوظة محلياً. شغّل ETA-Signing-Agent.exe واحفظ الإعدادات أولاً."
            )

    def _headers(self) -> dict:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "User-Agent": "ETA-Portal-Assist/1.0",
        }

    def claim_next_job(self) -> Optional[dict]:
        resp = requests.post(
            f"{self.server_url}/api/agent/jobs/next",
            headers=self._headers(),
            json={"hostname": f"{os.environ.get('COMPUTERNAME', 'local')}-portal-assist"},
            timeout=20,
        )
        if resp.status_code == 204:
            return None
        resp.raise_for_status()
        return resp.json().get("job")

    def report_result(self, job_id: str, payload: dict) -> None:
        resp = requests.post(
            f"{self.server_url}/api/agent/jobs/{job_id}/result",
            headers=self._headers(),
            json=payload,
            timeout=25,
        )
        resp.raise_for_status()


def _is_login_url(url: str) -> bool:
    u = (url or "").lower()
    return "id.eta.gov.eg" in u or "/login" in u or "/account/login" in u


def _portal_has_ui(page: Page) -> bool:
    try:
        txt = page.inner_text("body")
    except Exception:
        return False
    markers = (
        "نسخة الوثيقة",
        "نوع المستند",
        "وثيقة جديدة",
        "الوثائق الأخيرة",
        "Document Version",
        "New Document",
        "INVOICES",
        "مرحبا بكم في منظومة",
    )
    return any(m in txt for m in markers)


def _ensure_arabic(page: Page, log_fn=log) -> None:
    try:
        body_txt = page.inner_text("body")[:800]
        if any(k in body_txt for k in ("Document Version", "New Document", "INVOICES", "Recent Documents")):
            for lbl in ("عربى", "عربي"):
                ar_btn = page.get_by_text(lbl, exact=True)
                if ar_btn.count() > 0 and ar_btn.first.is_visible():
                    ar_btn.first.click()
                    time.sleep(1.5)
                    log_fn("✓ تم التحويل للواجهة العربية.")
                    return
    except Exception:
        pass


def _safe_goto(page: Page, url: str, retries: int = 3) -> None:
    for attempt in range(1, retries + 1):
        try:
            page.goto(url, wait_until="domcontentloaded", timeout=45000)
            return
        except Exception as exc:
            msg = str(exc)
            if "interrupted by another navigation" in msg and attempt < retries:
                time.sleep(1.5)
                try:
                    page.wait_for_load_state("domcontentloaded", timeout=15000)
                except Exception:
                    pass
                continue
            raise


def wait_for_login(page: Page, timeout_sec: int = 300, log_fn=log) -> None:
    log_fn("فتح بوابة الضرائب...")
    _safe_goto(page, f"{PORTAL_BASE}/newdocument")

    notified_login = False
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        time.sleep(1.2)
        cur = page.url or ""
        if _is_login_url(cur):
            if not notified_login:
                notified_login = True
                log_fn("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
                log_fn("سجّل دخولك يدوياً في نافذة Chrome اللي اتفتحت (الجلسة هتتحفظ).")
                log_fn("البرنامج مش بيطلب ولا بيحفظ الإيميل أو الباسورد أو الـ PIN.")
                log_fn("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
            continue
        if cur.lower().startswith(PORTAL_BASE) and _portal_has_ui(page):
            _ensure_arabic(page, log_fn=log_fn)
            log_fn("✓ تم التحقق من تسجيل الدخول والواجهة جاهزة.")
            return
    raise TimeoutError("انتهت مهلة انتظار تحميل بوابة الضرائب أو تسجيل الدخول.")


def click_visible_text(page: Page, candidates: list[str], exact: bool = False, timeout: int = 8000) -> bool:
    for text in candidates:
        for loc in (
            page.get_by_role("button", name=text, exact=exact),
            page.get_by_text(text, exact=exact),
        ):
            try:
                count = loc.count()
                for i in range(count):
                    el = loc.nth(i)
                    if el.is_visible():
                        el.scroll_into_view_if_needed(timeout=timeout)
                        el.click(timeout=timeout)
                        return True
            except Exception:
                continue
    return False


def pick_fluent_option(page: Page, option_text: str, timeout: int = 7000, code_exact: bool = False) -> bool:
    """Select an option from an open Fluent UI Callout/Listbox portal.

    When code_exact=True (used for unit codes like EA, tax codes like T1/V009,
    and EGS), matches strictly on a whole code token so 'EA' never matches 'ANN (Year)'.
    """
    target = norm_ar(option_text)
    token_pat = re.compile(rf"(?:^|[\s(\-/]){re.escape(target)}(?:$|[\s)\-/])")
    deadline = time.time() + timeout / 1000.0
    selector = (
        ".ms-Layer--fixed [role='option'], "
        ".ms-Callout [role='option'], "
        "button.ms-ComboBox-option, "
        "button.ms-Dropdown-item, "
        "[role='option']"
    )
    while time.time() < deadline:
        opts = page.locator(selector)
        count = opts.count()
        if count > 0:
            # 1. Exact normalized match (or starts with code/label followed by space/newline)
            for i in range(count):
                el = opts.nth(i)
                try:
                    if not el.is_visible():
                        continue
                    txt = norm_ar(el.inner_text())
                    if txt == target or txt.startswith(target + "\n") or txt.startswith(target + " "):
                        el.scroll_into_view_if_needed()
                        el.click()
                        return True
                except Exception:
                    continue
            # 2. Whole-token match for short codes (EA, T1, V009, EGS) — prevents 'ea' matching 'year'
            if code_exact:
                for i in range(count):
                    el = opts.nth(i)
                    try:
                        if not el.is_visible():
                            continue
                        txt = norm_ar(el.inner_text())
                        if token_pat.search(txt):
                            el.scroll_into_view_if_needed()
                            el.click()
                            return True
                    except Exception:
                        continue
            else:
                # 3. Substring normalized match (for Arabic names/cities/items)
                for i in range(count):
                    el = opts.nth(i)
                    try:
                        if not el.is_visible():
                            continue
                        txt = norm_ar(el.inner_text())
                        if target in txt or (len(txt) >= 3 and txt in target):
                            el.scroll_into_view_if_needed()
                            el.click()
                            return True
                    except Exception:
                        continue
        time.sleep(0.2)
    return False


def _open_fluent_control(control) -> None:
    """Open a Fluent UI .ms-ComboBox or .ms-Dropdown reliably without pressing Escape."""
    caret = control.locator("button.ms-ComboBox-CaretDown-button").first
    if caret.count() > 0 and caret.is_visible():
        caret.scroll_into_view_if_needed()
        caret.click()
        return
    control.scroll_into_view_if_needed()
    control.click()


def _select_unit_type(page: Page, unit_combo, unit_type: str) -> bool:
    """Select a unit code (e.g. EA) from ETA's virtualized Fluent UI ComboBox.

    ETA's unit list is NOT filtered by typing (typing 'EA' triggers inline RTL
    autocomplete like 'aEEA' and previously substring-matched 'ANN Years ( yr )').
    Instead, open the caret, scroll the virtualized listbox until an option
    strictly starting with the code token (e.g. 'EA each (ST) ( ST )') appears,
    and click it.
    """
    code = unit_type.strip().upper()
    prefix_pat = re.compile(rf"^{re.escape(code)}(?:\s|\(|$)")

    inp = unit_combo.locator("input.ms-ComboBox-Input").first
    cur_val = (inp.input_value() if inp.count() > 0 else "") or ""
    if prefix_pat.search(cur_val.strip().upper()):
        return True

    _open_fluent_control(unit_combo)
    time.sleep(0.45)

    def _try_click_exact() -> bool:
        opts = page.locator(".ms-Callout button.ms-ComboBox-option, .ms-Layer--fixed [role='option']")
        cnt = opts.count()
        for i in range(cnt):
            el = opts.nth(i)
            try:
                txt = (el.inner_text() or "").strip().upper()
                if prefix_pat.search(txt):
                    el.scroll_into_view_if_needed()
                    el.click()
                    time.sleep(0.35)
                    return True
            except Exception:
                continue
        return False

    if _try_click_exact():
        return True

    # Find the actual scrollable ancestor of the open option buttons and walk downward
    first_opt = page.locator(".ms-Callout button.ms-ComboBox-option, .ms-Layer--fixed [role='option']").first
    if first_opt.count() > 0:
        try:
            first_opt.evaluate(
                """el => {
                    let p = el.parentElement;
                    while (p && p !== document.body) {
                        if (p.scrollHeight > p.clientHeight + 10) { p.scrollTop = 0; break; }
                        p = p.parentElement;
                    }
                }"""
            )
        except Exception:
            pass
        time.sleep(0.25)
        for _ in range(45):
            if _try_click_exact():
                return True
            try:
                moved = first_opt.evaluate(
                    """el => {
                        let p = el.parentElement;
                        while (p && p !== document.body) {
                            if (p.scrollHeight > p.clientHeight + 10) {
                                const before = p.scrollTop;
                                p.scrollTop = before + 320;
                                return p.scrollTop !== before;
                            }
                            p = p.parentElement;
                        }
                        return false;
                    }"""
                )
            except Exception:
                moved = False
            time.sleep(0.2)
            if not moved:
                break

    return _try_click_exact()


def _select_fluent_control(page: Page, control, option_text: str, timeout: int = 7000, code_exact: bool = False) -> bool:
    control.wait_for(state="visible", timeout=10000)
    _open_fluent_control(control)
    time.sleep(0.35)
    if pick_fluent_option(page, option_text, timeout=timeout, code_exact=code_exact):
        time.sleep(0.3)
        return True
    # Fallback: type inside ComboBox input if present (never press Escape inside ms-Panel!)
    inp = control.locator("input.ms-ComboBox-Input").first
    if inp.count() > 0 and inp.is_visible():
        inp.click()
        inp.fill(option_text)
        time.sleep(0.6)
        if pick_fluent_option(page, option_text, timeout=timeout, code_exact=code_exact):
            time.sleep(0.3)
            return True
    return False


def _fill_panel_field(panel, label_regex: str, value: str, fallback_idx: Optional[int] = None):
    """Fill a Fluent UI .ms-TextField inside an .ms-Panel by its exact <label> text."""
    pat = re.compile(label_regex)
    field = panel.locator(".ms-TextField").filter(has=panel.locator("label", has_text=pat)).first
    if field.count() > 0:
        inp = field.locator("input.ms-TextField-field:not([disabled]):not([readonly])").first
    elif fallback_idx is not None:
        inp = panel.locator(".ms-TextField input.ms-TextField-field").nth(fallback_idx)
    else:
        raise RuntimeError(f"تعذر العثور على الحقل: {label_regex}")
    inp.wait_for(state="visible", timeout=8000)
    inp.scroll_into_view_if_needed()
    inp.click()
    inp.fill(str(value))
    return inp


def _click_wizard_continue(page: Page) -> None:
    btn = page.locator("div.navigation button.ms-Button--primary:not(.previousBtn-documentSubmission)").filter(has_text="استمر").first
    if btn.count() == 0:
        btn = page.locator("button.ms-Button--primary:not(.previousBtn-documentSubmission):not(.is-disabled)").filter(has_text="استمر").first
    btn.wait_for(state="visible", timeout=15000)
    btn.scroll_into_view_if_needed()
    btn.click()


def _dismiss_teaching_bubble(page: Page) -> None:
    try:
        close_btn = page.locator(".ms-TeachingBubble-closebutton, button.ms-Callout-closeButton").first
        if close_btn.count() > 0 and close_btn.is_visible():
            close_btn.click()
            time.sleep(0.3)
    except Exception:
        pass


def start_new_simple_invoice_v1(page: Page, log_fn=log) -> None:
    log_fn("1/4 فتح وثيقة جديدة (فاتورة v1.0 بسيطة)...")
    already_ready = False
    try:
        if "/newdocument" in (page.url or "").lower():
            nd = page.locator(".newDocumentPart")
            if nd.count() > 0 and nd.first.is_visible():
                already_ready = True
    except Exception:
        already_ready = False

    if not already_ready:
        _safe_goto(page, f"{PORTAL_BASE}/newdocument")
        if _is_login_url(page.url):
            wait_for_login(page, log_fn=log_fn)
            if "/newdocument" not in (page.url or "").lower():
                _safe_goto(page, f"{PORTAL_BASE}/newdocument")
        _ensure_arabic(page, log_fn=log_fn)

    nd = page.locator(".newDocumentPart").first
    nd.wait_for(state="visible", timeout=25000)
    time.sleep(0.8)

    # Version ComboBox inside .newDocumentPart (index 0 = نوع المستند, index 1 = نسخة الوثيقة)
    combos = nd.locator(".ms-ComboBox")
    ver_combo = combos.nth(1) if combos.count() >= 2 else nd.locator(".ms-ComboBox").last
    ver_inp = ver_combo.locator("input.ms-ComboBox-Input").first
    cur_ver = (ver_inp.input_value() if ver_inp.count() > 0 else ver_combo.inner_text()) or ""
    if "1.0" not in cur_ver:
        if not _select_fluent_control(page, ver_combo, "v 1.0"):
            raise RuntimeError("تعذر اختيار نسخة الوثيقة v 1.0")

    # Subtype Dropdown inside .DocumentSubTypeSelector
    subtype_dd = page.locator(".DocumentSubTypeSelector .ms-Dropdown").first
    cur_sub = subtype_dd.inner_text() if subtype_dd.count() > 0 else ""
    if "بسيطة" not in cur_sub:
        if not _select_fluent_control(page, subtype_dd, "فاتورة بسيطة"):
            raise RuntimeError("تعذر اختيار النوع الفرعي (فاتورة بسيطة)")

    time.sleep(0.4)
    # Click enabled Start button ("ابدأ") — ignore the disabled template Start button (.is-disabled)
    start_btn = page.locator("button.ms-Button--primary:not(.is-disabled)").filter(has_text="ابدأ").first
    start_btn.wait_for(state="visible", timeout=10000)
    start_btn.click()

    page.wait_for_url("**/documentSubmission**", timeout=25000)
    page.locator("button#wizard_BasicInfo[role='tab']").first.wait_for(state="visible", timeout=25000)
    time.sleep(0.8)

    # Step 1: leave internalID & issueDate as auto per user workflow, click استمر
    _click_wizard_continue(page)
    page.locator("div.receiver .edit_address button.ms-pencilIcon").first.wait_for(state="visible", timeout=20000)
    time.sleep(0.6)


def fill_buyer_step(page: Page, doc: dict, log_fn=log) -> None:
    log_fn("2/4 تعبئة بيانات المشتري والعنوان...")
    receiver = doc.get("receiver") or {}
    buyer_type = str(receiver.get("type") or "P").upper()
    # Portal ComboBox options use no hamza: اعمال / شخص / اجنبي
    type_label = {"P": "شخص", "B": "اعمال", "F": "اجنبي"}.get(buyer_type, "شخص")

    # All 4 wizard tabpanels stay mounted in DOM — pick the interactive Step 2 .receiver (has .edit_address)
    buyer_box = page.locator("div.receiver").filter(has=page.locator(".edit_address")).first
    buyer_box.wait_for(state="visible", timeout=15000)

    type_combo = buyer_box.locator(".issuer_line .ms-ComboBox").first
    cur_type = norm_ar(type_combo.locator("input.ms-ComboBox-Input").first.input_value())
    if cur_type != norm_ar(type_label):
        if not _select_fluent_control(page, type_combo, type_label):
            raise RuntimeError(f"تعذر تغيير نوع المشتري إلى: {type_label}")
        time.sleep(0.6)

    buyer_name = str(receiver.get("name") or "").strip()
    buyer_id = str(receiver.get("id") or "").strip()
    addr = receiver.get("address") or {}

    if buyer_type == "B" and buyer_id:
        reg_inp = buyer_box.locator(".issuer_line input.ms-TextField-field").first
        reg_inp.fill(buyer_id)
        buyer_box.locator("button.btn-search").first.click()
        time.sleep(1.8)
    else:
        # For P (شخص): lower .ViewIDField input starts disabled until upper search + بحث runs
        if buyer_id:
            search_nid = buyer_box.locator(".issuer_line input.ms-TextField-field[placeholder*='الرقم القومي'], .issuer_line input.ms-TextField-field[maxlength='14']").first
            if search_nid.count() > 0 and search_nid.is_visible():
                search_nid.click()
                search_nid.fill(buyer_id)
                buyer_box.locator("button.btn-search").first.click()
                time.sleep(1.5)
        if buyer_name:
            name_inp = buyer_box.locator(".ms-TextField.nameField input.ms-TextField-field").first
            name_inp.wait_for(state="visible", timeout=10000)
            name_inp.click()
            name_inp.fill(buyer_name)

    # Open address drawer (عنوان المشتري)
    buyer_box.locator(".edit_address button.ms-pencilIcon").first.click()
    panel = page.locator(".ms-Panel .ms-Panel-main").last
    panel.wait_for(state="visible", timeout=12000)
    time.sleep(0.6)

    gov = str(addr.get("governate") or "").strip()
    city = str(addr.get("regionCity") or "").strip()
    street = str(addr.get("street") or city or "الشارع الرئيسي").strip()
    bldg = str(addr.get("buildingNumber") or "1").strip()

    # Country ComboBox (index 0). Selecting مصر dynamically converts Gov & City into ComboBoxes!
    country_combo = panel.locator(".ms-ComboBox").nth(0)
    cur_country = norm_ar(country_combo.locator("input.ms-ComboBox-Input").first.input_value())
    if cur_country != norm_ar("مصر"):
        if not _select_fluent_control(page, country_combo, "مصر"):
            raise RuntimeError("تعذر اختيار الدولة: مصر")

    # Wait until Governorate & City become .ms-ComboBox (total >= 3 ComboBoxes)
    deadline = time.time() + 8
    while time.time() < deadline:
        if panel.locator(".ms-ComboBox").count() >= 3:
            break
        time.sleep(0.25)
    if panel.locator(".ms-ComboBox").count() < 3:
        raise RuntimeError("لم تتحول حقول المحافظة والمدينة لقوائم بعد اختيار مصر.")

    if gov:
        if not _select_fluent_control(page, panel.locator(".ms-ComboBox").nth(1), gov):
            raise RuntimeError(f"تعذر اختيار المحافظة: {gov}")
        time.sleep(0.7)
    if city:
        if not _select_fluent_control(page, panel.locator(".ms-ComboBox").nth(2), city):
            raise RuntimeError(f"تعذر اختيار المدينة: {city}")
        time.sleep(0.4)

    # Fill by exact Fluent UI <label> (order after مصر is: 0=رقم المبنى, 1=الدور, 2=الشقة, 3=اسم الشارع)
    _fill_panel_field(panel, r"^\s*رقم المبنى", bldg, fallback_idx=0)
    _fill_panel_field(panel, r"^\s*اسم الشارع\s*\*?\s*$", street, fallback_idx=3)
    time.sleep(0.3)
    # Never press Enter inside .ms-Panel (triggers draft save check HTTP 400); click حفظ directly
    save_btn = panel.locator(".ms-Panel-footer button.ms-Button--primary:not(.is-disabled)").first
    save_btn.wait_for(state="visible", timeout=8000)
    save_btn.click()
    panel.wait_for(state="hidden", timeout=10000)
    time.sleep(0.6)

    _click_wizard_continue(page)
    page.locator("div.documentSubmission_lineItems").first.wait_for(state="visible", timeout=20000)
    time.sleep(0.6)


def fill_lines_step(page: Page, doc: dict, log_fn=log) -> None:
    lines = doc.get("invoiceLines") or []
    log_fn(f"3/4 إضافة البنود ({len(lines)} بند)...")

    items_section = page.locator("div.documentSubmission_lineItems").first
    items_section.wait_for(state="visible", timeout=20000)

    for idx, line in enumerate(lines, start=1):
        item_type = str(line.get("itemType") or "EGS").upper()
        item_code = str(line.get("itemCode") or "").strip()
        qty = str(line.get("quantity") or 1)
        unit_price = str((line.get("unitValue") or {}).get("amountEGP") or 0)
        unit_type = str(line.get("unitType") or "EA").upper()
        disc_rate = float((line.get("discount") or {}).get("rate") or 0)
        log_fn(f"  - بند {idx}/{len(lines)}: {item_code} × {qty} @ {unit_price} ({unit_type})")

        # Ensure any previous drawer finished closing before opening a new line item drawer
        open_panels = page.locator(".ms-Panel .ms-Panel-main")
        if open_panels.count() > 0 and open_panels.first.is_visible():
            open_panels.first.wait_for(state="hidden", timeout=8000)
            time.sleep(0.3)

        # Click top command bar "+ اضافة تفاصيل" button
        add_detail_btn = items_section.locator("button.ms-Button--action.ms-Button--command").filter(has_text="اضافة تفاصيل").first
        if add_detail_btn.count() == 0:
            add_detail_btn = page.locator("button.ms-Button--action.ms-Button--command").filter(has_text="اضافة تفاصيل").first
        add_detail_btn.scroll_into_view_if_needed()
        add_detail_btn.click()

        panel = page.locator(".ms-Panel .ms-Panel-main").last
        panel.wait_for(state="visible", timeout=12000)
        time.sleep(0.6)

        # Code type dropdown (index 0: GS1 / EGS)
        code_dd = panel.locator(".ms-Dropdown").nth(0)
        if item_type == "EGS" and "EGS" not in code_dd.inner_text().upper():
            if not _select_fluent_control(page, code_dd, "EGS", code_exact=True):
                raise RuntimeError("تعذر تحويل نوع الكود من GS1 إلى EGS")
            time.sleep(0.8)

        # EGS search requires "<RIN>-<suffix>" (strip leading "EG-"), then click magnifying glass button!
        search_query = item_code
        if item_type == "EGS" and search_query.upper().startswith("EG-"):
            search_query = search_query[3:]
        item_combo = panel.locator(".ms-ComboBox").nth(0)
        item_inp = item_combo.locator("input.ms-ComboBox-Input").first
        item_inp.click()
        item_inp.fill(search_query)
        time.sleep(0.3)

        # Primary button inside .ms-Panel-content is the search magnifying glass button
        search_btn = panel.locator(".ms-Panel-content button.ms-Button--primary").first
        search_btn.click()
        time.sleep(0.8)

        # Select matching option from .ms-Callout
        if not pick_fluent_option(page, item_code, timeout=9000):
            if not pick_fluent_option(page, search_query, timeout=4000):
                raise RuntimeError(f"لم يُعثر على الصنف في البوابة بعد البحث بـ {search_query}")
        time.sleep(0.8)

        # Quantity (#1_quantity_fields is stable; label fallback for safety)
        qty_inp = panel.locator("[id='1_quantity_fields']").first
        if qty_inp.count() > 0 and qty_inp.is_visible():
            qty_inp.scroll_into_view_if_needed()
            qty_inp.click()
            qty_inp.fill(qty)
        else:
            _fill_panel_field(panel, r"^\s*الكمية", qty, fallback_idx=2)

        # Unit Type ComboBox (index 1 inside .ms-Panel) — scroll virtualized list for exact code prefix
        unit_combo = panel.locator(".ms-ComboBox").nth(1)
        if not _select_unit_type(page, unit_combo, unit_type):
            raise RuntimeError(f"تعذر اختيار نوع الوحدة: {unit_type}")

        # Unit Price EGP (#1_amountEGPCustom is stable; label fallback for safety)
        price_inp = panel.locator("[id='1_amountEGPCustom']").first
        if price_inp.count() > 0 and price_inp.is_visible():
            price_inp.scroll_into_view_if_needed()
            price_inp.click()
            price_inp.fill(unit_price)
        else:
            price_inp = _fill_panel_field(panel, r"^\s*سعر الوحدة", unit_price, fallback_idx=4)
        price_inp.press("Tab")
        time.sleep(0.3)

        if disc_rate > 0:
            disc_inp = _fill_panel_field(panel, r"^\s*خصم", str(disc_rate), fallback_idx=6)
            disc_inp.press("Tab")
            time.sleep(0.3)

        # Add taxes: .ms-Panel button.ms-Button--action .last = "+ أضف الضريبة"
        taxable_items = line.get("taxableItems") or []
        for t_idx, tax in enumerate(taxable_items):
            t_type = str(tax.get("taxType") or "T1")
            t_sub = str(tax.get("subType") or "V009")
            t_rate = str(tax.get("rate") if tax.get("rate") is not None else 14)

            add_tax_btn = panel.locator("button.ms-Button--action").filter(has_text="أضف الضريبة").first
            if add_tax_btn.count() == 0:
                add_tax_btn = panel.locator("button.ms-Button--action").last
            add_tax_btn.scroll_into_view_if_needed()
            add_tax_btn.click()
            time.sleep(0.6)

            tax_row = panel.locator(".ms-DetailsRow").nth(t_idx)
            tax_row.wait_for(state="visible", timeout=8000)

            type_dd = tax_row.locator(".ms-Dropdown").nth(0)
            if not _select_fluent_control(page, type_dd, t_type, code_exact=True):
                raise RuntimeError(f"تعذر اختيار نوع الضريبة: {t_type}")
            time.sleep(0.5)

            # Selecting T1 auto-defaults subtype to V009; only open if needed
            sub_dd = tax_row.locator(".ms-Dropdown").nth(1)
            if t_sub.upper() not in sub_dd.inner_text().upper():
                if not _select_fluent_control(page, sub_dd, t_sub, code_exact=True):
                    raise RuntimeError(f"تعذر اختيار النوع الفرعي للضريبة: {t_sub}")
                time.sleep(0.3)

            rate_inp = tax_row.locator(".ms-TextField input.ms-TextField-field").nth(0)
            rate_inp.click()
            rate_inp.fill(t_rate)
            rate_inp.press("Tab")
            time.sleep(0.4)

        # Commit line item (+ أضف) inside drawer footer
        add_btn = panel.locator(".ms-Panel-footer button.ms-Button--primary").first
        add_btn.scroll_into_view_if_needed()
        add_btn.click()
        panel.wait_for(state="hidden", timeout=12000)
        time.sleep(0.8)

    _click_wizard_continue(page)
    page.locator("div.summarySubmission").first.wait_for(state="visible", timeout=20000)
    time.sleep(0.8)


def finalize_step(page: Page, mode: str, internal_id: str, log_fn=log) -> tuple[str, str]:
    """Return (eta_status, message)."""
    _dismiss_teaching_bubble(page)

    if mode == "draft":
        log_fn(f"4/4 حفظ الفاتورة {internal_id} كمسودة على البوابة...")
        save_btn = page.locator(
            "div.navigation button.ms-Button--hasMenu[aria-roledescription='split button']"
        ).first
        if save_btn.count() == 0:
            save_btn = page.locator("div.navigation button").filter(has_text="حفظ").first
        save_btn.wait_for(state="visible", timeout=10000)

        saved_info: dict[str, Any] = {}
        try:
            with page.expect_response(
                lambda r: "/api/v1/documents/drafts" in r.url and r.request.method == "POST",
                timeout=15000,
            ) as resp_info:
                save_btn.click()
            resp = resp_info.value
            if resp.ok:
                saved_info = resp.json()
            else:
                raise RuntimeError(f"فشل حفظ المسودة (HTTP {resp.status}): {resp.text()[:300]}")
        except PwTimeout:
            # Fallback to checking UI confirmation text
            time.sleep(1.5)
            body = page.inner_text("body")
            if "مسودة (جاهزة)" in body or "تم الحفظ" in body:
                return "PortalDraft", "تم حفظ المسودة (جاهزة) على بوابة الضرائب — وقّع حتى 10 مسودات بـ PIN واحد."
            raise RuntimeError("لم تصل استجابة تأكيد حفظ المسودة من بوابة الضرائب.")

        draft_id = saved_info.get("draftId", "")
        ready = saved_info.get("isSubmissionReady", False)
        errors = saved_info.get("errors") or []
        if errors or not ready:
            raise RuntimeError(f"المسودة اتحفظت #{draft_id} لكن غير جاهزة: {errors}")
        return "PortalDraft", f"تم حفظ المسودة جاهزة (#{draft_id}) — ادخل (مسودة) ووقّع حتى 10 فواتير بـ PIN واحد!"

    log_fn(f"4/4 فتح نافذة التوقيع للفاتورة {internal_id} — اختر الشهادة وادخل الـ PIN يدوياً...")
    sign_btn = page.locator("div.navigation button.ms-Button--primary").filter(has_text="تسجيل وإرسال").first
    sign_btn.wait_for(state="visible", timeout=10000)
    sign_btn.click()
    log_fn("⏳ في انتظار إكمال التوقيع (Sign Now + PIN) خلال 3 دقائق...")
    deadline = time.time() + 180
    while time.time() < deadline:
        time.sleep(2)
        try:
            body = page.inner_text("body")
            if "تم ارسال المستند" in body or "تم إرسال المستند" in body or "Document Submitted" in body:
                log_fn(f"✓ تم إرسال الفاتورة {internal_id} بنجاح عبر البوابة!")
                return "PortalSubmitted", "تم الإرسال والتوقيع بنجاح عبر بوابة الضرائب."
        except Exception:
            pass
    raise TimeoutError("انتهت مهلة انتظار إكمال التوقيع (3 دقائق).")


def run_portal_assist(
    mode: str,
    max_jobs: int,
    probe_only: bool,
    log_fn=log,
    stop_evt=None,
    ask_manual_fn=None,
) -> None:
    if check_live_agent_running():
        log_fn("⚠ تحذير: ETA-Signing-Agent.exe شغّال حالياً! أوقفه أو اقفله عشان ما يسحبش الفواتير للـ API ويرجع ISFX305.")
        if ask_manual_fn is None:
            input("اضغط Enter بعد إيقاف ETA-Signing-Agent.exe للمتابعة... ")
        else:
            log_fn("انتظرنا 5 ثواني — لو شغّال اقفله عشان ما يسحبش المهام قبله.")
            time.sleep(5)

    store = LocalStore()
    os.makedirs(PROFILE_DIR, exist_ok=True)

    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            user_data_dir=PROFILE_DIR,
            channel="chrome",
            headless=False,
            viewport={"width": 1366, "height": 840},
            locale="ar-EG",
        )
        try:
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            wait_for_login(page, log_fn=log_fn)

            if probe_only:
                if "/newdocument" not in (page.url or "").lower():
                    _safe_goto(page, f"{PORTAL_BASE}/newdocument")
                    time.sleep(2)
                _ensure_arabic(page, log_fn=log_fn)
                dump_debug(page, "probe_newdocument", "ok")
                log_fn(f"✓ اكتمل اختبار الدخول وفحص عناصر البوابة وحُفظ التشخيص في: {DEBUG_FILE}")
                if ask_manual_fn is None:
                    input("اضغط Enter لإغلاق المتصفح... ")
                else:
                    while stop_evt is not None and not stop_evt.is_set():
                        time.sleep(0.5)
                return

            erp = ErpQueueClient(store)
            log_fn(f"جاهز لسحب الفواتير من {erp.server_url} (الوضع: {mode})")
            done = 0
            while (max_jobs <= 0 or done < max_jobs) and not (stop_evt is not None and stop_evt.is_set()):
                job = erp.claim_next_job()
                if not job:
                    log_fn("لا توجد فواتير منتظرة حالياً... انتظار 8 ثواني.")
                    for _ in range(16):
                        if stop_evt is not None and stop_evt.is_set():
                            break
                        time.sleep(0.5)
                    continue

                job_id = job["id"]
                internal_id = job.get("invoiceInternalId", "")
                doc = job.get("etaPayload") or {}
                log_fn(f"▶ استلام مهمة {job_id[:8]} للفاتورة {internal_id}")
                try:
                    start_new_simple_invoice_v1(page, log_fn=log_fn)
                    fill_buyer_step(page, doc, log_fn=log_fn)
                    fill_lines_step(page, doc, log_fn=log_fn)
                    eta_status, msg = finalize_step(page, mode, internal_id, log_fn=log_fn)
                    erp.report_result(
                        job_id,
                        {
                            "status": "completed",
                            "invoiceStatus": "submitted",
                            "etaStatus": eta_status,
                            "resultPayload": {"mode": f"PORTAL_{mode.upper()}", "message": msg},
                        },
                    )
                    log_fn(f"✓ {internal_id}: {msg}")
                    done += 1
                except Exception as exc:
                    err = str(exc)
                    log_fn(f"✗ توقف عند {internal_id}: {err}")
                    dump_debug(page, internal_id, err)
                    log_fn("ℹ يمكنك إكمال الفاتورة يدوياً في Chrome المفتوح الآن.")
                    if ask_manual_fn is not None:
                        choice = ask_manual_fn(internal_id, err)
                    else:
                        choice = input("اكتب 's' لو كملتها وأرسلتها يدوياً، أو اضغط Enter لتسجيلها كـ failed: ").strip().lower()
                    if choice == "s":
                        erp.report_result(
                            job_id,
                            {
                                "status": "completed",
                                "invoiceStatus": "submitted",
                                "etaStatus": "PortalManualFinish",
                                "resultPayload": {"mode": "PORTAL_MANUAL_FINISH"},
                            },
                        )
                        log_fn(f"✓ تم تسجيل {internal_id} كمرسلة يدوياً.")
                    else:
                        erp.report_result(
                            job_id,
                            {
                                "status": "failed",
                                "invoiceStatus": "failed",
                                "errorMessage": f"Portal Assist: {err}"[:900],
                            },
                        )
                        log_fn(f"✗ تم تسجيل {internal_id} كـ failed.")
                    done += 1
            log_fn("تم إيقاف المساعد المؤقت.")
        finally:
            ctx.close()


def run_gui() -> None:
    import queue
    import threading
    import tkinter as tk
    from tkinter import messagebox, ttk

    root = tk.Tk()
    root.title("ETA Portal Assist — حل مؤقت عبر بوابة الضرائب")
    root.geometry("780x540")

    log_q: "queue.Queue[str]" = queue.Queue()
    stop_evt = threading.Event()
    worker_ref: dict[str, Optional[threading.Thread]] = {"t": None}

    def ui_log(msg: str) -> None:
        log_q.put(f"[{time.strftime('%H:%M:%S')}] {msg}")

    def ask_manual(internal_id: str, err: str) -> str:
        ev = threading.Event()
        ans = {"v": "f"}

        def _prompt():
            ok = messagebox.askyesno(
                f"توقف عند {internal_id}",
                f"حدث توقف:\n{err[:300]}\n\n"
                "هل أكملت الفاتورة وأرسلتها يدوياً في نافذة Chrome؟\n"
                "• نعم = تسجيلها كمُرسلة\n"
                "• لا = تسجيلها كـ failed",
                parent=root,
            )
            ans["v"] = "s" if ok else "f"
            ev.set()

        root.after(0, _prompt)
        ev.wait()
        return ans["v"]

    header = ttk.Frame(root)
    header.pack(fill="x", padx=12, pady=(12, 4))
    ttk.Label(header, text="ETA Portal Assist — بوابة الضرائب (مؤقت)", font=("Segoe UI", 13, "bold")).pack(side="right")
    status_var = tk.StringVar(value="متوقف")
    ttk.Label(header, textvariable=status_var, font=("Segoe UI", 10, "bold")).pack(side="left")

    opts = ttk.LabelFrame(root, text="الإعدادات")
    opts.pack(fill="x", padx=12, pady=6)
    mode_var = tk.StringVar(value="draft")
    ttk.Radiobutton(opts, text="حفظ كمسودات (موصى به — وقّع حتى 10 مسودات بـ PIN واحد)", variable=mode_var, value="draft").pack(anchor="e", padx=10, pady=3)
    ttk.Radiobutton(opts, text="توقيع مباشر فاتورة بفاتورة (أنت تختار الشهادة وتدخل الـ PIN)", variable=mode_var, value="sign").pack(anchor="e", padx=10, pady=3)
    note = ttk.Label(opts, text="تأكد إن ETA-Signing-Agent.exe متوقف قبل البدء. لا يُحفظ الباسورد أو الـ PIN.", foreground="#555", font=("Segoe UI", 9))
    note.pack(anchor="e", padx=10, pady=(2, 6))

    btns = ttk.Frame(root)
    btns.pack(fill="x", padx=12, pady=6)

    def start_job(probe_only: bool = False) -> None:
        t = worker_ref["t"]
        if t and t.is_alive():
            return
        stop_evt.clear()
        status_var.set("جاري التشغيل..." if not probe_only else "اختبار الدخول...")
        start_btn.config(state="disabled")
        probe_btn.config(state="disabled")
        stop_btn.config(state="normal")
        mode = mode_var.get()

        def _target():
            try:
                run_portal_assist(mode, 10 if mode == "draft" else 5, probe_only, log_fn=ui_log, stop_evt=stop_evt, ask_manual_fn=ask_manual)
            except Exception as exc:
                ui_log(f"✗ خطأ: {exc}")
            finally:
                root.after(0, lambda: (
                    status_var.set("متوقف"),
                    start_btn.config(state="normal"),
                    probe_btn.config(state="normal"),
                    stop_btn.config(state="disabled"),
                ))

        wt = threading.Thread(target=_target, daemon=True)
        worker_ref["t"] = wt
        wt.start()

    def stop_job() -> None:
        stop_evt.set()
        ui_log("جاري الإيقاف...")

    start_btn = ttk.Button(btns, text="بدء التشغيل", command=lambda: start_job(False))
    start_btn.pack(side="right", padx=4)
    probe_btn = ttk.Button(btns, text="اختبار الدخول وفحص البوابة", command=lambda: start_job(True))
    probe_btn.pack(side="right", padx=4)
    stop_btn = ttk.Button(btns, text="إيقاف", command=stop_job, state="disabled")
    stop_btn.pack(side="right", padx=4)

    log_frame = ttk.LabelFrame(root, text="سجل النشاط")
    log_frame.pack(fill="both", expand=True, padx=12, pady=(4, 12))
    txt = tk.Text(log_frame, wrap="word", font=("Segoe UI", 10))
    txt.pack(fill="both", expand=True, padx=6, pady=6)
    txt.tag_configure("rtl", justify="right")

    def drain() -> None:
        while not log_q.empty():
            line = log_q.get_nowait()
            txt.insert("end", line + "\n", "rtl")
            txt.see("end")
        root.after(200, drain)

    def on_close() -> None:
        stop_evt.set()
        root.destroy()

    root.protocol("WM_DELETE_WINDOW", on_close)
    ui_log("جاهز! اضغط (اختبار الدخول وفحص البوابة) أول مرة لتسجيل دخولك في Chrome.")
    drain()
    root.mainloop()


def main() -> None:
    parser = argparse.ArgumentParser(description="Temporary ETA Portal Assist (submissionChannel=3)")
    parser.add_argument("--mode", choices=["draft", "sign"], default="draft")
    parser.add_argument("--max-jobs", type=int, default=10)
    parser.add_argument("--probe", action="store_true", help="Open portal, login once, dump DOM snapshot")
    parser.add_argument("--menu", action="store_true", help="Interactive CLI menu")
    parser.add_argument("--gui", action="store_true", help="Launch clean Arabic GUI (no CMD window)")
    args = parser.parse_args()

    if args.gui:
        run_gui()
        return

    mode = args.mode
    max_jobs = args.max_jobs
    probe = args.probe

    if args.menu:
        print("=" * 60)
        print("  ETA Portal Assist (حل مؤقت عبر بوابة الضرائب)")
        print("=" * 60)
        print("تأكد إن برنامج ETA-Signing-Agent.exe متوقف قبل المتابعة.\n")
        print("  1 - حفظ كمسودات (موصى به: وقّع حتى 10 مسودات بـ PIN واحد)")
        print("  2 - توقيع مباشر فاتورة بفاتورة")
        print("  3 - اختبار تسجيل الدخول وفحص عناصر البوابة (بدون سحب فواتير)\n")
        choice = input("اكتب 1 أو 2 أو 3 واضغط Enter: ").strip()
        if choice == "1":
            mode, max_jobs, probe = "draft", 10, False
        elif choice == "2":
            mode, max_jobs, probe = "sign", 5, False
        elif choice == "3":
            mode, max_jobs, probe = "draft", 1, True
        else:
            print("اختيار غير صحيح.")
            return

    run_portal_assist(mode, max_jobs, probe)


if __name__ == "__main__":
    main()
