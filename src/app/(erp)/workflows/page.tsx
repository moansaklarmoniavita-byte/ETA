"use client";

import React, { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Copy, Cpu, KeyRound, Play, Plus, RefreshCw, RotateCcw, Save, Trash2, Workflow, X, XCircle, Zap } from "lucide-react";
import { StatusBadge, fmtDate, fmtMoney } from "@/components/StatusBadge";

interface JobRow {
  id: string;
  invoice_id: string;
  internal_id: string;
  buyer_name: string;
  grand_total: number;
  job_type: string;
  status: string;
  attempts: number;
  max_attempts: number;
  eta_uuid: string | null;
  agent_name: string | null;
  error_message: string | null;
  created_at: string;
}

interface TemplateRow {
  id: string;
  name: string;
  description: string;
  is_default: boolean;
  config: Record<string, unknown>;
}

interface AgentRow {
  id: string;
  name: string;
  api_key_prefix: string;
  hostname: string | null;
  mode: string;
  pkcs11_status: string;
  agent_version: string | null;
  last_heartbeat_at: string | null;
  is_active: boolean;
}

interface PortalStep {
  id: string;
  tool: string;
  label: string;
  params: Record<string, unknown>;
  enabled: boolean;
}

interface PortalWorkflow {
  id: string;
  name: string;
  description: string;
  trigger: string;
  enabled: boolean;
  steps: PortalStep[];
}

interface PortalToolMeta {
  tool: string;
  category: string;
  label: string;
  description: string;
}

interface PortalConfig {
  speedProfile: "turbo" | "balanced" | "safe";
  reviewEvery: number;
  pollIntervalSeconds: number;
  reconcileIntervalMinutes: number;
  maxJobsPerRun: number;
  defaultMode: "draft" | "sign";
  reuseBrowserRoute: boolean;
}

interface PortalRuntime {
  lastSyncAt: string | null;
  lastRun: {
    workflowName?: string;
    internalId?: string;
    speedProfile?: string;
    status?: string;
    totalDurationMs?: number;
    steps?: Array<{ id: string; tool: string; label: string; status: string; durationMs: number; message?: string }>;
  } | null;
}

function isOnline(ts: string | null): boolean {
  if (!ts) return false;
  return Date.now() - new Date(ts).getTime() < 90 * 1000;
}

