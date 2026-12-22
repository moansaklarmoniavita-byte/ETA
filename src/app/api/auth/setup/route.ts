import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { createSession, hasAnyUsers, hashPassword, setSessionCookie } from "@/lib/auth";
import { query } from "@/lib/db";

const setupSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  password: z.string().min(8).max(128),
});

export async function POST(req: NextRequest) {
  try {
    const alreadyHasUsers = await hasAnyUsers();
    if (alreadyHasUsers) {
      return NextResponse.json(
        { error: "تم إعداد حساب المدير مسبقاً. استخدم صفحة تسجيل الدخول." },
        { status: 403 }
      );
    }

    const body = setupSchema.parse(await req.json());
    const email = body.email.toLowerCase();
    const res = await query<{ id: string; email: string; name: string; role: string }>(
      `INSERT INTO users (email, name, password_hash, role, preferred_lang)
       VALUES ($1, $2, $3, 'admin', 'ar')
       RETURNING id, email, name, role`,
      [email, body.name, hashPassword(body.password)]
    );
    const user = res.rows[0];
    const sess = await createSession(user.id);
    await setSessionCookie(sess.token, sess.expiresAt);

    await writeAuditLog({
      actorType: "user",
      actorId: user.id,
      actorLabel: user.email,
      action: "auth.initial_admin_setup",
      entityType: "user",
      entityId: user.id,
    });

    return NextResponse.json({ ok: true, user });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "تحقق من البيانات المدخلة (كلمة المرور 8 أحرف على الأقل)." }, { status: 400 });
    }
    console.error("Setup error:", err);
    return NextResponse.json({ error: "تعذر إنشاء حساب المدير." }, { status: 500 });
  }
}
