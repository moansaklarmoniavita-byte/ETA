"""ETA Local Signing Agent — lightweight Windows background agent with Tkinter UI.

Polls the ETA ERP cloud API (Vercel + Neon Postgres) over HTTPS, processes queued
invoice jobs either in DRY_RUN mode or LIVE_PKCS11 mode using a local hardware
USB Token (CAdES-BES), and reports UUID/status back without touching Chrome,
mouse, or keyboard.
"""
import platform
import queue
import threading
import time
import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from typing import Optional

import requests

from dpapi_store import DB_PATH, LocalStore
from eta_signer import (
    EtaApiClient,
    canonicalize_document,
    detect_pkcs11_library,
    sha256_hex,
    sign_cades_bes_pkcs11,
)

AGENT_VERSION = "1.0.0"


DEFAULT_SERVER_URL = "https://eta-erp.vercel.app"


class AgentWorker(threading.Thread):
    def __init__(self, store: LocalStore, log_q: "queue.Queue[str]", status_cb):
        super().__init__(daemon=True)
        self.store = store
        self.log_q = log_q
        self.status_cb = status_cb
        self._stop_evt = threading.Event()
        self.running = False

    def log(self, msg: str):
        ts = time.strftime("%H:%M:%S")
        self.log_q.put(f"[{ts}] {msg}")

    def stop(self):
        self._stop_evt.set()
        self.running = False

    def _headers(self):
        api_key = self.store.get_secret("agent_api_key")
        return {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "User-Agent": f"ETA-Signing-Agent/{AGENT_VERSION}",
        }

    def _heartbeat(self, server_url: str, mode: str, pkcs11_lib: str):
        import os

        pkcs11_state = "ready" if (pkcs11_lib and os.path.exists(pkcs11_lib)) else "missing_dll"
        resp = requests.post(
            f"{server_url}/api/agent/heartbeat",
            headers=self._headers(),
            json={
                "hostname": platform.node(),
                "agentVersion": AGENT_VERSION,
                "mode": mode,
                "pkcs11Status": pkcs11_state,
                "tokenCertOwner": self.store.get_config("cert_owner_hint", ""),
            },
            timeout=15,
        )
        resp.raise_for_status()

    def _claim_next_job(self, server_url: str) -> Optional[dict]:
        resp = requests.post(
            f"{server_url}/api/agent/jobs/next",
            headers=self._headers(),
            json={"hostname": platform.node()},
            timeout=20,
        )
        if resp.status_code == 204:
            return None
        resp.raise_for_status()
        data = resp.json()
        return data.get("job")

    def _report_result(self, server_url: str, job_id: str, payload: dict):
        resp = requests.post(
            f"{server_url}/api/agent/jobs/{job_id}/result",
            headers=self._headers(),
            json=payload,
            timeout=25,
        )
        resp.raise_for_status()

    def _process_job(self, server_url: str, mode: str, eta_env: str, pkcs11_lib: str, job: dict):
        job_id = job["id"]
        internal_id = job.get("invoiceInternalId", "")
        doc = job.get("etaPayload") or {}
        job_type = job.get("jobType", "sign_and_submit")

        self.log(f"استلام مهمة {job_id[:8]} للفاتورة {internal_id} ({job_type})")

        try:
            canonical_bytes = canonicalize_document(doc)
            digest = sha256_hex(canonical_bytes)

            if job_type == "dry_run" or mode == "DRY_RUN":
                msg = f"Dry-Run ناجح (SHA-256: {digest[:16]}...)"
                self._report_result(
                    server_url,
                    job_id,
                    {
                        "status": "completed",
                        "invoiceStatus": "dry_run",
                        "resultPayload": {
                            "mode": "DRY_RUN",
                            "sha256": digest,
                            "canonicalLength": len(canonical_bytes),
                        },
                    },
                )
                self.store.log_job(job_id, internal_id, "dry_run", "", msg)
                self.log(f"✓ {msg}")
                return

            # LIVE_PKCS11 signing & submission
            client_id = self.store.get_secret("eta_client_id")
            client_secret = self.store.get_secret("eta_client_secret")
            token_pin = self.store.get_secret("token_pin")
            cert_filter = self.store.get_config("cert_owner_hint", "")

            if not client_id or not client_secret:
                raise ValueError("ETA Client ID / Client Secret غير مضبوطين محلياً.")
            if not token_pin:
                raise ValueError("USB Token PIN غير مضبوط محلياً.")

            self.log(f"توقيع الفاتورة {internal_id} بالـ USB Token...")
            sig_b64, cert_subject = sign_cades_bes_pkcs11(canonical_bytes, pkcs11_lib, token_pin, cert_filter)
            signed_doc = dict(doc)
            signed_doc["signatures"] = [{"signatureType": "I", "value": sig_b64}]

            eta = EtaApiClient(eta_env, client_id, client_secret)
            self.log(f"رفع الفاتورة {internal_id} إلى ETA ({eta_env})...")
            res = eta.submit_document(signed_doc)

            accepted = res.get("acceptedDocuments") or []
            rejected = res.get("rejectedDocuments") or []
            submission_id = res.get("submissionId", "")

            if accepted:
                acc = accepted[0]
                uuid = acc.get("uuid", "")
                long_id = acc.get("longId", "")
                self._report_result(
                    server_url,
                    job_id,
                    {
                        "status": "completed",
                        "invoiceStatus": "submitted",
                        "etaUuid": uuid,
                        "etaSubmissionId": submission_id,
                        "etaLongId": long_id,
                        "etaStatus": "Submitted",
                        "resultPayload": {"response": res, "signer": cert_subject, "sha256": digest},
                    },
                )
                self.store.log_job(job_id, internal_id, "submitted", uuid, f"تم الإرسال: {uuid}")
                self.log(f"✓ تم إرسال الفاتورة بنجاح! UUID: {uuid}")
            else:
                err_text = str(rejected[0] if rejected else res)[:1000]
                self._report_result(
                    server_url,
                    job_id,
                    {
                        "status": "failed",
                        "invoiceStatus": "invalid",
                        "etaSubmissionId": submission_id,
                        "etaStatus": "Rejected",
                        "errorMessage": err_text,
                        "resultPayload": {"response": res, "signer": cert_subject, "sha256": digest},
                    },
                )
                self.store.log_job(job_id, internal_id, "invalid", "", err_text)
                self.log(f"✗ رفض من ETA: {err_text[:600]}")

        except Exception as exc:
            err = str(exc)
            self.log(f"✗ خطأ في المهمة {internal_id}: {err}")
            self.store.log_job(job_id, internal_id, "failed", "", err)
            try:
                self._report_result(
                    server_url,
                    job_id,
                    {
                        "status": "failed",
                        "invoiceStatus": "failed",
                        "errorMessage": err[:1000],
                    },
                )
            except Exception as report_exc:
                self.log(f"! فشل إرسال تقرير الخطأ للسيرفر: {report_exc}")

    def run(self):
        self.running = True
        self.status_cb("متصل / جاري المراقبة")
        self.log("بدء تشغيل ETA Signing Agent")
        last_hb = 0.0

        while not self._stop_evt.is_set():
            server_url = (self.store.get_config("server_url", "") or "").rstrip("/")
            poll_sec = max(3, int(self.store.get_config("poll_seconds", 8)))
            mode = self.store.get_config("mode", "DRY_RUN")
            eta_env = self.store.get_config("eta_env", "production")
            pkcs11_lib = self.store.get_config("pkcs11_lib", "") or detect_pkcs11_library()

            if not server_url or not self.store.get_secret("agent_api_key"):
                self.status_cb("بانتظار الإعدادات")
                self._stop_evt.wait(2)
                continue

            try:
                now = time.time()
                if now - last_hb >= 30:
                    self._heartbeat(server_url, mode, pkcs11_lib)
                    last_hb = now
                    self.status_cb(f"Online ({mode})")

                job = self._claim_next_job(server_url)
                if job:
                    self._process_job(server_url, mode, eta_env, pkcs11_lib, job)
                    continue
            except Exception as exc:
                self.status_cb("خطأ اتصال")
                self.log(f"! تعذر الاتصال بالسيرفر: {exc}")

            self._stop_evt.wait(poll_sec)

        self.running = False
        self.status_cb("متوقف")
        self.log("تم إيقاف الـ Agent")


