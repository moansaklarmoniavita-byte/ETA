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
            ar_btn = page.get_by_text("عربي", exact=True)
            if ar_btn.count() > 0 and ar_btn.first.is_visible():
                ar_btn.first.click()
                time.sleep(1.5)
                log_fn("✓ تم التحويل للواجهة العربية.")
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


def pick_fluent_option(page: Page, option_text: str, timeout: int = 6000) -> bool:
    target = norm_ar(option_text)
    deadline = time.time() + timeout / 1000.0
    while time.time() < deadline:
        # Fluent UI / Fabric / ARIA listbox options
        opts = page.locator("[role='option'], .ms-Dropdown-item, .ms-ComboBox-option, li[role='option']")
        count = opts.count()
        if count > 0:
            # 1. exact normalized match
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
            # 2. substring normalized match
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
        time.sleep(0.25)
    return False


def open_and_pick_after_label(page: Page, label_text: str, option_text: str, scope=None) -> bool:
    root = scope or page
    try:
        label = root.get_by_text(label_text, exact=False).first
        if label.count() == 0:
            return False
        # Walk up up to 4 ancestors to find a clickable dropdown/combobox
        for depth in range(1, 5):
            container = label.locator(f"xpath=ancestor::div[{depth}]")
            combo = container.locator(
                "[role='combobox'], .ms-Dropdown, .ms-ComboBox, select, button[aria-haspopup='listbox']"
            ).first
            if combo.count() > 0 and combo.is_visible():
                tag = combo.evaluate("el => el.tagName.toLowerCase()")
                if tag == "select":
                    combo.select_option(label=option_text)
                    return True
                combo.scroll_into_view_if_needed()
                combo.click()
                time.sleep(0.35)
                if pick_fluent_option(page, option_text):
                    time.sleep(0.25)
                    return True
                # Some comboboxes allow typing to filter
                inp = container.locator("input").first
                if inp.count() > 0 and inp.is_visible():
                    inp.fill(option_text)
                    time.sleep(0.6)
                    if pick_fluent_option(page, option_text):
                        return True
                    inp.press("Escape")
    except Exception:
        pass
    return False


def fill_after_label(page: Page, label_text: str, value: str, scope=None) -> bool:
    root = scope or page
    try:
        label = root.get_by_text(label_text, exact=False).first
        if label.count() == 0:
            return False
        for depth in range(1, 5):
            container = label.locator(f"xpath=ancestor::div[{depth}]")
            inp = container.locator("input:not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly])").first
            if inp.count() > 0 and inp.is_visible():
                inp.scroll_into_view_if_needed()
                inp.click()
                inp.fill(str(value))
                return True
    except Exception:
        pass
    return False


def start_new_simple_invoice_v1(page: Page, log_fn=log) -> None:
    log_fn("1/4 فتح وثيقة جديدة (فاتورة v1.0 بسيطة)...")
    already_ready = False
    try:
        if "/newdocument" in (page.url or "").lower():
            ver_el = page.get_by_text("نسخة الوثيقة", exact=False)
            if ver_el.count() > 0 and ver_el.first.is_visible():
                already_ready = True
    except Exception:
        already_ready = False

    if not already_ready:
        _safe_goto(page, f"{PORTAL_BASE}/newdocument")
        # If session expired and redirected to login, pause for manual login
        if _is_login_url(page.url):
            wait_for_login(page, log_fn=log_fn)
            if "/newdocument" not in (page.url or "").lower():
                _safe_goto(page, f"{PORTAL_BASE}/newdocument")
        _ensure_arabic(page, log_fn=log_fn)

    page.get_by_text("نسخة الوثيقة", exact=False).first.wait_for(state="visible", timeout=25000)
    time.sleep(0.8)

    # Set version to v 1.0 if currently v 0.9
    if page.get_by_text("v 0.9", exact=False).count() > 0 and page.get_by_text("v 0.9", exact=False).first.is_visible():
        if not open_and_pick_after_label(page, "نسخة الوثيقة", "v 1.0"):
            page.get_by_text("v 0.9", exact=False).first.click()
            time.sleep(0.3)
            if not pick_fluent_option(page, "v 1.0"):
                raise RuntimeError("تعذر اختيار نسخة الوثيقة v 1.0")

    # Set subtype to فاتورة بسيطة
    if not open_and_pick_after_label(page, "النوع الفرعي للفاتورة", "فاتورة بسيطة"):
        if click_visible_text(page, ["إفتراضي", "افتراضي"]):
            time.sleep(0.3)
            if not pick_fluent_option(page, "فاتورة بسيطة"):
                raise RuntimeError("تعذر اختيار النوع الفرعي (فاتورة بسيطة)")

    time.sleep(0.4)
    if not click_visible_text(page, ["ابدأ"], exact=True):
        raise RuntimeError("تعذر الضغط على زر 'ابدأ'")
    page.wait_for_url("**/documentSubmission**", timeout=20000)
    page.get_by_text("معلومات أساسية", exact=False).first.wait_for(state="visible", timeout=20000)
    time.sleep(0.6)

    # Step 1: leave internalID & issueDate as auto per user workflow, click استمر
    if not click_visible_text(page, ["استمر"], exact=False):
        raise RuntimeError("تعذر الانتقال من الخطوة 1 (استمر)")
    page.get_by_text("المُصدر والمستلم", exact=False).first.wait_for(state="visible", timeout=20000)
    time.sleep(0.6)


