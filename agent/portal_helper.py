"""Temporary ETA Portal Assist (Playwright + visible Chrome).

Workaround while waiting for a corporate e-Seal USB token (needed for ERP API
submissionChannel=1 without ISFX305). Uses the official ETA web portal
(invoicing.eta.gov.eg, submissionChannel=3) inside a real visible Google Chrome
window so the user logs in once manually and completes ITIDA signing/PIN
themselves. Never stores portal passwords, token PINs, or bypasses CAPTCHAs.
"""
import argparse
import calendar
import json
import os
import re
import sys
import time
import unicodedata
from datetime import date, datetime, timedelta, timezone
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


AR_DIGITS_TO_EN = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")

EN_MONTHS = (
    "", "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
)

MONTH_NAME_TO_NUM = {
    "jan": 1, "january": 1, "feb": 2, "february": 2, "mar": 3, "march": 3,
    "apr": 4, "april": 4, "may": 5, "jun": 6, "june": 6,
    "jul": 7, "july": 7, "aug": 8, "august": 8, "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10, "nov": 11, "november": 11, "dec": 12, "december": 12,
    "يناير": 1, "فبراير": 2, "مارس": 3, "أبريل": 4, "ابريل": 4, "مايو": 5,
    "يونيو": 6, "يونيه": 6, "يوليو": 7, "يوليه": 7, "أغسطس": 8, "اغسطس": 8,
    "سبتمبر": 9, "أكتوبر": 10, "اكتوبر": 10, "نوفمبر": 11, "ديسمبر": 12,
}
_NORM_MONTH_MAP = {norm_ar(k): v for k, v in MONTH_NAME_TO_NUM.items()}


def _ascii_digits(text: str) -> str:
    return str(text or "").translate(AR_DIGITS_TO_EN)


def _last_weekday_of_month(year: int, month: int, weekday: int) -> date:
    """Return the last date of (year, month) matching weekday (Mon=0..Sun=6)."""
    d = date(year, month, calendar.monthrange(year, month)[1])
    return d - timedelta(days=(d.weekday() - weekday) % 7)


def _cairo_tz_for_utc(dt_utc: datetime) -> timezone:
    """Return Africa/Cairo fixed-offset tzinfo without requiring Windows tzdata."""
    try:
        from zoneinfo import ZoneInfo

        off = dt_utc.astimezone(ZoneInfo("Africa/Cairo")).utcoffset()
        if off is not None:
            return timezone(off)
    except Exception:
        pass
    # Egypt Law No. 24/2023 DST rule:
    # Starts last Friday of April 00:00 (+02:00) -> prev Thursday 22:00 UTC
    # Ends last Thursday of October 24:00 (+03:00) -> last Thursday 21:00 UTC
    yr = dt_utc.year
    start_d = _last_weekday_of_month(yr, 4, 4) - timedelta(days=1)
    start_utc = datetime(start_d.year, start_d.month, start_d.day, 22, 0, tzinfo=timezone.utc)
    end_d = _last_weekday_of_month(yr, 10, 3)
    end_utc = datetime(end_d.year, end_d.month, end_d.day, 21, 0, tzinfo=timezone.utc)
    return timezone(timedelta(hours=3 if start_utc <= dt_utc < end_utc else 2))


def parse_iso_to_cairo(iso_str: str) -> datetime:
    """Parse an ISO-8601 dateTimeIssued string (UTC default) into Africa/Cairo time."""
    raw = str(iso_str or "").strip()
    if not raw:
        raise ValueError("قيمة dateTimeIssued فارغة.")
    if raw.endswith(("Z", "z")):
        raw = raw[:-1] + "+00:00"
    dt = datetime.fromisoformat(raw)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    dt_utc = dt.astimezone(timezone.utc)
    return dt_utc.astimezone(_cairo_tz_for_utc(dt_utc))


def _parse_month_year_text(text: str) -> Optional[tuple[int, int]]:
    s = norm_ar(_ascii_digits(text))
    yr_m = re.search(r"\b(20\d{2}|19\d{2})\b", s)
    if not yr_m:
        return None
    year = int(yr_m.group(1))
    for name, num in sorted(_NORM_MONTH_MAP.items(), key=lambda kv: len(kv[0]), reverse=True):
        if name in s:
            return year, num
    return None


def _parse_portal_date(text: str) -> Optional[date]:
    """Parse portal DD/MM/YYYY (or YYYY-MM-DD / named month) date string."""
    raw = _ascii_digits(text).strip()
    m = re.match(r"^(\d{4})[/\-\.](\d{1,2})[/\-\.](\d{1,2})$", raw)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None
    m = re.match(r"^(\d{1,2})[/\-\.](\d{1,2})[/\-\.](\d{2,4})$", raw)
    if m:
        d, mo, yr = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if yr < 100:
            yr += 2000
        try:
            return date(yr, mo, d)
        except ValueError:
            return None
    return None


def _parse_portal_time(text: str) -> Optional[tuple[int, int]]:
    """Parse portal '8:56 pm' / '10:26 am' / '10:26' into (hour24, minute)."""
    s = _ascii_digits(text).strip()
    m = re.search(r"(?<!\d)(\d{1,2})\s*:\s*(\d{2})(?:\s*:\s*\d{2})?\s*(AM|PM|ص|م)?", s, re.IGNORECASE)
    if not m:
        return None
    hh, mm = int(m.group(1)), int(m.group(2))
    ap = (m.group(3) or "").upper()
    if ap in ("PM", "م") and hh < 12:
        hh += 12
    elif ap in ("AM", "ص") and hh == 12:
        hh = 0
    return (hh, mm) if 0 <= hh <= 23 and 0 <= mm <= 59 else None