export default function WorkflowsPage() {
  const [tab, setTab] = useState<"queue" | "studio" | "templates" | "agents">("queue");
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [portalCfg, setPortalCfg] = useState<PortalConfig>({
    speedProfile: "turbo",
    reviewEvery: 10,
    pollIntervalSeconds: 2,
    reconcileIntervalMinutes: 60,
    maxJobsPerRun: 10,
    defaultMode: "draft",
    reuseBrowserRoute: true,
  });
  const [portalWfs, setPortalWfs] = useState<PortalWorkflow[]>([]);
  const [portalTools, setPortalTools] = useState<PortalToolMeta[]>([]);
  const [portalRuntime, setPortalRuntime] = useState<PortalRuntime>({ lastSyncAt: null, lastRun: null });
  const [selectedWfId, setSelectedWfId] = useState("portal_create_draft");
  const [addToolKey, setAddToolKey] = useState("continue_wizard");
  const [savingStudio, setSavingStudio] = useState(false);
  const [agentName, setAgentName] = useState("");
  const [newApiKey, setNewApiKey] = useState("");
  const [msg, setMsg] = useState("");

  const [tplName, setTplName] = useState("");
  const [tplDesc, setTplDesc] = useState("");
  const [tplBuyerType, setTplBuyerType] = useState("P");
  const [tplMaxAmount, setTplMaxAmount] = useState(25000);
  const [tplTaxRate, setTplTaxRate] = useState(14);
  const [tplRandomAddr, setTplRandomAddr] = useState(true);
  const [tplMode, setTplMode] = useState("queue_for_agent");

  async function loadAll() {
    const [j, t, a, pw] = await Promise.all([
      fetch("/api/workflows/jobs").then((r) => r.json()),
      fetch("/api/workflows/templates").then((r) => r.json()),
      fetch("/api/agents").then((r) => r.json()),
      fetch("/api/portal-workflows").then((r) => r.json()),
    ]);
    if (j.ok) setJobs(j.jobs);
    if (t.ok) setTemplates(t.templates);
    if (a.ok) setAgents(a.agents);
    if (pw.ok) {
      if (pw.config) setPortalCfg(pw.config);
      if (Array.isArray(pw.workflows)) setPortalWfs(pw.workflows);
      if (Array.isArray(pw.toolCatalog)) setPortalTools(pw.toolCatalog);
      if (pw.runtime) setPortalRuntime(pw.runtime);
    }
  }

  const activeWf = portalWfs.find((w) => w.id === selectedWfId) || portalWfs[0] || null;

  function patchActiveWfSteps(updater: (steps: PortalStep[]) => PortalStep[]) {
    if (!activeWf) return;
    setPortalWfs((prev) =>
      prev.map((w) => (w.id === activeWf.id ? { ...w, steps: updater(w.steps) } : w))
    );
  }

  async function saveStudio(resetDefaults = false) {
    setSavingStudio(true);
    try {
      const res = await fetch("/api/portal-workflows", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          resetDefaults ? { resetDefaults: true } : { config: portalCfg, workflows: portalWfs }
        ),
      });
      const d = await res.json();
      if (d.ok) {
        if (d.config) setPortalCfg(d.config);
        if (d.workflows) setPortalWfs(d.workflows);
        setMsg(resetDefaults ? "تمت إعادة الضبط للخطوات الافتراضية." : "تم حفظ الإعدادات والخطوات — سيتم مزامنتها تلقائياً مع اللابتوب خلال ثوانٍ.");
      } else {
        setMsg(d.error || "تعذر الحفظ.");
      }
    } finally {
      setSavingStudio(false);
    }
  }

  async function sendStudioCommand(command: "review_now" | "reconcile_now") {
    const res = await fetch("/api/portal-workflows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command }),
    });
    const d = await res.json();
    if (d.ok) {
      setMsg(d.report?.summary || d.message || "تم تنفيذ الأمر.");
      loadAll();
    } else {
      setMsg(d.error || "تعذر تنفيذ الأمر.");
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function jobAction(id: string, action: "retry" | "cancel") {
    const res = await fetch("/api/workflows/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action }),
    });
    const d = await res.json();
    setMsg(d.ok ? "تم تنفيذ الإجراء." : d.error || "خطأ.");
    loadAll();
  }

  async function createAgent(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/agents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: agentName }),
    });
    const d = await res.json();
    if (d.ok) {
      setNewApiKey(d.apiKey);
      setAgentName("");
      loadAll();
    } else {
      setMsg(d.error || "تعذر إنشاء المفتاح.");
    }
  }

  async function toggleAgent(id: string, isActive: boolean) {
    await fetch("/api/agents", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, isActive }),
    });
    loadAll();
  }

  async function saveTemplate(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/workflows/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: tplName,
        description: tplDesc,
        isDefault: false,
        config: {
          buyerType: tplBuyerType,
          maxAmount: tplMaxAmount,
          taxRate: tplTaxRate,
          taxType: "T1",
          taxSubtype: "V009",
          randomizeAddress: tplRandomAddr,
          submissionMode: tplMode,
        },
      }),
    });
    const d = await res.json();
    if (d.ok) {
      setTplName("");
      setTplDesc("");
      setMsg("تم حفظ قالب الـ Workflow.");
      loadAll();
    } else {
      setMsg(d.error || "تعذر الحفظ.");
    }
  }

  async function delTemplate(id: string) {
    await fetch(`/api/workflows/templates?id=${id}`, { method: "DELETE" });
    loadAll();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">الـ Workflows وطابور التوقيع والـ Agents</h1>
          <p className="text-sm text-slate-500">تحكم كامل في طابور الفواتير، قوالب التشغيل المخصصة، وربط برنامج Windows المحلي (PKCS#11)</p>
        </div>
        <button onClick={loadAll} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold hover:bg-slate-50">
          <RefreshCw className="w-3.5 h-3.5" />
          تحديث
        </button>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="inline-flex flex-wrap p-1 rounded-xl bg-slate-200/70 gap-1">
        <button onClick={() => setTab("queue")} className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold ${tab === "queue" ? "bg-white shadow text-slate-900" : "text-slate-600"}`}>
          <RefreshCw className="w-3.5 h-3.5" />
          طابور المهام ({jobs.length})
        </button>
        <button onClick={() => setTab("studio")} className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold ${tab === "studio" ? "bg-white shadow text-emerald-700" : "text-slate-600"}`}>
          <Zap className="w-3.5 h-3.5" />
          استوديو البوابة (Sahl Turbo)
        </button>
        <button onClick={() => setTab("templates")} className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold ${tab === "templates" ? "bg-white shadow text-slate-900" : "text-slate-600"}`}>
          <Workflow className="w-3.5 h-3.5" />
          قوالب الـ Workflow ({templates.length})
        </button>
        <button onClick={() => setTab("agents")} className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold ${tab === "agents" ? "bg-white shadow text-slate-900" : "text-slate-600"}`}>
          <Cpu className="w-3.5 h-3.5" />
          أجهزة الـ Agent ({agents.length})
        </button>
      </div>

      {tab === "queue" && (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="p-3 text-start">الفاتورة</th>
                  <th className="p-3 text-start">المشتري</th>
                  <th className="p-3 text-start">الإجمالي</th>
                  <th className="p-3 text-start">النوع</th>
                  <th className="p-3 text-start">الحالة</th>
                  <th className="p-3 text-start">المحاولات</th>
                  <th className="p-3 text-start">الـ Agent</th>
                  <th className="p-3 text-start">ملاحظة / خطأ</th>
                  <th className="p-3 text-start">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!jobs.length ? (
                  <tr><td colSpan={9} className="p-8 text-center text-slate-400">الطابور فارغ حالياً.</td></tr>
                ) : (
                  jobs.map((j) => (
                    <tr key={j.id} className="hover:bg-slate-50">
                      <td className="p-3 font-mono font-semibold">{j.internal_id}</td>
                      <td className="p-3">{j.buyer_name}</td>
                      <td className="p-3 font-semibold">{fmtMoney(j.grand_total)}</td>
                      <td className="p-3 font-mono text-[11px]">{j.job_type}</td>
                      <td className="p-3"><StatusBadge status={j.status} /></td>
                      <td className="p-3">{j.attempts}/{j.max_attempts}</td>
                      <td className="p-3">{j.agent_name || "—"}</td>
                      <td className="p-3 max-w-[240px] truncate text-rose-600" title={j.error_message || ""}>
                        {j.eta_uuid ? <span className="text-emerald-700 font-mono">{j.eta_uuid}</span> : j.error_message || "—"}
                      </td>
                      <td className="p-3">
                        <div className="flex gap-1">
                          {(j.status === "failed" || j.status === "cancelled") && (
                            <button onClick={() => jobAction(j.id, "retry")} title="إعادة محاولة" className="p-1.5 rounded-lg hover:bg-emerald-100 text-emerald-700">
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {j.status === "pending" && (
                            <button onClick={() => jobAction(j.id, "cancel")} title="إلغاء" className="p-1.5 rounded-lg hover:bg-rose-100 text-rose-600">
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "studio" && (
        <div className="space-y-5 text-xs">
          {/* Speed Profile & Remote Control */}
          <div className="card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-1.5">
                  <Zap className="w-4 h-4 text-emerald-600" />
                  إعدادات محرك السرعة والمزامنة (Sahl-Style)
                </h2>
                <p className="text-[11px] text-slate-500">
                  أي تعديل هنا يتزامن تلقائياً مع برنامج البوابة على اللابتوب خلال ثوانٍ.
                  {portalRuntime.lastSyncAt ? ` • آخر مزامنة: ${fmtDate(portalRuntime.lastSyncAt)}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => sendStudioCommand("review_now")} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-800 font-bold hover:bg-amber-100">
                  <Play className="w-3.5 h-3.5" />
                  مراجعة المسودات الآن
                </button>
                <button type="button" onClick={() => sendStudioCommand("reconcile_now")} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-sky-300 bg-sky-50 text-sky-800 font-bold hover:bg-sky-100">
                  <RotateCcw className="w-3.5 h-3.5" />
                  تشغيل المراجع (Supervisor)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">وضع السرعة</label>
                <select
                  value={portalCfg.speedProfile}
                  onChange={(e) => setPortalCfg((c) => ({ ...c, speedProfile: e.target.value as PortalConfig["speedProfile"] }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-semibold"
                >
                  <option value="turbo">Turbo — أسرع وضع (موصى به)</option>
                  <option value="balanced">Balanced — متوازن</option>
                  <option value="safe">Safe — آمن للشبكة البطيئة</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">مراجعة تلقائية كل (مسودة)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={portalCfg.reviewEvery}
                  onChange={(e) => setPortalCfg((c) => ({ ...c, reviewEvery: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">معدل سحب الطابور (ثانية)</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={portalCfg.pollIntervalSeconds}
                  onChange={(e) => setPortalCfg((c) => ({ ...c, pollIntervalSeconds: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">المراجع التلقائي كل (دقيقة)</label>
                <input
                  type="number"
                  min={5}
                  max={720}
                  value={portalCfg.reconcileIntervalMinutes}
                  onChange={(e) => setPortalCfg((c) => ({ ...c, reconcileIntervalMinutes: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={portalCfg.reuseBrowserRoute}
                  onChange={(e) => setPortalCfg((c) => ({ ...c, reuseBrowserRoute: e.target.checked }))}
                />
                إعادة استخدام صفحة /newDocument بدون Reload كامل (يسرّع جداً بين الفواتير)
              </label>
              <div className="flex gap-2">
                <button type="button" disabled={savingStudio} onClick={() => saveStudio(true)} className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white font-semibold hover:bg-slate-50">
                  استعادة الافتراضي
                </button>
                <button type="button" disabled={savingStudio} onClick={() => saveStudio(false)} className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-bold">
                  <Save className="w-3.5 h-3.5" />
                  {savingStudio ? "جاري الحفظ..." : "حفظ ومزامنة مع اللابتوب"}
                </button>
              </div>
            </div>
          </div>

          {/* Live Step Timing Monitor */}
          {portalRuntime.lastRun && (
            <div className="card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold">
                  آخر تنفيذ: {portalRuntime.lastRun.workflowName || "—"}
                  {portalRuntime.lastRun.internalId ? ` • ${portalRuntime.lastRun.internalId}` : ""}
                </h3>
                <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
                  {((portalRuntime.lastRun.totalDurationMs || 0) / 1000).toFixed(1)} ثانية • {portalRuntime.lastRun.speedProfile || "turbo"}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
                {(portalRuntime.lastRun.steps || []).map((st) => (
                  <div
                    key={st.id}
                    className={`p-2.5 rounded-xl border ${
                      st.status === "done"
                        ? "bg-emerald-50/60 border-emerald-200 text-emerald-900"
                        : st.status === "failed"
                          ? "bg-rose-50 border-rose-200 text-rose-800"
                          : "bg-slate-50 border-slate-200 text-slate-500"
                    }`}
                  >
                    <div className="font-semibold truncate">{st.label}</div>
                    <div className="text-[11px] font-mono mt-0.5">
                      {st.status} • {(st.durationMs / 1000).toFixed(2)}s
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Step Workflow Editor */}
          <div className="card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                {portalWfs.map((wf) => (
                  <button
                    key={wf.id}
                    type="button"
                    onClick={() => setSelectedWfId(wf.id)}
                    className={`px-3 py-1.5 rounded-xl border font-bold ${
                      activeWf?.id === wf.id
                        ? "bg-slate-900 text-white border-slate-900"
                        : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    {wf.name}
                  </button>
                ))}
              </div>
            </div>

            {activeWf && (
              <div className="space-y-2.5">
                <p className="text-slate-500">{activeWf.description}</p>
                {activeWf.steps.map((st, idx) => (
                  <div key={st.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-wrap items-center gap-2">
                    <input
                      type="checkbox"
                      checked={st.enabled}
                      onChange={(e) =>
                        patchActiveWfSteps((steps) =>
                          steps.map((x, i) => (i === idx ? { ...x, enabled: e.target.checked } : x))
                        )
                      }
                    />
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                      {st.tool}
                    </span>
                    <input
                      value={st.label}
                      onChange={(e) =>
                        patchActiveWfSteps((steps) =>
                          steps.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x))
                        )
                      }
                      className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() =>
                        patchActiveWfSteps((steps) => {
                          const next = [...steps];
                          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                          return next;
                        })
                      }
                      className="p-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-30"
                      title="لأعلى"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === activeWf.steps.length - 1}
                      onClick={() =>
                        patchActiveWfSteps((steps) => {
                          const next = [...steps];
                          [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                          return next;
                        })
                      }
                      className="p-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-30"
                      title="لأسفل"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => patchActiveWfSteps((steps) => steps.filter((_, i) => i !== idx))}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                      title="حذف الخطوة"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <select
                    value={addToolKey}
                    onChange={(e) => setAddToolKey(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-slate-200 bg-white"
                  >
                    {portalTools.map((t) => (
                      <option key={t.tool} value={t.tool}>
                        {t.label} ({t.tool})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const meta = portalTools.find((t) => t.tool === addToolKey);
                      if (!meta) return;
                      patchActiveWfSteps((steps) => [
                        ...steps,
                        {
                          id: `st-${Date.now()}`,
                          tool: meta.tool,
                          label: meta.label,
                          params: {},
                          enabled: true,
                        },
                      ]);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-900 text-white font-bold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    إضافة خطوة
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "templates" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 space-y-3">
            {templates.map((t) => (
              <div key={t.id} className="card p-4 flex items-start justify-between gap-3">
                <div className="space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm">{t.name}</span>
                    {t.is_default && <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">افتراضي</span>}
                  </div>
                  <p className="text-slate-500">{t.description}</p>
                  <pre dir="ltr" className="mt-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
                    {JSON.stringify(t.config, null, 2)}
                  </pre>
                </div>
                <button onClick={() => delTemplate(t.id)} className="p-2 rounded-lg text-rose-600 hover:bg-rose-50">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <form onSubmit={saveTemplate} className="card p-5 space-y-3 text-xs h-fit">
            <h2 className="text-sm font-bold flex items-center gap-1.5"><Plus className="w-4 h-4" />إنشاء قالب Workflow مخصص</h2>
            <input required value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder="اسم القالب" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            <textarea value={tplDesc} onChange={(e) => setTplDesc(e.target.value)} placeholder="وصف مختصر" rows={2} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            <div className="grid grid-cols-2 gap-2">
              <select value={tplBuyerType} onChange={(e) => setTplBuyerType(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 bg-white">
                <option value="P">شخص (P)</option>
                <option value="B">أعمال (B)</option>
                <option value="F">أجنبي (F)</option>
              </select>
              <input type="number" value={tplMaxAmount} onChange={(e) => setTplMaxAmount(Number(e.target.value))} placeholder="الحد الأقصى" className="px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="number" value={tplTaxRate} onChange={(e) => setTplTaxRate(Number(e.target.value))} placeholder="الضريبة %" className="px-3 py-2 rounded-xl border border-slate-200" />
              <select value={tplMode} onChange={(e) => setTplMode(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 bg-white">
                <option value="queue_for_agent">Queue for Agent</option>
                <option value="dry_run_only">Dry-Run Only</option>
              </select>
            </div>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={tplRandomAddr} onChange={(e) => setTplRandomAddr(e.target.checked)} />
              عنوان مصري عشوائي
            </label>
            <button type="submit" className="btn-primary w-full py-2.5 rounded-xl font-bold">حفظ القالب</button>
          </form>
        </div>
      )}

      {tab === "agents" && (
        <div className="space-y-4">
          <form onSubmit={createAgent} className="card p-5 flex flex-wrap items-end gap-3 text-xs">
            <div className="flex-1 min-w-[220px]">
              <label className="block font-semibold text-slate-600 mb-1">اسم جهاز التوقيع المحلي (Windows Laptop)</label>
              <input required value={agentName} onChange={(e) => setAgentName(e.target.value)} placeholder="مثال: لابتوب المكتب الرئيسي" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <button type="submit" className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-bold">
              <KeyRound className="w-4 h-4" />
              توليد مفتاح ربط Agent
            </button>
          </form>

          {newApiKey && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs space-y-2">
              <div className="font-bold">⚠️ انسخ مفتاح الـ Agent الآن — لن يظهر مرة أخرى:</div>
              <div className="flex items-center gap-2">
                <code dir="ltr" className="flex-1 p-2.5 rounded-lg bg-white border border-amber-200 font-mono select-all">
                  {newApiKey}
                </code>
                <button
                  onClick={() => navigator.clipboard.writeText(newApiKey)}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-amber-600 text-white font-bold"
                >
                  <Copy className="w-3.5 h-3.5" />
                  نسخ
                </button>
              </div>
              <div className="text-[11px]">افتح برنامج <code>ETA-Signing-Agent</code> على جهاز Windows والصق هذا المفتاح في خانة <b>Agent API Key</b> (يُحفظ مشفّراً بـ Windows DPAPI).</div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {agents.map((a) => {
              const online = isOnline(a.last_heartbeat_at);
              return (
                <div key={a.id} className="card p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-sm">{a.name}</div>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${online ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
                      {online ? "متصل" : "غير متصل"}
                    </span>
                  </div>
                  <div className="text-slate-500 font-mono">Key Prefix: {a.api_key_prefix}***</div>
                  <div className="text-slate-600">
                    Host: {a.hostname || "—"} • Mode: {a.mode} • PKCS#11: {a.pkcs11_status}
                  </div>
                  <div className="text-slate-400">آخر نبضة: {fmtDate(a.last_heartbeat_at)}</div>
                  <div className="pt-2">
                    <button
                      onClick={() => toggleAgent(a.id, !a.is_active)}
                      className={`px-3 py-1 rounded-lg text-[11px] font-bold border ${a.is_active ? "border-rose-200 text-rose-700 bg-rose-50" : "border-emerald-200 text-emerald-700 bg-emerald-50"}`}
                    >
                      {a.is_active ? "تعطيل المفتاح" : "تفعيل المفتاح"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
