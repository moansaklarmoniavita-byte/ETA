import { ensureSchema, query } from "./db";

export type PortalSpeedProfile = "turbo" | "balanced" | "safe";

export interface PortalWorkflowParam {
  key: string;
  label: string;
  type: "text" | "number" | "boolean" | "select";
  default: string | number | boolean;
  options?: Array<{ value: string; label: string }>;
}

export interface PortalToolMeta {
  tool: string;
  category: string;
  label: string;
  description: string;
  params: PortalWorkflowParam[];
}

export interface PortalWorkflowStep {
  id: string;
  tool: string;
  label: string;
  params: Record<string, unknown>;
  enabled: boolean;
}

export interface PortalWorkflow {
  id: string;
  name: string;
  description: string;
  trigger: string;
  enabled: boolean;
  steps: PortalWorkflowStep[];
}

export interface PortalConfig {
  speedProfile: PortalSpeedProfile;
  reviewEvery: number;
  pollIntervalSeconds: number;
  reconcileIntervalMinutes: number;
  maxJobsPerRun: number;
  defaultMode: "draft" | "sign";
  reuseBrowserRoute: boolean;
}

export interface PortalCommand {
  id: string;
  kind: "review_now" | "reconcile_now";
  status: "pending" | "done" | "failed";
  message?: string;
  createdAt: string;
  finishedAt?: string;
}

export interface PortalRuntime {
  lastRun: Record<string, unknown> | null;
  lastSyncAt: string | null;
  commands: PortalCommand[];
}

export const PORTAL_TOOL_CATALOG: PortalToolMeta[] = [
  {
    tool: "open_new_invoice_v1",
    category: "الوثيقة والخطوة 1",
    label: "فتح فاتورة جديدة (v1.0 بسيطة)",
    description: "يفتح /newDocument (يعيد استخدام نفس الصفحة SPA للسرعة)، يختار v1.0 فاتورة بسيطة، ويضغط ابدأ.",
    params: [{ key: "reuseSpa", label: "إعادة استخدام SPA بدون Reload", type: "boolean", default: true }],
  },
  {
    tool: "apply_issue_datetime",
    category: "الوثيقة والخطوة 1",
    label: "ضبط تاريخ ووقت الإصدار (من الإكسيل)",
    description: "يطبق تاريخ ووقت الإصدار بتوقيت القاهرة على «تاريخ الإصدار *» فقط (لا يلمس تاريخ تسليم الخدمة).",
    params: [{ key: "strict", label: "إيقاف الفاتورة عند تعذر الضبط", type: "boolean", default: true }],
  },
  {
    tool: "continue_wizard",
    category: "الوثيقة والخطوة 1",
    label: "الضغط على زر «استمر»",
    description: "ينتقل للخطوة التالية ويتحقق من عدم وجود أخطاء في النموذج.",
    params: [],
  },
  {
    tool: "fill_buyer_and_address",
    category: "المشتري والبنود",
    label: "تعبئة بيانات المشتري والعنوان",
    description: "يختار النوع (شخص/أعمال/أجنبي)، الاسم، الرقم القومي، ويملأ العنوان بسرعة.",
    params: [],
  },
  {
    tool: "fill_line_items",
    category: "المشتري والبنود",
    label: "إضافة البنود والأصناف (Turbo)",
    description: "يبحث عن كود EGS/GS1 ويختار الوحدة (مع كاش تمرير فوري لـ EA) والكمية والسعر والضرائب.",
    params: [],
  },
  {
    tool: "save_draft_fast",
    category: "الحفظ والتوقيع",
    label: "حفظ كمسودة جاهزة",
    description: "يحفظ الفاتورة كمسودة ويلتقط draftId والرقم الداخلي للبوابة للمراجعة التلقائية.",
    params: [],
  },
  {
    tool: "sign_and_submit_manual",
    category: "الحفظ والتوقيع",
    label: "توقيع وإرسال مباشر (PIN يدوي)",
    description: "يضغط تسجيل وإرسال وينتظر إكمال التوقيع الإلكتروني بالـ PIN يدوياً.",
    params: [],
  },
  {
    tool: "close_to_new_document",
    category: "الحفظ والتوقيع",
    label: "العودة السريعة لصفحة وثيقة جديدة",
    description: "يضغط «إغلاق» لإعادة استخدام جلسة المتصفح دون إعادة تحميل الصفحة بالكامل.",
    params: [],
  },
  {
    tool: "report_job_ack",
    category: "السيرفر والمراجعة",
    label: "إرسال تأكيد الإنجاز للـ ERP (ACK)",
    description: "يحدّث حالة الفاتورة والمهمة في Neon DB مع draftId ووقت التنفيذ.",
    params: [],
  },
  {
    tool: "review_and_fix_batch",
    category: "السيرفر والمراجعة",
    label: "مراجعة وتصحيح دفعة المسودات",
    description: "يفتح تبويب مسودة، يقارن كل مسودة بالإكسيل (التاريخ/العنوان/البنود)، ويصحح أي فرق ويعيد التحقق.",
    params: [{ key: "batchSize", label: "حجم الدفعة", type: "number", default: 10 }],
  },
  {
    tool: "run_reconcile",
    category: "السيرفر والمراجعة",
    label: "تشغيل المراجع التلقائي (Supervisor)",
    description: "يفحص المهام العالقة في processing ويعيد جدولتها تلقائياً.",
    params: [{ key: "stuckMinutes", label: "اعتبار المهمة عالقة بعد (دقيقة)", type: "number", default: 15 }],
  },
];

