import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { createSession, maybeBootstrapAdminFromEnv, setSessionCookie, verifyPassword } from "@/lib/auth";
import { query } from "@/lib/db";

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export async function POST(req: NextRequest) {
  try {
    await maybeBootstrapAdminFromEnv();
    const body = loginSchema.parse(await req.json());
    const email = body.email.toLowerCase();

    const res = await query<{
      id: string;
      email: string;
      name: string;
      role: string;
      preferred_lang: "ar" | "en";
      password_hash: string;
      is_active: boolean;
    }>(
      `SELECT id, email, name, role, preferred_lang, password_hash, is_active
       FROM users WHERE email = $1`,
      [email]
    );
    const user = res.rows[0];
    if (!user || !user.is_active || !verifyPassword(body.password, user.password_hash)) {
      return NextResponse.json({ error: "البريد الإلكتروني أو كلمة المرور غير صحيحة." }, { status: 401 });
    }

    const sess = await createSession(user.id);
    await setSessionCookie(sess.token, sess.expiresAt);

    await writeAuditLog({
      actorType: "user",
      actorId: user.id,
      actorLabel: user.email,
      action: "auth.login",
      entityType: "user",
      entityId: user.id,
    });

    return NextResponse.json({
      ok: true,
      user: { id: user.id, email: user.email, name: user.name, role: user.role, preferredLang: user.preferred_lang },
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "بيانات الدخول غير صالحة." }, { status: 400 });
    }
    console.error("Login error:", err);
    return NextResponse.json({ error: "خطأ في تسجيل الدخول." }, { status: 500 });
  }
}
