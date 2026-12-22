"""Data-driven Workflow Engine for ETA Portal Assist (same architecture as Sahl WorkflowEngine).

Features:
  - Executes ordered, toggleable JSON workflows loaded from workflows.json (synced remotely from ERP /workflows)
  - Tracks live per-step status and exact durationMs into last_run for speed profiling
  - Supports {{variable}} template substitution
  - Falls back cleanly to bundled default workflows if local workflows.json is missing
"""
from __future__ import annotations

import json
import re
import threading
import time
from pathlib import Path
from typing import Any, Callable, Optional

VAR_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_]+)\s*\}\}")

ETA_TOOL_CATALOG: list[dict[str, Any]] = [
    {"tool": "open_new_invoice_v1", "label": "فتح فاتورة جديدة v1.0 بسيطة"},
    {"tool": "apply_issue_datetime", "label": "ضبط تاريخ ووقت الإصدار (بدون لمس التسليم)"},
    {"tool": "continue_wizard", "label": "الانتقال للخطوة التالية (استمر)"},
    {"tool": "fill_buyer_and_address", "label": "تعبئة بيانات المشتري والعنوان"},
    {"tool": "fill_line_items", "label": "إضافة البنود والأصناف (Turbo)"},
    {"tool": "save_draft_fast", "label": "حفظ الفاتورة كمسودة جاهزة"},
    {"tool": "sign_and_submit_manual", "label": "تسجيل وإرسال (توقيع يدوي)"},
    {"tool": "close_to_new_document", "label": "العودة السريعة لصفحة وثيقة جديدة"},
    {"tool": "report_job_ack", "label": "إرسال تأكيد الإنجاز للـ ERP (ACK)"},
    {"tool": "review_and_fix_batch", "label": "مراجعة وتصحيح دفعة المسودات"},
    {"tool": "run_reconcile", "label": "تشغيل المراجع التلقائي (Supervisor)"},
]


def render_template(template: Any, ctx: dict[str, Any]) -> str:
    if template is None:
        return ""
    return VAR_RE.sub(lambda m: str(ctx.get(m.group(1), "")), str(template))


def load_workflows(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    raw = json.loads(path.read_text(encoding="utf-8-sig"))
    wfs = raw.get("workflows", []) if isinstance(raw, dict) else []
    return list(wfs) if isinstance(wfs, list) else []


def save_workflows(path: Path, workflows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps({"workflows": workflows}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


class EtaWorkflowEngine:
    """Executes Sahl-style JSON workflows with per-step timing telemetry."""

    def __init__(
        self,
        workflows_path: Path,
        handlers: dict[str, Callable[[dict[str, Any], dict[str, Any]], Any]],
        log_fn: Callable[[str], None],
        default_workflows: Optional[list[dict[str, Any]]] = None,
    ):
        self.workflows_path = workflows_path
        self.handlers = handlers
        self.log_fn = log_fn
        self.default_workflows = default_workflows or []
        self.lock = threading.Lock()
        self.last_run: Optional[dict[str, Any]] = None

    def get_workflows(self) -> list[dict[str, Any]]:
        wfs = load_workflows(self.workflows_path)
        return wfs if wfs else list(self.default_workflows)

    def get_workflow_by_id(self, wf_id: str) -> Optional[dict[str, Any]]:
        wfs = self.get_workflows()
        found = next((w for w in wfs if w.get("id") == wf_id), None)
        if found:
            return found
        return next((w for w in self.default_workflows if w.get("id") == wf_id), None)

    def execute_workflow(
        self,
        workflow_id: str,
        ctx: dict[str, Any],
        stop_evt: Optional[threading.Event] = None,
    ) -> dict[str, Any]:
        with self.lock:
            wf = self.get_workflow_by_id(workflow_id)
            if not wf:
                raise RuntimeError(f"المهمة (Workflow) غير موجودة: {workflow_id}")

            steps = list(wf.get("steps") or [])
            t_start = time.perf_counter()
            run_state: dict[str, Any] = {
                "workflowId": wf.get("id"),
                "workflowName": wf.get("name") or wf.get("id"),
                "internalId": str(ctx.get("internal_id") or ""),
                "speedProfile": str(ctx.get("speed_profile") or "turbo"),
                "status": "running",
                "startedAt": time.time(),
                "finishedAt": None,
                "totalDurationMs": 0,
                "steps": [
                    {
                        "id": s.get("id", f"s-{idx}"),
                        "tool": s.get("tool", ""),
                        "label": s.get("label") or s.get("tool", ""),
                        "status": "skipped" if not s.get("enabled", True) else "pending",
                        "durationMs": 0,
                        "message": "",
                    }
                    for idx, s in enumerate(steps)
                ],
            }
            self.last_run = run_state

            try:
                for idx, step in enumerate(steps):
                    st = run_state["steps"][idx]
                    if not step.get("enabled", True):
                        continue
                    if stop_evt is not None and stop_evt.is_set():
                        raise RuntimeError("تم الإيقاف بناءً على طلب المستخدم.")

                    tool = str(step.get("tool") or "").strip()
                    handler = self.handlers.get(tool)
                    if handler is None:
                        raise RuntimeError(f"أداة غير معروفة في الـ Workflow: {tool}")

                    params = {
                        k: (render_template(v, ctx) if isinstance(v, str) else v)
                        for k, v in (step.get("params") or {}).items()
                    }
                    st["status"] = "running"
                    step_t0 = time.perf_counter()
                    try:
                        out = handler(params, ctx)
                        st["status"] = "done"
                        st["durationMs"] = int((time.perf_counter() - step_t0) * 1000)
                        if isinstance(out, str):
                            st["message"] = out[:240]
                    except Exception as exc:
                        st["status"] = "failed"
                        st["durationMs"] = int((time.perf_counter() - step_t0) * 1000)
                        st["message"] = str(exc)[:300]
                        raise

                run_state["status"] = "done"
                return run_state
            except Exception as exc:
                run_state["status"] = "failed"
                run_state["error"] = str(exc)[:400]
                raise
            finally:
                run_state["finishedAt"] = time.time()
                run_state["totalDurationMs"] = int((time.perf_counter() - t_start) * 1000)
                self.last_run = run_state
