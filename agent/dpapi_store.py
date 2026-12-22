"""Windows DPAPI-encrypted local secret store.
Secrets (Agent API Key, ETA Client ID/Secret, USB Token PIN) stay encrypted
on the user's Windows machine and can only be decrypted by the same Windows user.
"""
import base64
import ctypes
from ctypes import wintypes
import json
import os
import sqlite3
from typing import Optional

DB_DIR = os.path.join(os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "ETA-Signing-Agent")
DB_PATH = os.path.join(DB_DIR, "agent_state.db")


class DATA_BLOB(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _dpapi_protect(raw: bytes) -> bytes:
    if os.name != "nt":
        return raw
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    in_buf = ctypes.create_string_buffer(raw, len(raw))
    in_blob = DATA_BLOB(len(raw), in_buf)
    out_blob = DATA_BLOB()
    if not crypt32.CryptProtectData(ctypes.byref(in_blob), "ETA-Agent", None, None, None, 0, ctypes.byref(out_blob)):
        raise RuntimeError("DPAPI CryptProtectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


def _dpapi_unprotect(enc: bytes) -> bytes:
    if os.name != "nt":
        return enc
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    in_buf = ctypes.create_string_buffer(enc, len(enc))
    in_blob = DATA_BLOB(len(enc), in_buf)
    out_blob = DATA_BLOB()
    if not crypt32.CryptUnprotectData(ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob)):
        raise RuntimeError("DPAPI CryptUnprotectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


class LocalStore:
    def __init__(self, db_path: str = DB_PATH):
        os.makedirs(os.path.dirname(db_path), exist_ok=True)
        self.db_path = db_path
        self._init()

    def _conn(self):
        return sqlite3.connect(self.db_path, timeout=10)

    def _init(self):
        with self._conn() as c:
            c.execute("CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT)")
            c.execute("CREATE TABLE IF NOT EXISTS secrets (key TEXT PRIMARY KEY, value_b64 TEXT)")
            c.execute(
                """CREATE TABLE IF NOT EXISTS job_log (
                    job_id TEXT PRIMARY KEY,
                    invoice_internal_id TEXT,
                    status TEXT,
                    eta_uuid TEXT,
                    message TEXT,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )"""
            )
            c.execute(
                """CREATE TABLE IF NOT EXISTS draft_history (
                    job_id TEXT PRIMARY KEY,
                    invoice_internal_id TEXT,
                    draft_id TEXT,
                    portal_internal_id TEXT,
                    duration_ms INTEGER DEFAULT 0,
                    review_status TEXT DEFAULT 'pending',
                    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
                )"""
            )

    def set_config(self, key: str, value) -> None:
        with self._conn() as c:
            c.execute(
                "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, json.dumps(value, ensure_ascii=False)),
            )

    def get_config(self, key: str, default=None):
        with self._conn() as c:
            row = c.execute("SELECT value FROM config WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else default

    def set_secret(self, key: str, plain: str) -> None:
        enc = _dpapi_protect(plain.encode("utf-8"))
        with self._conn() as c:
            c.execute(
                "INSERT INTO secrets(key, value_b64) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value_b64=excluded.value_b64",
                (key, base64.b64encode(enc).decode("ascii")),
            )

    def get_secret(self, key: str, default: str = "") -> str:
        with self._conn() as c:
            row = c.execute("SELECT value_b64 FROM secrets WHERE key=?", (key,)).fetchone()
        if not row:
            return default
        try:
            return _dpapi_unprotect(base64.b64decode(row[0])).decode("utf-8")
        except Exception:
            return default

    def log_job(self, job_id: str, internal_id: str, status: str, eta_uuid: Optional[str], message: str) -> None:
        with self._conn() as c:
            c.execute(
                """INSERT INTO job_log(job_id, invoice_internal_id, status, eta_uuid, message)
                   VALUES(?, ?, ?, ?, ?)
                   ON CONFLICT(job_id) DO UPDATE SET status=excluded.status, eta_uuid=excluded.eta_uuid, message=excluded.message""",
                (job_id, internal_id, status, eta_uuid or "", message[:500]),
            )

    def record_draft(
        self,
        job_id: str,
        internal_id: str,
        draft_id: str,
        portal_internal_id: str,
        duration_ms: int = 0,
        review_status: str = "pending",
    ) -> None:
        with self._conn() as c:
            c.execute(
                """INSERT INTO draft_history(job_id, invoice_internal_id, draft_id, portal_internal_id, duration_ms, review_status, updated_at)
                   VALUES(?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                   ON CONFLICT(job_id) DO UPDATE SET
                     draft_id=COALESCE(NULLIF(excluded.draft_id, ''), draft_history.draft_id),
                     portal_internal_id=COALESCE(NULLIF(excluded.portal_internal_id, ''), draft_history.portal_internal_id),
                     duration_ms=CASE WHEN excluded.duration_ms > 0 THEN excluded.duration_ms ELSE draft_history.duration_ms END,
                     review_status=excluded.review_status,
                     updated_at=CURRENT_TIMESTAMP""",
                (job_id, internal_id, draft_id or "", portal_internal_id or "", int(duration_ms or 0), review_status),
            )

    def recent_logs(self, limit: int = 30):
        with self._conn() as c:
            return c.execute(
                "SELECT job_id, invoice_internal_id, status, eta_uuid, message, created_at FROM job_log ORDER BY rowid DESC LIMIT ?",
                (limit,),
            ).fetchall()