def fill_buyer_step(page: Page, doc: dict) -> None:
    log("2/4 تعبئة بيانات المشتري والعنوان...")
    receiver = doc.get("receiver") or {}
    buyer_type = str(receiver.get("type") or "P").upper()
    type_label = {"P": "شخص", "B": "أعمال", "F": "أجنبي"}.get(buyer_type, "شخص")

    # Buyer panel sits alongside البائع
    buyer_section = page.locator("xpath=//*[contains(normalize-space(.), 'المشتري')]/ancestor::div[contains(., 'الاسم')][1]")
    scope = buyer_section.first if buyer_section.count() > 0 else page

    # Switch buyer type dropdown (portal defaults to أعمال)
    if buyer_type != "B":
        switched = False
        for cur in ("أعمال", "اعمال"):
            if click_visible_text(page, [cur], exact=True):
                time.sleep(0.3)
                if pick_fluent_option(page, type_label):
                    switched = True
                    break
        if not switched:
            open_and_pick_after_label(page, "المشتري", type_label)
        time.sleep(0.6)

    buyer_name = str(receiver.get("name") or "").strip()
    buyer_id = str(receiver.get("id") or "").strip()
    addr = receiver.get("address") or {}

    if buyer_type == "B" and buyer_id:
        reg_inp = page.locator("input[placeholder*='رقم التسجيل'], input[placeholder*='التسجيل']").first
        if reg_inp.count() > 0 and reg_inp.is_visible():
            reg_inp.fill(buyer_id)
            click_visible_text(page, ["بحث"], exact=False)
            time.sleep(1.5)
    else:
        if buyer_name:
            if not fill_after_label(page, "الاسم *", buyer_name, scope=scope):
                fill_after_label(page, "الاسم", buyer_name, scope=scope)
        if buyer_id:
            if not fill_after_label(page, "الرقم القومي *", buyer_id, scope=scope):
                # Fallback: avoid the top search input if labeled fields aren't scoped
                nid_inputs = page.locator("input[placeholder*='الرقم القومي']")
                if nid_inputs.count() > 0:
                    nid_inputs.first.fill(buyer_id)
                    if not click_visible_text(page, ["بحث"], exact=False):
                        pass
                    time.sleep(1.0)

    # Open address drawer
    if not click_visible_text(page, ["تعديل"], exact=True):
        raise RuntimeError("تعذر فتح نافذة تعديل عنوان المشتري")
    drawer = page.locator(".ms-Panel-main, [role='dialog']").last
    drawer.wait_for(state="visible", timeout=10000)
    time.sleep(0.5)

    gov = str(addr.get("governate") or "").strip()
    city = str(addr.get("regionCity") or "").strip()
    street = str(addr.get("street") or city or "الشارع الرئيسي").strip()
    bldg = str(addr.get("buildingNumber") or "1").strip()

    if not open_and_pick_after_label(page, "الدولة", "مصر", scope=drawer):
        log("! تنبيه: لم يُغيّر حقل الدولة (قد يكون مصر بالفعل).")
    time.sleep(0.4)
    if gov and not open_and_pick_after_label(page, "المحافظة", gov, scope=drawer):
        raise RuntimeError(f"تعذر اختيار المحافظة: {gov}")
    time.sleep(0.6)
    if city and not open_and_pick_after_label(page, "المدينة", city, scope=drawer):
        raise RuntimeError(f"تعذر اختيار المدينة: {city}")
    time.sleep(0.3)
    if not fill_after_label(page, "رقم المبنى", bldg, scope=drawer):
        raise RuntimeError("تعذر إدخال رقم المبنى")
    if not fill_after_label(page, "اسم الشارع", street, scope=drawer):
        raise RuntimeError("تعذر إدخال اسم الشارع")

    # Click حفظ inside drawer
    save_btn = drawer.get_by_role("button", name=re.compile("حفظ")).first
    if save_btn.count() == 0:
        save_btn = drawer.get_by_text("حفظ", exact=True).first
    save_btn.click()
    time.sleep(0.8)

    if not click_visible_text(page, ["استمر"], exact=False):
        raise RuntimeError("تعذر الانتقال من الخطوة 2 إلى البنود (استمر)")
    page.get_by_text("اضافة تفاصيل", exact=False).first.wait_for(state="visible", timeout=20000)
    time.sleep(0.6)


