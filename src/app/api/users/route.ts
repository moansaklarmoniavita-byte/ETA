import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hashPassword, requireRole } from "@/lib/auth";
import { query } from "@/lib/db";

const createUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  role: z.enum(["admin", "operator", "viewer"]).default("operator"),
});

export async function GET() {
  try {
    await requireRole(["admin"]);
    const res = await query(
      `SELECT id, email, name, role, preferred_lang, is_active, created_at FROM users ORDER BY created_at ASC`
    );
    return NextResponse.json({ ok: true, users: res.rows });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "Failed to load users" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireRole(["admin"]);
    const body = createUserSchema.parse(await req.json());
    const res = await query(
      `INSERT INTO users (email, name, password_hash, role, preferred_lang)
       VALUES ($1, $2, $3, $4, 'ar')
       RETURNING id, email, name, role, is_active, created_at`,
      [body.email.toLowerCase(), body.name, hashPassword(body.password), body.role]
    );
    return NextResponse.json({ ok: true, user: res.rows[0] }, { status: 201 });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر إنشاء المستخدم (ربما البريد مسجل مسبقاً)." }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const current = await requireRole(["admin"]);
    const body = z
      .object({ id: z.string().uuid(), isActive: z.boolean().optional(), role: z.enum(["admin", "operator", "viewer"]).optional() })
      .parse(await req.json());
    if (body.id === current.id && body.isActive === false) {
      return NextResponse.json({ error: "لا يمكنك تعطيل حسابك الحالي." }, { status: 400 });
    }
    await query(
      `UPDATE users SET is_active = COALESCE($1, is_active), role = COALESCE($2, role), updated_at = NOW() WHERE id = $3`,
      [body.isActive ?? null, body.role ?? null, body.id]
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر التحديث." }, { status: 400 });
  }
}
