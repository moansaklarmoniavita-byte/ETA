import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";

export async function GET() {
  try {
    await requireUser();
    await ensureSchema();
    const res = await query(
      `SELECT id, actor_type, actor_label, action, entity_type, entity_id, details, created_at
       FROM audit_logs ORDER BY created_at DESC LIMIT 1000`
    );
    return NextResponse.json({ ok: true, logs: res.rows });
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.json({ error: "Failed to load audit logs" }, { status: 500 });
  }
}
