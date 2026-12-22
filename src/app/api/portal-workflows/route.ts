import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { requireRole, requireUser } from "@/lib/auth";
import {
  DEFAULT_PORTAL_WORKFLOWS,
  PORTAL_TOOL_CATALOG,
  getPortalConfig,
  getPortalRuntime,
  getPortalWorkflowsBundle,
  runSupervisorReconcile,
  savePortalConfig,
  savePortalRuntime,
  savePortalWorkflows,
  type PortalWorkflow,
} from "@/lib/portal-workflows";

const stepSchema = z.object({
  id: z.string().min(1).max(60),
  tool: z.string().min(1).max(80),
  label: z.string().min(1).max(160),
  params: z.record(z.string(), z.unknown()).default({}),
  enabled: z.boolean().default(true),
});

const workflowSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(180),
  description: z.string().max(500).default(""),
  trigger: z.string().max(60).default("job_draft"),
  enabled: z.boolean().default(true),
  steps: z.array(stepSchema).min(1).max(40),
});

const putSchema = z.object({
  config: z
    .object({
      speedProfile: z.enum(["turbo", "balanced", "safe"]).optional(),
      reviewEvery: z.coerce.number().int().min(0).max(100).optional(),
      pollIntervalSeconds: z.coerce.number().int().min(1).max(60).optional(),
      reconcileIntervalMinutes: z.coerce.number().int().min(5).max(720).optional(),
      maxJobsPerRun: z.coerce.number().int().min(0).max(500).optional(),
      defaultMode: z.enum(["draft", "sign"]).optional(),
      reuseBrowserRoute: z.boolean().optional(),
    })
    .optional(),
  workflows: z.array(workflowSchema).min(1).max(20).optional(),
  resetDefaults: z.boolean().optional(),
});

const cmdSchema = z.object({
  command: z.enum(["review_now", "reconcile_now"]),
  stuckMinutes: z.coerce.number().int().min(2).max(1440).optional(),
});

export async function GET() {
  try {
    await requireUser();
    const [config, bundle, runtime] = await Promise.all([
      getPortalConfig(),
      getPortalWorkflowsBundle(),
      getPortalRuntime(),
    ]);
    return NextResponse.json({
      ok: true,
      config,
      workflows: bundle.workflows,
      workflowsUpdatedAt: bundle.updatedAt,
      runtime,
      toolCatalog: PORTAL_TOOL_CATALOG,
    });
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("GET /api/portal-workflows error:", err);
    return NextResponse.json({ error: "تعذر تحميل إعدادات الـ Workflow." }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await requireRole(["admin", "operator"]);
    const body = putSchema.parse(await req.json());

    let config = await getPortalConfig();
    if (body.config) {
      config = await savePortalConfig(body.config, user.id);
    }

    let bundle = await getPortalWorkflowsBundle();
    if (body.resetDefaults) {
      bundle = await savePortalWorkflows(DEFAULT_PORTAL_WORKFLOWS, user.id);
    } else if (body.workflows) {
      bundle = await savePortalWorkflows(body.workflows as PortalWorkflow[], user.id);
    }

    await writeAuditLog({
      actorType: "user",
      actorId: user.id,
      actorLabel: user.email,
      action: "portal_workflows.updated",
      entityType: "settings",
      entityId: "portal_workflows",
      details: {
        speedProfile: config.speedProfile,
        reviewEvery: config.reviewEvery,
        workflowCount: bundle.workflows.length,
        resetDefaults: Boolean(body.resetDefaults),
      },
    });

    return NextResponse.json({
      ok: true,
      config,
      workflows: bundle.workflows,
      workflowsUpdatedAt: bundle.updatedAt,
    });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (err instanceof z.ZodError) return NextResponse.json({ error: "بيانات غير صالحة." }, { status: 400 });
    return NextResponse.json({ error: msg || "تعذر الحفظ." }, { status: 400 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRole(["admin", "operator"]);
    const body = cmdSchema.parse(await req.json());

    if (body.command === "reconcile_now") {
      const report = await runSupervisorReconcile(body.stuckMinutes ?? 15);
      await writeAuditLog({
        actorType: "user",
        actorId: user.id,
        actorLabel: user.email,
        action: "portal.reconcile_now",
        entityType: "workflow_jobs",
        details: report,
      });
      return NextResponse.json({ ok: true, report });
    }

    const rt = await getPortalRuntime();
    const cmdId = `cmd_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    rt.commands.push({
      id: cmdId,
      kind: body.command,
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    await savePortalRuntime(rt);
    return NextResponse.json({ ok: true, commandId: cmdId, message: "تم إرسال الأمر للـ Agent — سينفذه خلال ثوانٍ." });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg || "تعذر تنفيذ الأمر." }, { status: 400 });
  }
}
