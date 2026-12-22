import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, requireUser } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";

const tplSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(400).default(""),
  isDefault: z.boolean().default(false),
  config: z.record(z.string(), z.unknown()),
});

export async function GET() {
  try {
    await requireUser();
    await ensureSchema();
    const res = await query(`SELECT * FROM workflow_templates ORDER BY is_default DESC, created_at ASC`);
    return NextResponse.json({ ok: true, templates: res.rows });
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.json({ error: "Failed to load templates" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireRole(["admin"]);
    const body = tplSchema.parse(await req.json());
    if (body.isDefault) {
      await query(`UPDATE workflow_templates SET is_default = FALSE`);
    }
    const res = await query(
      `INSERT INTO workflow_templates (name, description, config, is_default)
       VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (name) DO UPDATE SET
         description = EXCLUDED.description, config = EXCLUDED.config, is_default = EXCLUDED.is_default, updated_at = NOW()
       RETURNING *`,
      [body.name, body.description, JSON.stringify(body.config), body.isDefault]
    );
    return NextResponse.json({ ok: true, template: res.rows[0] });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر حفظ القالب." }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await requireRole(["admin"]);
    const id = req.nextUrl.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
    await query(`DELETE FROM workflow_templates WHERE id = $1`, [id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر الحذف." }, { status: 400 });
  }
}