export const DEFAULT_PORTAL_CONFIG: PortalConfig = {
  speedProfile: "turbo",
  reviewEvery: 10,
  pollIntervalSeconds: 2,
  reconcileIntervalMinutes: 60,
  maxJobsPerRun: 10,
  defaultMode: "draft",
  reuseBrowserRoute: true,
};

export const DEFAULT_PORTAL_WORKFLOWS: PortalWorkflow[] = [
  {
    id: "portal_create_draft",
    name: "فاتورة بسيطة — حفظ كمسودة سريعة (Turbo)",
    description: "يبني الفاتورة بسرعة عالية ويضبط تاريخ/وقت الإصدار من الإكسيل ويحفظها كمسودة جاهزة.",
    trigger: "job_draft",
    enabled: true,
    steps: [
      { id: "pd-1", tool: "open_new_invoice_v1", label: "فتح فاتورة جديدة v1.0 بسيطة", params: { reuseSpa: true }, enabled: true },
      { id: "pd-2", tool: "apply_issue_datetime", label: "ضبط تاريخ ووقت الإصدار (بدون لمس التسليم)", params: { strict: true }, enabled: true },
      { id: "pd-3", tool: "continue_wizard", label: "الانتقال لبيانات المشتري", params: {}, enabled: true },
      { id: "pd-4", tool: "fill_buyer_and_address", label: "تعبئة المشتري والعنوان", params: {}, enabled: true },
      { id: "pd-5", tool: "fill_line_items", label: "إضافة الأصناف والوحدات والضرائب", params: {}, enabled: true },
      { id: "pd-6", tool: "save_draft_fast", label: "حفظ الفاتورة كمسودة جاهزة", params: {}, enabled: true },
      { id: "pd-7", tool: "report_job_ack", label: "إرسال تأكيد الإنجاز (ACK)", params: {}, enabled: true },
      { id: "pd-8", tool: "close_to_new_document", label: "العودة السريعة لصفحة وثيقة جديدة", params: {}, enabled: true },
    ],
  },
  {
    id: "portal_create_and_sign",
    name: "فاتورة بسيطة — توقيع وإرسال مباشر",
    description: "يبني الفاتورة بسرعة ثم يفتح نافذة التوقيع لإدخال الـ PIN يدوياً.",
    trigger: "job_sign",
    enabled: true,
    steps: [
      { id: "ps-1", tool: "open_new_invoice_v1", label: "فتح فاتورة جديدة v1.0 بسيطة", params: { reuseSpa: true }, enabled: true },
      { id: "ps-2", tool: "apply_issue_datetime", label: "ضبط تاريخ ووقت الإصدار (بدون لمس التسليم)", params: { strict: true }, enabled: true },
      { id: "ps-3", tool: "continue_wizard", label: "الانتقال لبيانات المشتري", params: {}, enabled: true },
      { id: "ps-4", tool: "fill_buyer_and_address", label: "تعبئة المشتري والعنوان", params: {}, enabled: true },
      { id: "ps-5", tool: "fill_line_items", label: "إضافة الأصناف والوحدات والضرائب", params: {}, enabled: true },
      { id: "ps-6", tool: "sign_and_submit_manual", label: "تسجيل وإرسال (توقيع يدوي)", params: {}, enabled: true },
      { id: "ps-7", tool: "report_job_ack", label: "إرسال تأكيد الإنجاز (ACK)", params: {}, enabled: true },
    ],
  },
  {
    id: "portal_review_drafts",
    name: "مراجعة وتصحيح دفعة المسودات (كل 10 فواتير)",
    description: "يفتح تبويب مسودة ويطابق كل مسودة مع ملف الإكسيل ويصلح أي فرق تلقائياً.",
    trigger: "batch_review",
    enabled: true,
    steps: [
      { id: "pr-1", tool: "review_and_fix_batch", label: "مراجعة ومطابقة وتصحيح دفعة المسودات", params: { batchSize: 10 }, enabled: true },
    ],
  },
  {
    id: "portal_hourly_reconcile",
    name: "المراجع التلقائي كل ساعة (Supervisor)",
    description: "يكتشف المهام العالقة في processing ويعيد جدولتها تلقائياً.",
    trigger: "schedule_hourly",
    enabled: true,
    steps: [
      { id: "hr-1", tool: "run_reconcile", label: "استعادة المهام العالقة في الطابور", params: { stuckMinutes: 15 }, enabled: true },
    ],
  },
];

