import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { verifyAgentRequest } from "@/lib/auth";
import { runSupervisorReconcile } from "@/lib/portal-workflows";

const recSchema = z.object({
  stuckMinutes: z.coerce.number().int().min(2).max(1440).optional(),
});

export async function POST(req: NextRequest) {
  const agent = await verifyAgentRequest(req);
  if (!agent) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = recSchema.parse(await req.json().catch(() => ({})));
    const report = await runSupervisorReconcile(body.stuckMinutes ?? 15);
    await writeAuditLog({
      actorType: "agent",
      actorId: agent.id,
      actorLabel: agent.name,
      action: "agent.supervisor_reconcile",
      entityType: "workflow_jobs",
      details: report,
    });
    return NextResponse.json({ ok: true, ...report });
  } catch {
    return NextResponse.json({ error: "Reconcile failed" }, { status: 400 });
  }
}
