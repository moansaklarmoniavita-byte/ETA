import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";

export async function GET() {
  try {
    await requireUser();
    await ensureSchema();

    const statsRes = await query(`
      SELECT
        COUNT(*)::int AS total_invoices,
        COUNT(*) FILTER (WHERE status IN ('submitted', 'valid'))::int AS sent_count,
        COUNT(*) FILTER (WHERE status IN ('queued', 'processing'))::int AS queued_count,
        COUNT(*) FILTER (WHERE status IN ('failed', 'invalid'))::int AS error_count,
        COUNT(*) FILTER (WHERE status = 'dry_run')::int AS dry_run_count,
        COALESCE(SUM(grand_total) FILTER (WHERE status <> 'cancelled'), 0)::float AS total_sales,
        COALESCE(SUM(tax_total) FILTER (WHERE status <> 'cancelled'), 0)::float AS total_tax
      FROM invoices
    `);

    const agentsRes = await query(`
      SELECT id, name, hostname, mode, pkcs11_status, agent_version, last_heartbeat_at, is_active
      FROM agent_devices ORDER BY last_heartbeat_at DESC NULLS LAST LIMIT 5
    `);

    const recentInvoices = await query(`
      SELECT id, internal_id, buyer_name, buyer_type, grand_total, status, eta_uuid, created_at
      FROM invoices ORDER BY created_at DESC LIMIT 8
    `);

    const recentLogs = await query(`
      SELECT id, actor_type, actor_label, action, details, created_at
      FROM audit_logs ORDER BY created_at DESC LIMIT 8
    `);

    return NextResponse.json({
      ok: true,
      stats: statsRes.rows[0],
      agents: agentsRes.rows,
      recentInvoices: recentInvoices.rows,
      recentLogs: recentLogs.rows,
    });
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.json({ error: "Failed to load dashboard" }, { status: 500 });
  }
}