def fill_lines_step(page: Page, doc: dict) -> None:
    lines = doc.get("invoiceLines") or []
    log(f"3/4 إضافة البنود ({len(lines)} بند)...")

    for idx, line in enumerate(lines, start=1):
        log(f"  - بند {idx}: {line.get('itemCode')} × {line.get('quantity')} @ {line.get('unitValue', {}).get('amountEGP')}")
        if not click_visible_text(page, ["اضافة تفاصيل", "إضافة تفاصيل"], exact=False):
            raise RuntimeError(f"تعذر فتح درج إضافة بند #{idx}")
        drawer = page.locator(".ms-Panel-main, [role='dialog']").last
        drawer.wait_for(state="visible", timeout=10000)
        time.sleep(0.5)

        item_type = str(line.get("itemType") or "EGS").upper()
        item_code = str(line.get("itemCode") or "").strip()
        suffix = str(line.get("internalCode") or "").strip()
        if not suffix and item_code.startswith("EG-"):
            parts = item_code.split("-")
            suffix = "-".join(parts[2:]) if len(parts) >= 3 else item_code

        # Switch code type GS1 -> EGS if needed
        if item_type == "EGS":
            gs1_el = drawer.get_by_text("GS1", exact=True)
            if gs1_el.count() > 0 and gs1_el.first.is_visible():
                gs1_el.first.click()
                time.sleep(0.3)
                pick_fluent_option(page, "EGS")
                time.sleep(0.4)

        # Search item code
        search_box = drawer.locator("input[type='text'], input[role='searchbox'], input:not([type])").first
        search_box.click()
        search_box.fill(suffix or item_code)
        time.sleep(0.8)

        # Click search icon if results aren't visible yet
        matched = drawer.get_by_text(item_code, exact=False)
        if matched.count() == 0:
            search_btn = drawer.locator("button[aria-label*='search' i], button[aria-label*='بحث'], .ms-SearchBox-iconContainer").first
            if search_btn.count() > 0:
                search_btn.click()
                time.sleep(1.2)
            else:
                search_box.press("Enter")
                time.sleep(1.2)
            matched = drawer.get_by_text(item_code, exact=False)

        if matched.count() == 0 and suffix:
            matched = drawer.get_by_text(suffix, exact=False)
        if matched.count() == 0:
            raise RuntimeError(f"لم يُعثر على الصنف في البوابة: {item_code}")
        matched.first.scroll_into_view_if_needed()
        matched.first.click()
        time.sleep(0.9)

        qty = str(line.get("quantity") or 1)
        unit_price = str((line.get("unitValue") or {}).get("amountEGP") or 0)
        unit_type = str(line.get("unitType") or "EA").upper()
        disc_rate = float((line.get("discount") or {}).get("rate") or 0)

        fill_after_label(page, "الكمية", qty, scope=drawer)
        if unit_type == "EA":
            open_and_pick_after_label(page, "نوع الوحدة", "EA", scope=drawer)
        else:
            open_and_pick_after_label(page, "نوع الوحدة", unit_type, scope=drawer)
        if not fill_after_label(page, "سعر الوحدة", unit_price, scope=drawer):
            raise RuntimeError(f"تعذر إدخال سعر الوحدة للبند #{idx}")

        if disc_rate > 0:
            fill_after_label(page, "خصم", str(disc_rate), scope=drawer)

        # Add taxes
        taxable_items = line.get("taxableItems") or []
        for tax in taxable_items:
            t_type = str(tax.get("taxType") or "T1")
            t_sub = str(tax.get("subType") or "V009")
            t_rate = str(tax.get("rate") if tax.get("rate") is not None else 14)

            add_tax_btn = drawer.get_by_text("أضف الضريبة", exact=False).first
            if add_tax_btn.count() > 0:
                add_tax_btn.scroll_into_view_if_needed()
                add_tax_btn.click()
                time.sleep(0.5)

            # Pick tax type / subtype / rate
            tax_tbl = drawer.locator("table, [role='grid']").last
            t_scope = tax_tbl if tax_tbl.count() > 0 else drawer
            combos = t_scope.locator("[role='combobox'], .ms-Dropdown")
            if combos.count() >= 1:
                combos.nth(0).click()
                time.sleep(0.3)
                pick_fluent_option(page, t_type)
                time.sleep(0.4)
            if combos.count() >= 2:
                combos.nth(1).click()
                time.sleep(0.3)
                pick_fluent_option(page, t_sub)
                time.sleep(0.3)
            rate_inps = t_scope.locator("input:not([disabled]):not([readonly])")
            if rate_inps.count() >= 1:
                rate_inps.first.fill(t_rate)
                time.sleep(0.2)

        # Submit line item (+ أضف)
        add_btn = drawer.get_by_role("button", name=re.compile(r"^\+?\s*أضف\s*$")).first
        if add_btn.count() == 0:
            add_btn = drawer.get_by_text("أضف", exact=True).last
        add_btn.scroll_into_view_if_needed()
        add_btn.click()
        time.sleep(1.0)

    if not click_visible_text(page, ["استمر"], exact=False):
        raise RuntimeError("تعذر الانتقال من البنود إلى الملخص (استمر)")
    page.get_by_text("تسجيل وإرسال", exact=False).first.wait_for(state="visible", timeout=20000)
    time.sleep(0.6)