class AgentApp(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title("ETA Local Signing Agent")
        self.geometry("760x620")
        self.store = LocalStore()
        self.log_q: "queue.Queue[str]" = queue.Queue()
        self.worker: Optional[AgentWorker] = None
        self._build_ui()
        self._drain_logs()

    def _build_ui(self):
        pad = {"padx": 10, "pady": 5}
        header = ttk.Frame(self)
        header.pack(fill="x", padx=12, pady=(10, 4))
        ttk.Label(header, text="ETA Local Signing Agent", font=("Segoe UI", 14, "bold")).pack(side="left")
        self.status_var = tk.StringVar(value="متوقف")
        ttk.Label(header, textvariable=self.status_var, font=("Segoe UI", 10, "bold")).pack(side="right")

        form = ttk.LabelFrame(self, text="إعدادات الاتصال والتوقيع المحلي (تُشفّر بـ Windows DPAPI)")
        form.pack(fill="x", padx=12, pady=6)

        self.server_var = tk.StringVar(value=self.store.get_config("server_url", DEFAULT_SERVER_URL) or DEFAULT_SERVER_URL)
        self.api_key_var = tk.StringVar(value="")
        self.client_id_var = tk.StringVar(value="")
        self.client_secret_var = tk.StringVar(value="")
        self.pin_var = tk.StringVar(value="")
        self.mode_var = tk.StringVar(value=self.store.get_config("mode", "DRY_RUN"))
        self.env_var = tk.StringVar(value=self.store.get_config("eta_env", "production"))
        self.poll_var = tk.StringVar(value=str(self.store.get_config("poll_seconds", 8)))
        self.cert_hint_var = tk.StringVar(value=self.store.get_config("cert_owner_hint", "عبد السلام محمد محمود محمد"))
        self.dll_var = tk.StringVar(value=self.store.get_config("pkcs11_lib", "") or detect_pkcs11_library())

        rows = [
            ("رابط نظام الـ ERP (Vercel URL):", self.server_var, False),
            ("Agent API Key (اتركه فارغاً للإبقاء على الحالي):", self.api_key_var, True),
            ("ETA Client ID (اتركه فارغاً للإبقاء):", self.client_id_var, False),
            ("ETA Client Secret (اتركه فارغاً للإبقاء):", self.client_secret_var, True),
            ("USB Token PIN (اتركه فارغاً للإبقاء):", self.pin_var, True),
            ("فلتر اسم الشهادة (اختياري):", self.cert_hint_var, False),
            ("معدل السحب بالثواني (Poll):", self.poll_var, False),
        ]
        for r, (label, var, secret) in enumerate(rows):
            ttk.Label(form, text=label).grid(row=r, column=0, sticky="w", **pad)
            ttk.Entry(form, textvariable=var, width=48, show="•" if secret else "").grid(row=r, column=1, sticky="ew", **pad)

        ttk.Label(form, text="وضع التشغيل:").grid(row=7, column=0, sticky="w", **pad)
        mode_box = ttk.Frame(form)
        mode_box.grid(row=7, column=1, sticky="w", **pad)
        ttk.Combobox(mode_box, textvariable=self.mode_var, values=["DRY_RUN", "LIVE_PKCS11"], state="readonly", width=18).pack(side="left")
        ttk.Label(mode_box, text="   بيئة ETA:").pack(side="left")
        ttk.Combobox(mode_box, textvariable=self.env_var, values=["production", "preprod"], state="readonly", width=14).pack(side="left", padx=6)

        ttk.Label(form, text="ملف PKCS#11 DLL:").grid(row=8, column=0, sticky="w", **pad)
        dll_box = ttk.Frame(form)
        dll_box.grid(row=8, column=1, sticky="ew", **pad)
        ttk.Entry(dll_box, textvariable=self.dll_var, width=38).pack(side="left", fill="x", expand=True)
        ttk.Button(dll_box, text="استعراض...", command=self._pick_dll).pack(side="right", padx=(6, 0))
        form.columnconfigure(1, weight=1)

        btns = ttk.Frame(self)
        btns.pack(fill="x", padx=12, pady=6)
        ttk.Button(btns, text="حفظ الإعدادات", command=self._save).pack(side="left", padx=4)
        self.start_btn = ttk.Button(btns, text="تشغيل Agent", command=self._start)
        self.start_btn.pack(side="left", padx=4)
        self.stop_btn = ttk.Button(btns, text="إيقاف", command=self._stop, state="disabled")
        self.stop_btn.pack(side="left", padx=4)
        ttk.Button(btns, text="فحص التوكن", command=self._check_token).pack(side="left", padx=4)
        ttk.Label(btns, text=f"DB: {DB_PATH}", foreground="#666").pack(side="right")

        log_frame = ttk.LabelFrame(self, text="سجل النشاط المباشر")
        log_frame.pack(fill="both", expand=True, padx=12, pady=(4, 12))
        self.log_text = tk.Text(log_frame, height=12, wrap="word", font=("Consolas", 9))
        self.log_text.pack(fill="both", expand=True, padx=6, pady=6)

    def _pick_dll(self):
        p = filedialog.askopenfilename(filetypes=[("PKCS#11 DLL", "*.dll"), ("All files", "*.*")])
        if p:
            self.dll_var.set(p)

    def _save(self):
        self.store.set_config("server_url", self.server_var.get().strip().rstrip("/"))
        self.store.set_config("mode", self.mode_var.get())
        self.store.set_config("eta_env", self.env_var.get())
        self.store.set_config("cert_owner_hint", self.cert_hint_var.get().strip())
        self.store.set_config("pkcs11_lib", self.dll_var.get().strip())
        try:
            self.store.set_config("poll_seconds", max(3, int(self.poll_var.get().strip())))
        except ValueError:
            self.store.set_config("poll_seconds", 8)

        if self.api_key_var.get().strip():
            self.store.set_secret("agent_api_key", self.api_key_var.get().strip())
            self.api_key_var.set("")
        if self.client_id_var.get().strip():
            self.store.set_secret("eta_client_id", self.client_id_var.get().strip())
            self.client_id_var.set("")
        if self.client_secret_var.get().strip():
            self.store.set_secret("eta_client_secret", self.client_secret_var.get().strip())
            self.client_secret_var.set("")
        if self.pin_var.get().strip():
            self.store.set_secret("token_pin", self.pin_var.get().strip())
            self.pin_var.set("")

        self.log_q.put("تم حفظ الإعدادات والأسرار مشفّرة محلياً بنجاح.")
        messagebox.showinfo("تم الحفظ", "تم حفظ الإعدادات بأمان عبر Windows DPAPI.")

    def _start(self):
        if self.worker and self.worker.is_alive():
            return
        self.worker = AgentWorker(self.store, self.log_q, lambda s: self.after(0, self.status_var.set, s))
        self.worker.start()
        self.start_btn.config(state="disabled")
        self.stop_btn.config(state="normal")

    def _stop(self):
        if self.worker:
            self.worker.stop()
        self.start_btn.config(state="normal")
        self.stop_btn.config(state="disabled")

    def _check_token(self):
        import os

        dll = self.dll_var.get().strip() or detect_pkcs11_library()
        if not dll or not os.path.exists(dll):
            self.log_q.put(f"✗ ملف PKCS#11 غير موجود: {dll or '(فارغ)'}")
            messagebox.showerror("فحص التوكن", "ملف PKCS#11 DLL غير موجود.")
            return
        try:
            import pkcs11

            lib = pkcs11.lib(dll)
            slots = lib.get_slots(token_present=True)
            if not slots:
                self.log_q.put(f"! DLL سليم ({dll}) لكن لا يوجد USB Token موصّل حالياً.")
                messagebox.showwarning("فحص التوكن", "ملف الدرايفر سليم، لكن ركّب الـ USB Token في اللابتوب ثم أعد المحاولة.")
                return
            tok = slots[0].get_token()
            msg = f"✓ تم اكتشاف التوكن بنجاح: {tok.label} (DLL: {os.path.basename(dll)})"
            self.log_q.put(msg)
            messagebox.showinfo("فحص التوكن", msg)
        except Exception as exc:
            self.log_q.put(f"✗ خطأ فحص التوكن: {exc}")
            messagebox.showerror("فحص التوكن", str(exc))

    def _drain_logs(self):
        while not self.log_q.empty():
            line = self.log_q.get_nowait()
            self.log_text.insert("end", line + "\n")
            self.log_text.see("end")
        self.after(300, self._drain_logs)


if __name__ == "__main__":
    app = AgentApp()
    app.mainloop()
