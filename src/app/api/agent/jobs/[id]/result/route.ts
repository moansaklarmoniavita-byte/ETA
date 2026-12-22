import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { verifyAgentRequest } from "@/lib/auth";
import { query } from "@/lib/db";

const resultSchema = z.object({
  status: z.enum(["completed", "failed"]),
  invoiceStatus: z.enum(["submitted", "valid", "invalid", "dry_run", "failed"]),
  etaUuid: z.string().max(120).optional().nullable(),
  etaSubmissionId: z.string().max(120).optional().nullable(),
  etaLongId: z.string().max(200).optional().nullable(),
  etaStatus: z.string().max(60).optional().nullable(),
  errorMessage: z.string().max(2000).optional().nullable(),
  resultPayload: z.record(z.string(), z.unknown()).optional(),
});

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const agent = await verifyAgentRequest(req);
  if (!agent) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const { id } = await ctx.params;
    const body = resultSchema.parse(await req.json());

    const jobRes = await query<{ invoice_id: string }>(
      `UPDATE workflow_jobs
       SET status = $1,
           result_payload = $2::jsonb,
           error_message = $3,
           completed_at = NOW(),
           updated_at = NOW()
       WHERE id = $4 AND (agent_id = $5 OR agent_id IS NULL)
       RETURNING invoice_id`,
      [
        body.status,
        JSON.stringify(body.resultPayload || {}),
        body.errorMessage || null,
        id,
        agent.id,
      ]
    );
    const row = jobRes.rows[0];
    if (!row) return NextResponse.json({ error: "Job not found" }, { status: 404 });

    await query(
      `UPDATE invoices
       SET status = $1,
           eta_uuid = COALESCE($2, eta_uuid),
           eta_submission_id = COALESCE($3, eta_submission_id),
           eta_long_id = COALESCE($4, eta_long_id),
           eta_status = COALESCE($5, eta_status),
           eta_errors = CASE WHEN $6::text IS NOT NULL THEN jsonb_build_array($6::text) ELSE NULL END,
           updated_at = NOW()
       WHERE id = $7`,
      [
        body.invoiceStatus,
        body.etaUuid || null,
        body.etaSubmissionId || null,
        body.etaLongId || null,
        body.etaStatus || null,
        body.errorMessage || null,
        row.invoice_id,
      ]
    );

    await writeAuditLog({
      actorType: "agent",
      actorId: agent.id,
      actorLabel: agent.name,
      action: `job.${body.status}`,
      entityType: "invoice",
      entityId: row.invoice_id,
      details: { jobId: id, invoiceStatus: body.invoiceStatus, etaUuid: body.etaUuid, error: body.errorMessage },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof z.ZodError) return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    console.error("Agent result error:", err);
    return NextResponse.json({ error: "Failed to save result" }, { status: 500 });
  }
}