def dump_debug(page: Page, stage: str, err: str) -> None:
    try:
        snapshot = page.evaluate(
            """() => {
                const vis = (el) => {
                    const r = el.getBoundingClientRect();
                    return r.width > 0 && r.height > 0;
                };
                const labelFor = (el) => {
                    const p = el.closest(".columnBasicInfo, .ms-TextField, .ms-DatePicker, .ms-ComboBox, .ms-Dropdown");
                    if (p) {
                        const l = p.querySelector(".labelTxt, label");
                        if (l) return (l.innerText || "").trim().slice(0, 60);
                    }
                    return "";
                };
                const pick = (sel) => Array.from(document.querySelectorAll(sel))
                    .filter(vis)
                    .slice(0, 80)
                    .map(el => ({
                        tag: el.tagName.toLowerCase(),
                        type: el.getAttribute("type") || "",
                        text: (el.innerText || el.textContent || "").trim().slice(0, 80),
                        value: (el.value !== undefined && el.value !== null ? String(el.value) : "").slice(0, 80),
                        label: labelFor(el),
                        placeholder: el.getAttribute("placeholder") || "",
                        aria: el.getAttribute("aria-label") || "",
                        role: el.getAttribute("role") || "",
                        id: el.id || "",
                        name: el.getAttribute("name") || "",
                        readonly: el.hasAttribute("readonly"),
                        disabled: el.hasAttribute("disabled") || el.classList.contains("is-disabled"),
                        cls: (typeof el.className === "string" ? el.className : "").slice(0, 80),
                    }));
                return {
                    url: location.href,
                    title: document.title,
                    buttons: pick("button, [role='button']"),
                    inputs: pick("input, textarea, select"),
                    combos: pick("[role='combobox'], .ms-Dropdown, .ms-ComboBox"),
                    datepickers: pick(".ms-DatePicker, .basicInfoTimePicker, .ant-picker"),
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


def _get_issue_date_row(page: Page):
    """Locate ONLY the 'تاريخ الإصدار *' columnBasicInfo block in Step 1.

    Explicitly excludes 'تاريخ تسليم الخدمة' (.ServiceDeliverydateIssued) so it is never modified.
    """
    panel = page.locator("div.wizardPivotPanel[aria-labelledby='wizard_BasicInfo']").first
    if panel.count() == 0 or not panel.is_visible():
        panel = page.locator("[role='tabpanel'][aria-labelledby='wizard_BasicInfo']").first
    scope = panel if (panel.count() > 0 and panel.is_visible()) else page

    # Primary: the columnBasicInfo containing .basicInfoTimePicker or .ms-DatePicker.dateIssued
    row = scope.locator("div.columnBasicInfo").filter(
        has=scope.locator(".basicInfoTimePicker, .ms-DatePicker.dateIssued")
    ).first
    if row.count() == 0 or not row.is_visible():
        row = scope.locator("div.columnBasicInfo").filter(
            has_text=re.compile(r"تاريخ\s*الإصدار|تاريخ\s*الاصدار")
        ).first
    row.wait_for(state="visible", timeout=15000)

    # Hard safety guard: never accidentally operate on Service Delivery Date
    if row.locator(".ServiceDeliverydateIssued").count() > 0:
        raise RuntimeError("تم إيقاف التعديل كإجراء أمان: العنصر المحدد يحتوي على «تاريخ تسليم الخدمة».")
    return row


def _ensure_issue_date_editable(row) -> None:
    """Click 'تعديل' on the 'تاريخ الإصدار' row if it is currently set to 'تلقائى'."""
    date_combo = row.locator(".ms-DatePicker.dateIssued [role='combobox']").first
    time_inp = row.locator(".basicInfoTimePicker .ant-picker-input input").first
    if date_combo.count() > 0 and date_combo.is_visible() and time_inp.count() > 0 and time_inp.is_visible():
        return

    edit_btn = row.locator(".overrideButton button, button").filter(has_text="تعديل").first
    if edit_btn.count() == 0 or not edit_btn.is_visible():
        raise RuntimeError("تعذر العثور على زر «تعديل» بجانب «تاريخ الإصدار».")
    edit_btn.scroll_into_view_if_needed()
    edit_btn.click()

    date_combo.wait_for(state="visible", timeout=10000)
    time_inp.wait_for(state="visible", timeout=10000)
    time.sleep(0.3)


def _select_eta_issue_date(page: Page, date_combo, target_date: date, log_fn=log) -> str:
    """Pick target_date in ETA's live Fluent UI .ms-DatePicker.dateIssued combobox calendar."""
    cur_text = (date_combo.inner_text() or "").strip()
    if _parse_portal_date(cur_text) == target_date:
        log_fn(f"  ✓ تاريخ الإصدار مطابق بالفعل: {cur_text}")
        return cur_text

    # The Calendar icon (<i data-icon-name="Calendar">) sits over the combobox and
    # intercepts normal Playwright clicks in RTL, so try multiple clean open strategies
    # and wait until the Fluent UI callout actually becomes visible.
    def _find_open_callout():
        callout_id = (date_combo.get_attribute("aria-owns") or "").strip()
        if callout_id:
            loc = page.locator(f"[id='{callout_id}']").first
            if loc.count() > 0 and loc.is_visible():
                return loc
        loc = page.locator(".ms-Layer .ms-Callout-main, .ms-Callout-main").last
        if loc.count() > 0 and loc.is_visible():
            return loc
        return None

    date_combo.scroll_into_view_if_needed()
    cal = None
    open_attempts = [
        lambda: date_combo.click(
            position={"x": max(6, (date_combo.bounding_box() or {}).get("width", 120) - 12),
                      "y": max(6, (date_combo.bounding_box() or {}).get("height", 24) / 2)},
            timeout=5000,
        ),
        lambda: date_combo.evaluate("el => el.click()"),
        lambda: date_combo.click(force=True, timeout=5000),
        lambda: date_combo.press("Enter", timeout=5000),
    ]
    for attempt in open_attempts:
        try:
            attempt()
        except Exception:
            pass
        deadline = time.time() + 2.5
        while time.time() < deadline:
            cal = _find_open_callout()
            if cal is not None:
                break
            time.sleep(0.15)
        if cal is not None:
            break
    if cal is None:
        raise RuntimeError("تعذر فتح تقويم «تاريخ الإصدار» بعد النقر على الحقل.")

    def _read_header() -> tuple[int, int]:
        for sel in ("[class*='monthAndYear']", "[class*='currentMonth']", "[class*='header']"):
            hdr = cal.locator(sel).first
            if hdr.count() > 0:
                parsed = _parse_month_year_text(hdr.inner_text())
                if parsed:
                    return parsed
        parsed = _parse_month_year_text(cal.inner_text())
        if not parsed:
            raise RuntimeError("تعذر قراءة الشهر والسنة داخل تقويم «تاريخ الإصدار».")
        return parsed

    def _click_month_nav(direction: str) -> None:
        if direction == "prev":
            candidates = [
                "button[aria-label*='Previous']",
                "button[aria-label*='السابق']",
                "button[title*='Previous']",
                "button[title*='السابق']",
                "button.ms-DatePicker-prevMonth",
            ]
            fallback_idx = 0
        else:
            candidates = [
                "button[aria-label*='Next']",
                "button[aria-label*='التالي']",
                "button[title*='Next']",
                "button[title*='التالي']",
                "button.ms-DatePicker-nextMonth",
            ]
            fallback_idx = 1

        btn = None
        for sel in candidates:
            loc = cal.locator(sel).first
            if loc.count() > 0 and loc.is_visible():
                btn = loc
                break
        if btn is None:
            btn = cal.locator("button").nth(fallback_idx)
        btn.wait_for(state="visible", timeout=4000)
        if btn.is_disabled():
            raise RuntimeError(
                f"تقويم بوابة الضرائب يمنع الانتقال {'للشهر السابق' if direction == 'prev' else 'للشهر التالي'} "
                f"للوصول إلى {target_date.strftime('%Y-%m')}."
            )
        btn.click()
        time.sleep(0.3)

    cur_y, cur_m = _read_header()
    for _ in range(36):
        diff = (target_date.year - cur_y) * 12 + (target_date.month - cur_m)
        if diff == 0:
            break
        direction = "prev" if diff < 0 else "next"
        _click_month_nav(direction)
        nxt_y, nxt_m = _read_header()
        if (nxt_y, nxt_m) == (cur_y, cur_m):
            raise RuntimeError(
                f"توقف تقويم البوابة عند {cur_y:04d}-{cur_m:02d} ولا يستجيب للتنقل إلى {target_date.strftime('%Y-%m')}."
            )
        cur_y, cur_m = nxt_y, nxt_m
    else:
        raise RuntimeError(f"تجاوز حد التنقل في تقويم البوابة للوصول إلى {target_date.isoformat()}.")

    month_name = EN_MONTHS[target_date.month]
    day_str = str(target_date.day)
    day_pat_a = re.compile(rf"\b{day_str}\b.*\b{month_name}\b", re.IGNORECASE)
    day_pat_b = re.compile(rf"\b{month_name}\b.*\b{day_str}\b", re.IGNORECASE)

    day_btn = None
    all_btns = cal.locator("td[class*='dayWrapper'] button, button[aria-label]")
    cnt = all_btns.count()
    # 1. Exact aria-label match containing day & English month name (live-verified format)
    for i in range(cnt):
        b = all_btns.nth(i)
        try:
            if not b.is_visible():
                continue
            aria = b.get_attribute("aria-label") or ""
            if aria and (day_pat_a.search(aria) or day_pat_b.search(aria)):
                day_btn = b
                break
        except Exception:
            continue

    # 2. Fallback: dayWrapper button with matching day number (excluding outside-month cells)
    if day_btn is None:
        cells = cal.locator("td[class*='dayWrapper'] button")
        for i in range(cells.count()):
            b = cells.nth(i)
            try:
                if not b.is_visible():
                    continue
                if _ascii_digits((b.inner_text() or "").strip()) != day_str:
                    continue
                outside = b.evaluate(
                    "el => /outside/i.test((el.className || '') + ' ' + (el.closest('td')?.className || ''))"
                )
                if not outside:
                    day_btn = b
                    break
            except Exception:
                continue

    if day_btn is None:
        raise RuntimeError(f"لم يُعثر على اليوم {target_date.isoformat()} داخل تقويم البوابة.")

    is_disabled = day_btn.evaluate(
        """el => {
            const cls = (el.className || '') + ' ' + (el.closest('td')?.className || '');
            return !!el.disabled || el.getAttribute('aria-disabled') === 'true' || /disabled/i.test(cls);
        }"""
    )
    if is_disabled:
        raise RuntimeError(
            f"بوابة الضرائب تمنع اختيار التاريخ {target_date.isoformat()} (مقفول في التقويم)."
        )

    day_btn.click()
    time.sleep(0.45)

    after_text = (date_combo.inner_text() or "").strip()
    if _parse_portal_date(after_text) != target_date:
        raise RuntimeError(
            f"تاريخ الإصدار لم يثبت بعد الاختيار (المطلوب {target_date.strftime('%d/%m/%Y')}، الظاهر {after_text!r})."
        )
    log_fn(f"  ✓ تم ضبط تاريخ الإصدار: {after_text}")
    return after_text


def _select_eta_issue_time(page: Page, row, target_dt: datetime, log_fn=log) -> str:
    """Pick exact hour/minute/AM-PM in ETA's live Ant Design .basicInfoTimePicker .ant-picker."""
    time_inp = row.locator(".basicInfoTimePicker .ant-picker-input input").first
    time_inp.wait_for(state="visible", timeout=10000)

    cur_val = (time_inp.input_value() or "").strip()
    if _parse_portal_time(cur_val) == (target_dt.hour, target_dt.minute):
        log_fn(f"  ✓ وقت الإصدار مطابق بالفعل: {cur_val}")
        return cur_val

    dropdown = page.locator(".ant-picker-dropdown:not(.ant-picker-dropdown-hidden)").last
    opened = False
    for trig in (time_inp, row.locator(".basicInfoTimePicker .ant-picker").first):
        try:
            trig.scroll_into_view_if_needed()
            trig.click(force=True, timeout=5000)
            dropdown.wait_for(state="visible", timeout=4000)
            opened = True
            break
        except Exception:
            continue
    if not opened:
        raise RuntimeError("تعذر فتح قائمة اختيار وقت الإصدار (.ant-picker-dropdown).")

    cols = dropdown.locator("ul.ant-picker-time-panel-column")
    if cols.count() < 3:
        raise RuntimeError(f"هيكل قائمة الوقت غير متوقع (عدد الأعمدة: {cols.count()}، المتوقع 3).")

    h12 = target_dt.hour % 12 or 12
    period = "PM" if target_dt.hour >= 12 else "AM"

    def _pick_col(col_idx: int, want_values: list[str], label_ar: str) -> None:
        col = cols.nth(col_idx)
        cells = col.locator("li.ant-picker-time-panel-cell")
        cnt = cells.count()
        for want in want_values:
            want_up = want.upper()
            for i in range(cnt):
                cell = cells.nth(i)
                inner = cell.locator(".ant-picker-time-panel-cell-inner").first
                txt = (inner.inner_text() or "").strip().upper()
                if txt == want_up:
                    cls = cell.get_attribute("class") or ""
                    if "disabled" in cls.lower():
                        raise RuntimeError(f"بوابة الضرائب تمنع اختيار {label_ar} ({want}).")
                    inner.scroll_into_view_if_needed()
                    inner.click()
                    time.sleep(0.15)
                    return
        raise RuntimeError(f"لم يُعثر على قيمة {label_ar} ({want_values[0]}) داخل قائمة الوقت.")

    _pick_col(0, [f"{h12:02d}", str(h12)], "الساعة")
    _pick_col(1, [f"{target_dt.minute:02d}", str(target_dt.minute)], "الدقيقة")
    _pick_col(2, [period], "الفترة (AM/PM)")

    ok_btn = dropdown.locator(".ant-picker-ok button").first
    ok_btn.wait_for(state="visible", timeout=4000)
    ok_btn.click()
    time.sleep(0.4)

    after_val = (time_inp.input_value() or "").strip()
    if _parse_portal_time(after_val) != (target_dt.hour, target_dt.minute):
        raise RuntimeError(
            f"وقت الإصدار لم يثبت بعد الاختيار (المطلوب {h12:02d}:{target_dt.minute:02d} {period.lower()}، الظاهر {after_val!r})."
        )
    log_fn(f"  ✓ تم ضبط وقت الإصدار: {after_val}")
    return after_val


def set_issue_datetime_step1(page: Page, date_time_issued_iso: str, log_fn=log) -> datetime:
    """Apply Excel/manual issuance date & time ONLY to 'تاريخ الإصدار *' (leaves 'تاريخ تسليم الخدمة' untouched)."""
    target_cairo = parse_iso_to_cairo(date_time_issued_iso)
    log_fn(
        f"  تطبيق تاريخ ووقت الإصدار (من الإكسيل): "
        f"{target_cairo.strftime('%d/%m/%Y %I:%M %p').lower()} بتوقيت القاهرة "
        f"(تاريخ تسليم الخدمة بدون تعديل)"
    )
    row = _get_issue_date_row(page)
    _ensure_issue_date_editable(row)
    date_combo = row.locator(".ms-DatePicker.dateIssued [role='combobox']").first
    _select_eta_issue_date(page, date_combo, target_cairo.date(), log_fn=log_fn)
    _select_eta_issue_time(page, row, target_cairo, log_fn=log_fn)
    return target_cairo


def start_new_simple_invoice_v1(
    page: Page,
    doc: Optional[dict] = None,
    issue_mode: Optional[str] = None,
    log_fn=log,
) -> Optional[datetime]:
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

    # Step 1: leave internalID & Service Delivery Date untouched; strictly apply Excel/manual issue date & time
    target_cairo: Optional[datetime] = None
    dt_iso = str((doc or {}).get("dateTimeIssued") or "").strip()
    mode_norm = str(issue_mode or "").strip().lower()
    if mode_norm == "auto":
        log_fn("  تاريخ الإصدار مضبوط تلقائي (auto) — سيتم ترك تاريخ البوابة الافتراضي.")
    elif dt_iso:
        target_cairo = set_issue_datetime_step1(page, dt_iso, log_fn=log_fn)
    elif mode_norm == "manual":
        raise RuntimeError("الفاتورة مضبوطة بتاريخ يدوي (manual) لكن dateTimeIssued فارغ في الطلب.")

    _click_wizard_continue(page)
    try:
        page.locator("div.receiver .edit_address button.ms-pencilIcon").first.wait_for(state="visible", timeout=20000)
    except Exception:
        err_msgs = []
        for sel in (".ms-TextField-errorMessage", "[role='alert']", ".ms-MessageBar-text"):
            loc = page.locator(sel)
            for i in range(min(loc.count(), 5)):
                try:
                    el = loc.nth(i)
                    if el.is_visible():
                        t = (el.inner_text() or "").strip()
                        if t:
                            err_msgs.append(t)
                except Exception:
                    continue
        if err_msgs:
            raise RuntimeError(f"رفضت البوابة الانتقال من الخطوة 1: {' | '.join(err_msgs)[:400]}")
        raise
    time.sleep(0.6)
    return target_cairo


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


def _clean_text(text: Any) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", str(text or "")).strip())


def _to_float(val: Any) -> float:
    try:
        return float(val) if val is not None and val != "" else 0.0
    except Exception:
        return 0.0


def _line_sort_key(line: dict) -> tuple:
    code = str(line.get("itemCode") or "").strip().upper()
    utype = str(line.get("unitType") or "").strip().upper()
    price = round(_to_float((line.get("unitValue") or {}).get("amountEGP")), 3)
    qty = round(_to_float(line.get("quantity")), 4)
    return (code, utype, price, qty)


def compare_draft_with_expected(
    actual_doc: dict,
    expected_doc: dict,
    issue_mode: Optional[str] = None,
) -> dict[str, list[str]]:
    """Compare an ETA draft document JSON against the expected Excel-derived etaPayload.

    Returns dict of mismatches grouped by wizard step: {'step1': [...], 'step2': [...], 'step3': [...]}.
    Never compares Service Delivery Date or portal-auto internalID.
    """
    mismatches: dict[str, list[str]] = {"step1": [], "step2": [], "step3": []}

    # --- Step 1: Issuance Date & Time (only when Excel/manual date is expected) ---
    exp_dt_iso = str((expected_doc or {}).get("dateTimeIssued") or "").strip()
    if str(issue_mode or "").strip().lower() != "auto" and exp_dt_iso:
        act_dt_iso = str((actual_doc or {}).get("dateTimeIssued") or "").strip()
        if not act_dt_iso:
            mismatches["step1"].append(f"تاريخ الإصدار فارغ (المطلوب {exp_dt_iso})")
        else:
            try:
                exp_dt = parse_iso_to_cairo(exp_dt_iso)
                act_dt = parse_iso_to_cairo(act_dt_iso)
                if abs((exp_dt - act_dt).total_seconds()) > 60:
                    mismatches["step1"].append(
                        f"تاريخ/وقت الإصدار ({act_dt.strftime('%d/%m/%Y %I:%M %p').lower()} "
                        f"≠ {exp_dt.strftime('%d/%m/%Y %I:%M %p').lower()})"
                    )
            except Exception as exc:
                mismatches["step1"].append(f"تعذر مقارنة تاريخ الإصدار ({exc})")

    # --- Step 2: Buyer & Address ---
    exp_recv = (expected_doc or {}).get("receiver") or {}
    act_recv = (actual_doc or {}).get("receiver") or {}

    exp_type = str(exp_recv.get("type") or "P").strip().upper()
    act_type = str(act_recv.get("type") or "").strip().upper()
    if act_type != exp_type:
        mismatches["step2"].append(f"نوع المشتري ({act_type or 'فارغ'} ≠ {exp_type})")

    exp_name = _clean_text(exp_recv.get("name"))
    act_name = _clean_text(act_recv.get("name"))
    if exp_name and act_name != exp_name:
        mismatches["step2"].append(f"اسم المشتري ({act_name or 'فارغ'} ≠ {exp_name})")

    exp_id = _ascii_digits(_clean_text(exp_recv.get("id")))
    act_id = _ascii_digits(_clean_text(act_recv.get("id")))
    if exp_id != act_id:
        mismatches["step2"].append(f"رقم الهوية/التسجيل ({act_id or 'فارغ'} ≠ {exp_id or 'فارغ'})")

    exp_addr = exp_recv.get("address") or {}
    act_addr = act_recv.get("address") or {}

    exp_country = str(exp_addr.get("country") or "EG").strip().upper()
    act_country = str(act_addr.get("country") or "").strip().upper()
    if act_country != exp_country:
        mismatches["step2"].append(f"الدولة ({act_country or 'فارغ'} ≠ {exp_country})")

    for field_key, label_ar in (
        ("governate", "المحافظة"),
        ("regionCity", "المدينة/القسم"),
        ("street", "الشارع"),
    ):
        ev = _clean_text(exp_addr.get(field_key))
        av = _clean_text(act_addr.get(field_key))
        if ev and norm_ar(av) != norm_ar(ev):
            mismatches["step2"].append(f"{label_ar} ({av or 'فارغ'} ≠ {ev})")

    exp_bldg = _ascii_digits(_clean_text(exp_addr.get("buildingNumber")))
    act_bldg = _ascii_digits(_clean_text(act_addr.get("buildingNumber")))
    if exp_bldg and act_bldg != exp_bldg:
        mismatches["step2"].append(f"رقم المبنى ({act_bldg or 'فارغ'} ≠ {exp_bldg})")

    # --- Step 3: Lines & Totals ---
    exp_lines = sorted((expected_doc or {}).get("invoiceLines") or [], key=_line_sort_key)
    act_lines = sorted((actual_doc or {}).get("invoiceLines") or [], key=_line_sort_key)
    if len(act_lines) != len(exp_lines):
        mismatches["step3"].append(f"عدد البنود ({len(act_lines)} ≠ {len(exp_lines)})")
    else:
        for idx, (al, el) in enumerate(zip(act_lines, exp_lines), start=1):
            a_type = str(al.get("itemType") or "").strip().upper()
            e_type = str(el.get("itemType") or "EGS").strip().upper()
            if a_type != e_type:
                mismatches["step3"].append(f"بند {idx}: نوع الكود ({a_type} ≠ {e_type})")

            a_code = str(al.get("itemCode") or "").strip().upper()
            e_code = str(el.get("itemCode") or "").strip().upper()
            if a_code != e_code:
                mismatches["step3"].append(f"بند {idx}: كود الصنف ({a_code} ≠ {e_code})")

            a_unit = str(al.get("unitType") or "").strip().upper()
            e_unit = str(el.get("unitType") or "EA").strip().upper()
            if a_unit != e_unit:
                mismatches["step3"].append(f"بند {idx}: نوع الوحدة ({a_unit} ≠ {e_unit})")

            a_qty = _to_float(al.get("quantity"))
            e_qty = _to_float(el.get("quantity"))
            if abs(a_qty - e_qty) > 0.001:
                mismatches["step3"].append(f"بند {idx}: الكمية ({a_qty} ≠ {e_qty})")

            a_price = _to_float((al.get("unitValue") or {}).get("amountEGP"))
            e_price = _to_float((el.get("unitValue") or {}).get("amountEGP"))
            if abs(a_price - e_price) > 0.01:
                mismatches["step3"].append(f"بند {idx}: السعر ({a_price} ≠ {e_price})")

            a_disc = _to_float((al.get("discount") or {}).get("rate"))
            e_disc = _to_float((el.get("discount") or {}).get("rate"))
            if abs(a_disc - e_disc) > 0.01:
                mismatches["step3"].append(f"بند {idx}: الخصم% ({a_disc} ≠ {e_disc})")

            def _tax_sig(items):
                return sorted(
                    (
                        str(t.get("taxType") or "").strip().upper(),
                        str(t.get("subType") or "").strip().upper(),
                        round(_to_float(t.get("rate")), 2),
                    )
                    for t in (items or [])
                )

            a_tax = _tax_sig(al.get("taxableItems"))
            e_tax = _tax_sig(el.get("taxableItems"))
            if a_tax != e_tax:
                mismatches["step3"].append(f"بند {idx}: الضرائب ({a_tax} ≠ {e_tax})")

    exp_total = _to_float((expected_doc or {}).get("totalAmount"))
    act_total = _to_float((actual_doc or {}).get("totalAmount"))
    if exp_total > 0 and abs(act_total - exp_total) > 0.05 and not mismatches["step3"]:
        mismatches["step3"].append(f"الإجمالي النهائي ({act_total:.2f} ≠ {exp_total:.2f})")

    return mismatches


def _close_submission_page(page: Page) -> None:
    """Exit /documentSubmission cleanly via 'إغلاق' back to /newDocument."""
    try:
        close_btn = page.locator("button").filter(has_text=re.compile(r"^\s*إغلاق\s*$")).first
        if close_btn.count() > 0 and close_btn.is_visible():
            close_btn.click()
            time.sleep(0.8)
            # Handle optional confirm/discard dialog if one appears
            for lbl in ("تجاهل", "مغادرة", "نعم", "تأكيد"):
                dlg_btn = page.locator(".ms-Dialog button, [role='dialog'] button").filter(has_text=lbl).first
                if dlg_btn.count() > 0 and dlg_btn.is_visible():
                    dlg_btn.click()
                    time.sleep(0.6)
                    break
    except Exception:
        pass
    if "/newdocument" not in (page.url or "").lower():
        _safe_goto(page, f"{PORTAL_BASE}/newDocument")
        time.sleep(1.0)


def _open_drafts_tab(page: Page) -> list[dict]:
    """Open /newDocument -> 'مسودة' tab and return page 1 items from GET /api/v1/documents/drafts."""
    _safe_goto(page, f"{PORTAL_BASE}/newDocument")
    if _is_login_url(page.url):
        wait_for_login(page)
        _safe_goto(page, f"{PORTAL_BASE}/newDocument")
    _ensure_arabic(page)

    draft_tab = page.locator("button[role='tab'].ms-Pivot-link, button[role='tab']").filter(has_text="مسودة").first
    draft_tab.wait_for(state="visible", timeout=20000)

    def _is_draft_list_resp(r) -> bool:
        base = r.url.split("?", 1)[0].rstrip("/")
        return r.request.method == "GET" and base.endswith("/api/v1/documents/drafts")

    # If tab was somehow already selected, bounce via another tab so the list GET definitely fires
    if draft_tab.get_attribute("aria-selected") == "true":
        other_tab = page.locator("button[role='tab'].ms-Pivot-link").filter(has_text="وثيقة جديدة").first
        if other_tab.count() > 0 and other_tab.is_visible():
            other_tab.click()
            time.sleep(0.4)

    with page.expect_response(_is_draft_list_resp, timeout=20000) as resp_info:
        draft_tab.click()
    resp = resp_info.value
    if not resp.ok:
        raise RuntimeError(f"فشل تحميل قائمة المسودات (HTTP {resp.status}).")
    data = resp.json()
    time.sleep(0.5)
    return list((data or {}).get("result") or [])


def _advance_drafts_page(page: Page, next_page_num: int) -> Optional[list[dict]]:
    """Move to the next page in the Drafts Fluent UI table and return its JSON items."""
    def _is_draft_list_resp(r) -> bool:
        base = r.url.split("?", 1)[0].rstrip("/")
        return r.request.method == "GET" and base.endswith("/api/v1/documents/drafts")

    target_btn = None
    # 1. Explicit numbered page button (live table renders buttons 1, 2, ...)
    num_btn = page.locator("button").filter(has_text=re.compile(rf"^\s*{next_page_num}\s*$")).first
    if num_btn.count() > 0 and num_btn.is_visible() and not num_btn.is_disabled():
        target_btn = num_btn
    else:
        for sel in (
            "button[aria-label*='Next']:not([disabled])",
            "button[aria-label*='التالي']:not([disabled])",
            "button[aria-label*='التالية']:not([disabled])",
            "button[title*='Next']:not([disabled])",
            "button[title*='التالي']:not([disabled])",
        ):
            loc = page.locator(sel).first
            if loc.count() > 0 and loc.is_visible():
                target_btn = loc
                break

    if target_btn is None:
        return None

    with page.expect_response(_is_draft_list_resp, timeout=15000) as resp_info:
        target_btn.click()
    resp = resp_info.value
    if not resp.ok:
        return None
    time.sleep(0.45)
    return list((resp.json() or {}).get("result") or [])


def _find_and_open_draft(
    page: Page,
    draft_id: str,
    portal_internal_id: str,
    max_pages: int = 20,
) -> tuple[str, dict]:
    """Locate draft on Drafts tab by draft_id (or portal_internal_id), open it, and return (matched_id, actual_doc)."""
    items = _open_drafts_tab(page)
    want_id = str(draft_id or "").strip()
    want_iid = str(portal_internal_id or "").strip()

    for page_num in range(1, max_pages + 1):
        matched_item = None
        for it in items:
            if want_id and str(it.get("id") or "") == want_id:
                matched_item = it
                break
        if matched_item is None and want_iid:
            for it in items:
                if str(it.get("internalId") or "") == want_iid:
                    matched_item = it
                    break

        if matched_item is not None:
            matched_id = str(matched_item.get("id") or want_id)
            row_iid = str(matched_item.get("internalId") or want_iid)
            iid_btn = page.locator(
                ".ms-DetailsRow span[data-selection-disabled='true'] button, .ms-DetailsRow button"
            ).filter(has_text=re.compile(rf"^\s*{re.escape(row_iid)}\s*$")).first
            iid_btn.wait_for(state="visible", timeout=10000)

            with page.expect_response(
                lambda r: r.request.method == "GET" and f"/api/v1/documents/drafts/{matched_id}" in r.url,
                timeout=20000,
            ) as resp_info:
                iid_btn.click()
            resp = resp_info.value
            if not resp.ok:
                raise RuntimeError(f"تعذر قراءة تفاصيل المسودة #{matched_id} (HTTP {resp.status}).")
            payload = resp.json()
            actual_doc = payload.get("document") if isinstance(payload, dict) and isinstance(payload.get("document"), dict) else payload
            page.wait_for_url("**/documentSubmission**", timeout=20000)
            page.locator("button#wizard_BasicInfo[role='tab']").first.wait_for(state="visible", timeout=20000)
            time.sleep(0.6)
            return matched_id, (actual_doc or {})

        nxt_items = _advance_drafts_page(page, page_num + 1)
        if not nxt_items:
            break
        items = nxt_items

    raise RuntimeError(f"لم يُعثر على المسودة (#{want_id or '?'} / داخلي {want_iid or '?'}) في قائمة المسودات.")


def _clear_all_line_items(page: Page, log_fn=log) -> None:
    """Delete all existing line item rows inside Step 3 (.documentSubmission_lineItems)."""
    items_section = page.locator("div.documentSubmission_lineItems").first
    items_section.wait_for(state="visible", timeout=15000)
    rows = items_section.locator(".ms-DetailsRow")
    initial = rows.count()
    if initial == 0:
        return
    log_fn(f"  حذف {initial} بند قديم لإعادة إضافتهم بالبيانات الصحيحة...")
    for _ in range(initial + 3):
        cur = rows.count()
        if cur == 0:
            break
        del_btn = rows.first.locator("button:has(i[data-icon-name='Delete'])").first
        del_btn.wait_for(state="visible", timeout=8000)
        del_btn.scroll_into_view_if_needed()
        del_btn.click()
        time.sleep(0.4)
        # Handle optional delete confirmation dialog if ETA shows one
        for lbl in ("حذف", "نعم", "تأكيد", "Delete", "Yes"):
            dlg_btn = page.locator(".ms-Dialog button, [role='dialog'] button").filter(has_text=lbl).first
            if dlg_btn.count() > 0 and dlg_btn.is_visible():
                dlg_btn.click()
                time.sleep(0.4)
                break
        deadline = time.time() + 6
        while time.time() < deadline and rows.count() >= cur:
            time.sleep(0.2)
    if rows.count() != 0:
        raise RuntimeError(f"تعذر حذف كل البنود القديمة (تبقى {rows.count()} بند).")


def _apply_draft_fixes_and_save(
    page: Page,
    internal_id: str,
    expected_doc: dict,
    mismatches: dict[str, list[str]],
    issue_mode: Optional[str],
    log_fn=log,
) -> tuple[str, dict[str, str]]:
    """Apply targeted fixes only to wizard steps with mismatches, then save the draft."""
    # Step 1 (currently active right after opening the draft)
    if mismatches["step1"]:
        log_fn(f"  تصحيح الخطوة 1 (تاريخ/وقت الإصدار)...")
        set_issue_datetime_step1(page, str(expected_doc.get("dateTimeIssued") or ""), log_fn=log_fn)

    # Move Step 1 -> Step 2
    _click_wizard_continue(page)
    page.locator("div.receiver .edit_address button.ms-pencilIcon").first.wait_for(state="visible", timeout=20000)
    time.sleep(0.5)

    # Step 2 (buyer & address)
    if mismatches["step2"]:
        log_fn(f"  تصحيح الخطوة 2 (بيانات المشتري والعنوان)...")
        fill_buyer_step(page, expected_doc, log_fn=log_fn)  # advances to Step 3
    else:
        _click_wizard_continue(page)
        page.locator("div.documentSubmission_lineItems").first.wait_for(state="visible", timeout=20000)
        time.sleep(0.5)

    # Step 3 (invoice lines)
    if mismatches["step3"]:
        log_fn(f"  تصحيح الخطوة 3 (البنود والأصناف)...")
        _clear_all_line_items(page, log_fn=log_fn)
        fill_lines_step(page, expected_doc, log_fn=log_fn)  # advances to Step 4
    else:
        _click_wizard_continue(page)
        page.locator("div.summarySubmission").first.wait_for(state="visible", timeout=20000)
        time.sleep(0.5)

    expected_dt = str(expected_doc.get("dateTimeIssued") or "") if str(issue_mode or "").lower() != "auto" else None
    _, msg, meta = finalize_step(
        page,
        "draft",
        internal_id,
        expected_dt_iso=expected_dt,
        is_update=True,
        log_fn=log_fn,
    )
    return msg, meta


def review_and_fix_draft_batch(
    page: Page,
    draft_batch: list[dict],
    log_fn=log,
    stop_evt=None,
) -> dict[str, int]:
    """Open each draft in the batch, compare against Excel/ERP payload, fix mismatches, and re-verify."""
    stats = {"total": len(draft_batch), "matched": 0, "fixed": 0, "failed": 0}
    if not draft_batch:
        return stats

    log_fn("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
    log_fn(f"بدء المراجعة التلقائية لـ {len(draft_batch)} مسودة ومطابقتها ببيانات الإكسيل...")
    log_fn("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")

    for idx, entry in enumerate(draft_batch, start=1):
        if stop_evt is not None and stop_evt.is_set():
            log_fn("تم إيقاف المراجعة بناءً على طلبك.")
            break

        internal_id = entry.get("internal_id", "")
        draft_id = str(entry.get("draft_id") or "")
        portal_iid = str(entry.get("portal_internal_id") or "")
        issue_mode = entry.get("issue_mode")
        expected_doc = entry.get("expected_doc") or {}

        log_fn(f"🔎 [{idx}/{len(draft_batch)}] مراجعة المسودة #{draft_id or '?'} (ERP: {internal_id})...")
        try:
            matched_id, actual_doc = _find_and_open_draft(page, draft_id, portal_iid)
            mismatches = compare_draft_with_expected(actual_doc, expected_doc, issue_mode=issue_mode)
            all_issues = mismatches["step1"] + mismatches["step2"] + mismatches["step3"]

            if not all_issues:
                stats["matched"] += 1
                log_fn(f"  ✓ المسودة #{matched_id} مطابقة 100% لبيانات الإكسيل (بدون أي تعديل).")
                _close_submission_page(page)
                continue

            log_fn(f"  ⚠ وُجدت فروقات في المسودة #{matched_id}: {' | '.join(all_issues)}")
            _apply_draft_fixes_and_save(page, internal_id, expected_doc, mismatches, issue_mode, log_fn=log_fn)
            _close_submission_page(page)

            # Re-open from Drafts tab to verify the saved edits persisted on ETA's server
            _, rechecked_doc = _find_and_open_draft(page, matched_id, portal_iid)
            remaining = compare_draft_with_expected(rechecked_doc, expected_doc, issue_mode=issue_mode)
            rem_issues = remaining["step1"] + remaining["step2"] + remaining["step3"]
            _close_submission_page(page)

            if not rem_issues:
                stats["fixed"] += 1
                log_fn(f"  ✓ تم تصحيح المسودة #{matched_id} وتأكيد مطابقتها 100% للإكسيل!")
            else:
                stats["failed"] += 1
                log_fn(f"  ✗ بقيت فروقات بعد التصحيح في #{matched_id}: {' | '.join(rem_issues)}")
        except Exception as exc:
            stats["failed"] += 1
            err = str(exc)
            log_fn(f"  ✗ تعذر مراجعة/تصحيح المسودة #{draft_id or '?'} ({internal_id}): {err}")
            dump_debug(page, f"review_{internal_id}", err)
            _close_submission_page(page)

    log_fn("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
    log_fn(
        f"نتيجة مراجعة الدفعة ({stats['total']} مسودة): "
        f"✓ {stats['matched']} مطابقة | 🛠 {stats['fixed']} تم تصحيحها | ⚠ {stats['failed']} تحتاج تدخل يدوي"
    )
    log_fn("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
    return stats


def _extract_header_internal_id(body_text: str) -> str:
    clean = re.sub(r"[\u200e\u200f\u202a-\u202e]+", "", body_text or "")
    clean = re.sub(r"\s+", " ", clean)
    m = re.search(r"الرقم\s+الداخل[يى]\s*([A-Za-z0-9\-_/]+)", clean)
    return m.group(1).strip() if m else ""


def _is_draft_ready_text(body_text: str) -> bool:
    clean = re.sub(r"[\u200e\u200f\u202a-\u202e]+", "", body_text or "")
    clean = re.sub(r"\s+", " ", clean)
    return bool(re.search(r"مسودة\s*\(\s*جاهزة\s*\)", clean)) or "تم الحفظ" in clean


def finalize_step(
    page: Page,
    mode: str,
    internal_id: str,
    expected_dt_iso: Optional[str] = None,
    is_update: bool = False,
    log_fn=log,
) -> tuple[str, str, dict[str, str]]:
    """Return (eta_status, message, meta)."""
    _dismiss_teaching_bubble(page)

    if mode == "draft":
        log_fn(f"4/4 {'حفظ تعديلات' if is_update else 'حفظ'} الفاتورة {internal_id} كمسودة على البوابة...")
        save_btn = page.locator(
            "button.ms-Button--default.ms-Button--hasMenu[aria-label='حفظ'], "
            "div.navigation button.ms-Button--default[aria-label='حفظ'], "
            "div.navigation button.ms-Button--hasMenu[aria-roledescription='split button']"
        ).first
        if save_btn.count() == 0:
            save_btn = page.locator("div.navigation button").filter(has_text=re.compile(r"^\s*حفظ\s*$")).first
        save_btn.wait_for(state="visible", timeout=10000)

        saved_info: dict[str, Any] = {}
        sent_dt_iso = ""
        sent_internal_id = ""
        try:
            with page.expect_response(
                lambda r: "/api/v1/documents/drafts" in r.url and r.request.method in ("POST", "PUT", "PATCH"),
                timeout=25000,
            ) as resp_info:
                save_btn.click()
            resp = resp_info.value
            try:
                req_raw = resp.request.post_data
                if req_raw:
                    req_obj = json.loads(req_raw)
                    doc_obj = req_obj.get("document") if isinstance(req_obj.get("document"), dict) else req_obj
                    sent_dt_iso = str(doc_obj.get("dateTimeIssued") or req_obj.get("dateTimeIssued") or "").strip()
                    sent_internal_id = str(
                        doc_obj.get("internalID")
                        or doc_obj.get("internalId")
                        or req_obj.get("internalID")
                        or req_obj.get("internalId")
                        or ""
                    ).strip()
            except Exception:
                pass
            if resp.ok:
                try:
                    saved_info = resp.json() if resp.text().strip() else {}
                except Exception:
                    saved_info = {}
            else:
                raise RuntimeError(f"فشل حفظ المسودة (HTTP {resp.status}): {resp.text()[:300]}")
        except PwTimeout:
            # Auto-save frequently finishes just before clicking حفظ; check normalized header badge
            time.sleep(1.0)
            body = page.inner_text("body")
            if _is_draft_ready_text(body):
                hdr_iid = sent_internal_id or _extract_header_internal_id(body)
                log_fn(f"  ✓ المسودة محفوظة وجاهزة بالفعل (الرقم الداخلي بالبوابة: {hdr_iid or 'غير ظاهر'}).")
                return (
                    "PortalDraft",
                    f"تم حفظ المسودة (جاهزة){f' [داخلي {hdr_iid}]' if hdr_iid else ''} — وقّع حتى 10 مسودات بـ PIN واحد.",
                    {"draftId": "", "portalInternalId": hdr_iid, "sentDateTimeIssued": sent_dt_iso},
                )
            raise RuntimeError("لم تصل استجابة تأكيد حفظ المسودة من بوابة الضرائب.")

        draft_id = str(saved_info.get("draftId") or saved_info.get("id") or "")
        if not sent_internal_id:
            sent_internal_id = str(saved_info.get("internalId") or saved_info.get("internalID") or "")
        if not sent_internal_id:
            try:
                sent_internal_id = _extract_header_internal_id(page.inner_text("body"))
            except Exception:
                pass
        ready = saved_info.get("isSubmissionReady", True if is_update else False)
        errors = saved_info.get("errors") or []
        if errors or not ready:
            raise RuntimeError(f"المسودة اتحفظت #{draft_id} لكن غير جاهزة: {errors}")

        dt_note = ""
        if expected_dt_iso and sent_dt_iso:
            try:
                exp_dt = parse_iso_to_cairo(expected_dt_iso)
                got_dt = parse_iso_to_cairo(sent_dt_iso)
                if abs((exp_dt - got_dt).total_seconds()) <= 120:
                    log_fn(f"  ✓ تأكيد التاريخ في المسودة: {got_dt.strftime('%d/%m/%Y %I:%M %p').lower()} ({sent_dt_iso})")
                    dt_note = f" | التاريخ: {got_dt.strftime('%Y-%m-%d %H:%M')}"
                else:
                    log_fn(
                        f"  ⚠ تنبيه: المسودة #{draft_id} اتحفظت بتاريخ {got_dt.strftime('%Y-%m-%d %H:%M')} "
                        f"مختلف عن المطلوب {exp_dt.strftime('%Y-%m-%d %H:%M')}!"
                    )
                    dt_note = f" | ⚠ تاريخ مختلف: {got_dt.strftime('%Y-%m-%d %H:%M')} بدلاً من {exp_dt.strftime('%Y-%m-%d %H:%M')}"
            except Exception:
                pass
        meta = {
            "draftId": draft_id,
            "portalInternalId": sent_internal_id,
            "sentDateTimeIssued": sent_dt_iso,
        }
        return "PortalDraft", f"تم حفظ المسودة جاهزة (#{draft_id}){dt_note} — ادخل (مسودة) ووقّع حتى 10 فواتير بـ PIN واحد!", meta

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
                return "PortalSubmitted", "تم الإرسال والتوقيع بنجاح عبر بوابة الضرائب.", {}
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
    review_every: int = 10,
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
            draft_batch: list[dict] = []
            while (max_jobs <= 0 or done < max_jobs) and not (stop_evt is not None and stop_evt.is_set()):
                job = erp.claim_next_job()
                if not job:
                    if mode == "draft" and draft_batch and not (stop_evt is not None and stop_evt.is_set()):
                        review_and_fix_draft_batch(page, draft_batch, log_fn=log_fn, stop_evt=stop_evt)
                        draft_batch.clear()
                    log_fn("لا توجد فواتير منتظرة حالياً... انتظار 8 ثواني.")
                    for _ in range(16):
                        if stop_evt is not None and stop_evt.is_set():
                            break
                        time.sleep(0.5)
                    continue

                job_id = job["id"]
                internal_id = job.get("invoiceInternalId", "")
                issue_mode = job.get("issueMode")
                doc = job.get("etaPayload") or {}
                log_fn(f"▶ استلام مهمة {job_id[:8]} للفاتورة {internal_id}")
                try:
                    applied_dt = start_new_simple_invoice_v1(
                        page,
                        doc=doc,
                        issue_mode=issue_mode,
                        log_fn=log_fn,
                    )
                    fill_buyer_step(page, doc, log_fn=log_fn)
                    fill_lines_step(page, doc, log_fn=log_fn)
                    expected_dt = str(doc.get("dateTimeIssued") or "") if applied_dt is not None else None
                    eta_status, msg, meta = finalize_step(
                        page,
                        mode,
                        internal_id,
                        expected_dt_iso=expected_dt,
                        log_fn=log_fn,
                    )
                    erp.report_result(
                        job_id,
                        {
                            "status": "completed",
                            "invoiceStatus": "submitted",
                            "etaStatus": eta_status,
                            "resultPayload": {
                                "mode": f"PORTAL_{mode.upper()}",
                                "message": msg,
                                **meta,
                            },
                        },
                    )
                    log_fn(f"✓ {internal_id}: {msg}")
                    if mode == "draft":
                        draft_batch.append(
                            {
                                "job_id": job_id,
                                "internal_id": internal_id,
                                "draft_id": meta.get("draftId", ""),
                                "portal_internal_id": meta.get("portalInternalId", ""),
                                "issue_mode": issue_mode,
                                "expected_doc": doc,
                            }
                        )
                        if review_every > 0 and len(draft_batch) >= review_every:
                            review_and_fix_draft_batch(page, draft_batch, log_fn=log_fn, stop_evt=stop_evt)
                            draft_batch.clear()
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

            # Review any remaining saved drafts when the batch finishes cleanly
            if mode == "draft" and draft_batch and not (stop_evt is not None and stop_evt.is_set()):
                review_and_fix_draft_batch(page, draft_batch, log_fn=log_fn, stop_evt=stop_evt)
                draft_batch.clear()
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
    ttk.Radiobutton(opts, text="حفظ كمسودات + مراجعة وتصحيح تلقائي بعد كل 10 فواتير (موصى به — وقّع حتى 10 مسودات بـ PIN واحد)", variable=mode_var, value="draft").pack(anchor="e", padx=10, pady=3)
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
    parser.add_argument("--review-every", type=int, default=10, help="Auto-review & fix saved drafts after every N drafts (draft mode)")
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

    run_portal_assist(mode, max_jobs, probe, review_every=args.review_every)


if __name__ == "__main__":
    main()
