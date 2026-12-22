import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { generateOpaqueToken, requireRole, requireUser } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";

export async function GET() {
  try {
    await requireUser();
    await ensureSchema();
    const res = await query(
      `SELECT id, name, api_key_prefix, hostname, token_cert_owner, pkcs11_status,
              agent_version, mode, last_heartbeat_at, is_active, created_at
       FROM agent_devices ORDER BY created_at DESC`
    );
    return NextResponse.json({ ok: true, agents: res.rows });
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.json({ error: "Failed to load agents" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRole(["admin"]);
    const body = z.object({ name: z.string().trim().min(2).max(120) }).parse(await req.json());
    const token = generateOpaqueToken("eta_ag");

    const res = await query(
      `INSERT INTO agent_devices (name, api_key_hash, api_key_prefix)
       VALUES ($1, $2, $3)
       RETURNING id, name, api_key_prefix, is_active, created_at`,
      [body.name, token.hash, token.displayPrefix]
    );

    await writeAuditLog({
      actorType: "user",
      actorId: user.id,
      actorLabel: user.email,
      action: "agent.created",
      entityType: "agent_device",
      entityId: res.rows[0].id,
      details: { name: body.name, prefix: token.displayPrefix },
    });

    // Return raw API key ONCE only!
    return NextResponse.json({ ok: true, agent: res.rows[0], apiKey: token.raw }, { status: 201 });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر إنشاء جهاز Agent." }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await requireRole(["admin"]);
    const body = z.object({ id: z.string().uuid(), isActive: z.boolean() }).parse(await req.json());
    await query(`UPDATE agent_devices SET is_active = $1 WHERE id = $2`, [body.isActive, body.id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر التحديث." }, { status: 400 });
  }
}
