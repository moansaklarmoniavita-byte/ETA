import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, requireUser } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";

export async function GET() {
  try {
    await requireUser();
    await ensureSchema();
    const res = await query(
      `SELECT j.id, j.invoice_id, j.agent_id, j.job_type, j.status, j.attempts, j.max_attempts,
              j.error_message, j.result_payload, j.claimed_at, j.completed_at, j.created_at,
              i.internal_id, i.buyer_name, i.grand_total, i.eta_uuid,
              a.name AS agent_name
       FROM workflow_jobs j
       JOIN invoices i ON i.id = j.invoice_id
       LEFT JOIN agent_devices a ON a.id = j.agent_id
       ORDER BY j.created_at DESC LIMIT 1000`
    );
    return NextResponse.json({ ok: true, jobs: res.rows });
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.json({ error: "Failed to load jobs" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireRole(["admin", "operator"]);
    const body = z
      .object({ id: z.string().uuid(), action: z.enum(["retry", "cancel"]) })
      .parse(await req.json());

    if (body.action === "retry") {
      await query(
        `UPDATE workflow_jobs SET status = 'pending', error_message = NULL, updated_at = NOW() WHERE id = $1`,
        [body.id]
      );
      await query(
        `UPDATE invoices SET status = 'queued', updated_at = NOW()
         WHERE id = (SELECT invoice_id FROM workflow_jobs WHERE id = $1)`,
        [body.id]
      );
    } else {
      await query(`UPDATE workflow_jobs SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [body.id]);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر تنفيذ العملية." }, { status: 400 });
  }
}