export const DEFAULT_PORTAL_RUNTIME: PortalRuntime = {
  lastRun: null,
  lastSyncAt: null,
  commands: [],
};

async function readJsonKey<T>(key: string, fallback: T): Promise<T> {
  await ensureSchema();
  const res = await query<{ value: T }>(`SELECT value FROM erp_settings WHERE key = $1`, [key]);
  return res.rows[0]?.value ?? fallback;
}

async function writeJsonKey(key: string, value: unknown, userId?: string | null): Promise<void> {
  await ensureSchema();
  await query(
    `INSERT INTO erp_settings (key, value, updated_at, updated_by)
     VALUES ($1, $2::jsonb, NOW(), $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = COALESCE(EXCLUDED.updated_by, erp_settings.updated_by)`,
    [key, JSON.stringify(value), userId ?? null]
  );
}

export async function getPortalConfig(): Promise<PortalConfig> {
  const raw = await readJsonKey<Partial<PortalConfig>>("portal_config", {});
  return { ...DEFAULT_PORTAL_CONFIG, ...raw };
}

export async function savePortalConfig(patch: Partial<PortalConfig>, userId: string): Promise<PortalConfig> {
  const cur = await getPortalConfig();
  const next: PortalConfig = {
    speedProfile: patch.speedProfile === "balanced" || patch.speedProfile === "safe" || patch.speedProfile === "turbo" ? patch.speedProfile : cur.speedProfile,
    reviewEvery: Math.max(0, Math.min(100, Number(patch.reviewEvery ?? cur.reviewEvery) || 0)),
    pollIntervalSeconds: Math.max(1, Math.min(60, Number(patch.pollIntervalSeconds ?? cur.pollIntervalSeconds) || 2)),
    reconcileIntervalMinutes: Math.max(5, Math.min(720, Number(patch.reconcileIntervalMinutes ?? cur.reconcileIntervalMinutes) || 60)),
    maxJobsPerRun: Math.max(0, Math.min(500, Number(patch.maxJobsPerRun ?? cur.maxJobsPerRun) || 0)),
    defaultMode: patch.defaultMode === "sign" ? "sign" : patch.defaultMode === "draft" ? "draft" : cur.defaultMode,
    reuseBrowserRoute: typeof patch.reuseBrowserRoute === "boolean" ? patch.reuseBrowserRoute : cur.reuseBrowserRoute,
  };
  await writeJsonKey("portal_config", next, userId);
  return next;
}