def finalize_step(page: Page, mode: str, internal_id: str) -> tuple[str, str]:
    """Return (eta_status, message)."""
    if mode == "draft":
        log(f"4/4 حفظ الفاتورة {internal_id} كمسودة على البوابة (لتوقيع حتى 10 مسودات بـ PIN واحد)...")
        if not click_visible_text(page, ["حفظ"], exact=True):
            raise RuntimeError("تعذر الضغط على زر 'حفظ' في خطوة الملخص")
        time.sleep(2.5)
        body = page.inner_text("body")
        if "تم حفظ" in body or "المسودة" in body or "saved" in body.lower():
            return "PortalDraft", "تم حفظ المسودة على بوابة الضرائب — ادخل (مسودة) لتوقيع حتى 10 فواتير بـ PIN واحد."
        return "PortalDraft", "تم الضغط على حفظ — راجع تبويب (مسودة) على بوابة الضرائب."

    log(f"4/4 فتح نافذة التوقيع للفاتورة {internal_id} — اختر الشهادة وادخل الـ PIN يدوياً في النافذة...")
    if not click_visible_text(page, ["تسجيل وإرسال"], exact=False):
        raise RuntimeError("تعذر الضغط على زر 'تسجيل وإرسال'")
    log("⏳ في انتظار إكمال التوقيع (Sign Now + PIN) خلال 3 دقائق...")
    deadline = time.time() + 180
    while time.time() < deadline:
        time.sleep(2)
        try:
            body = page.inner_text("body")
            if "تم ارسال المستند" in body or "تم إرسال المستند" in body or "Document Submitted" in body:
                log(f"✓ تم إرسال الفاتورة {internal_id} بنجاح عبر البوابة!")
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
                    fill_buyer_step(page, doc)
                    fill_lines_step(page, doc)
                    eta_status, msg = finalize_step(page, mode, internal_id)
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
