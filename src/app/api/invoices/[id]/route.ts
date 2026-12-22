import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { requireRole, requireUser } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";
import { getSettings } from "@/lib/settings";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireUser();
    await ensureSchema();
    const { id } = await ctx.params;
    const invRes = await query(`SELECT * FROM invoices WHERE id = $1`, [id]);
    if (!invRes.rows[0]) return NextResponse.json({ error: "الفاتورة غير موجودة." }, { status: 404 });

    const linesRes = await query(`SELECT * FROM invoice_lines WHERE invoice_id = $1 ORDER BY line_no ASC`, [id]);
    const jobsRes = await query(
      `SELECT id, job_type, status, attempts, max_attempts, error_message, claimed_at, completed_at, created_at
       FROM workflow_jobs WHERE invoice_id = $1 ORDER BY created_at DESC`,
      [id]
    );
    return NextResponse.json({
      ok: true,
      invoice: invRes.rows[0],
      lines: linesRes.rows,
      jobs: jobsRes.rows,
    });
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.json({ error: "تعذر تحميل الفاتورة." }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(["admin", "operator"]);
    await ensureSchema();
    const { id } = await ctx.params;
    const body = z
      .object({ action: z.enum(["queue", "dry_run", "cancel"]) })
      .parse(await req.json());

    const invRes = await query<{ id: string; internal_id: string; status: string; eta_payload: Record<string, unknown> }>(
      `SELECT id, internal_id, status, eta_payload FROM invoices WHERE id = $1`,
      [id]
    );
    const inv = invRes.rows[0];
    if (!inv) return NextResponse.json({ error: "الفاتورة غير موجودة." }, { status: 404 });

    if (body.action === "cancel") {
      await query(`UPDATE invoices SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [id]);
      await query(
        `UPDATE workflow_jobs SET status = 'cancelled', updated_at = NOW() WHERE invoice_id = $1 AND status = 'pending'`,
        [id]
      );
      await writeAuditLog({
        actorType: "user",
        actorId: user.id,
        actorLabel: user.email,
        action: "invoice.cancelled",
        entityType: "invoice",
        entityId: id,
      });
      return NextResponse.json({ ok: true });
    }

    const settings = await getSettings();
    const jobType =
      body.action === "dry_run" || settings.workflow.submissionMode === "dry_run_only"
        ? "dry_run"
        : "sign_and_submit";

    await query(`UPDATE invoices SET status = 'queued', updated_at = NOW() WHERE id = $1`, [id]);
    const jobRes = await query<{ id: string }>(
      `INSERT INTO workflow_jobs (invoice_id, job_type, status, max_attempts, eta_payload)
       VALUES ($1, $2, 'pending', $3, $4::jsonb)
       RETURNING id`,
      [id, jobType, settings.workflow.maxRetries || 3, JSON.stringify(inv.eta_payload)]
    );

    await writeAuditLog({
      actorType: "user",
      actorId: user.id,
      actorLabel: user.email,
      action: `invoice.${jobType}_queued`,
      entityType: "invoice",
      entityId: id,
      details: { jobId: jobRes.rows[0].id },
    });

    return NextResponse.json({ ok: true, jobId: jobRes.rows[0].id, jobType });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر تنفيذ الإجراء." }, { status: 400 });
  }
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(["admin"]);
    const { id } = await ctx.params;
    const inv = await query<{ status: string }>(`SELECT status FROM invoices WHERE id = $1`, [id]);
    if (!inv.rows[0]) return NextResponse.json({ error: "غير موجودة." }, { status: 404 });
    if (inv.rows[0].status === "submitted" || inv.rows[0].status === "valid") {
      return NextResponse.json({ error: "لا يمكن حذف فاتورة مرسلة رسمياً للضرائب." }, { status: 400 });
    }
    await query(`DELETE FROM invoices WHERE id = $1`, [id]);
    await writeAuditLog({
      actorType: "user",
      actorId: user.id,
      actorLabel: user.email,
      action: "invoice.deleted",
      entityType: "invoice",
      entityId: id,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر الحذف." }, { status: 400 });
  }
}