export async function getPortalWorkflowsBundle(): Promise<{ updatedAt: string; workflows: PortalWorkflow[] }> {
  const raw = await readJsonKey<{ updatedAt?: string; workflows?: PortalWorkflow[] }>("portal_workflows", {});
  const wfs = Array.isArray(raw.workflows) && raw.workflows.length > 0 ? raw.workflows : DEFAULT_PORTAL_WORKFLOWS;
  return {
    updatedAt: raw.updatedAt || "2026-12-22T00:00:00Z",
    workflows: wfs,
  };
}

export async function savePortalWorkflows(workflows: PortalWorkflow[], userId: string): Promise<{ updatedAt: string; workflows: PortalWorkflow[] }> {
  const bundle = {
    updatedAt: new Date().toISOString(),
    workflows,
  };
  await writeJsonKey("portal_workflows", bundle, userId);
  return bundle;
}

export async function getPortalRuntime(): Promise<PortalRuntime> {
  const raw = await readJsonKey<Partial<PortalRuntime>>("portal_runtime", {});
  return {
    lastRun: raw.lastRun ?? null,
    lastSyncAt: raw.lastSyncAt ?? null,
    commands: Array.isArray(raw.commands) ? raw.commands : [],
  };
}

export async function savePortalRuntime(rt: PortalRuntime): Promise<void> {
  const trimmed: PortalRuntime = {
    ...rt,
    commands: (rt.commands || []).slice(-30),
  };
  await writeJsonKey("portal_runtime", trimmed, null);
}

export async function runSupervisorReconcile(stuckMinutes = 15): Promise<{
  recovered: number;
  pendingCount: number;
  failedCount: number;
  summary: string;
}> {
  await ensureSchema();
  const mins = Math.max(2, Math.min(1440, Number(stuckMinutes) || 15));
  const recRes = await query<{ id: string; invoice_id: string }>(
    `UPDATE workflow_jobs
     SET status = 'pending',
         agent_id = NULL,
         error_message = COALESCE(error_message, '') || CASE WHEN COALESCE(error_message,'') = '' THEN '' ELSE ' | ' END || 'Recovered by Supervisor',
         updated_at = NOW()
     WHERE status IN ('claimed', 'signing', 'submitting')
       AND updated_at < NOW() - ($1::text || ' minutes')::interval
       AND attempts < GREATEST(max_attempts, 3)
     RETURNING id, invoice_id`,
    [String(mins)]
  );
  if (recRes.rows.length > 0) {
    const invIds = recRes.rows.map((r) => r.invoice_id);
    await query(
      `UPDATE invoices SET status = 'queued', updated_at = NOW() WHERE id = ANY($1::uuid[]) AND status = 'processing'`,
      [invIds]
    );
  }
  const counts = await query<{ pending_cnt: number; failed_cnt: number }>(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_cnt,
       COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_cnt
     FROM workflow_jobs`
  );
  const pendingCount = counts.rows[0]?.pending_cnt ?? 0;
  const failedCount = counts.rows[0]?.failed_cnt ?? 0;
  const recovered = recRes.rows.length;
  const summary = `تم استعادة ${recovered} مهمة عالقة • منتظرة: ${pendingCount} • فاشلة: ${failedCount}`;
  return { recovered, pendingCount, failedCount, summary };
}
