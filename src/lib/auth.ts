import crypto from "crypto";
import { cookies } from "next/headers";
import { NextRequest } from "next/server";
import { ensureSchema, query } from "./db";
import type { SessionUser, UserRole } from "./types";

export const SESSION_COOKIE_NAME = "eta_erp_session";
const SESSION_DAYS = 14;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hex] = stored.split(":");
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, "hex");
  const actual = crypto.scryptSync(password, salt, expected.length);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function generateOpaqueToken(prefix = ""): { raw: string; hash: string; displayPrefix: string } {
  const rawBody = crypto.randomBytes(24).toString("base64url");
  const raw = prefix ? `${prefix}_${rawBody}` : rawBody;
  return {
    raw,
    hash: sha256(raw),
    displayPrefix: raw.slice(0, 12),
  };
}

export async function maybeBootstrapAdminFromEnv(): Promise<void> {
  await ensureSchema();
  const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const envPassword = process.env.ADMIN_PASSWORD;
  if (!envEmail || !envPassword || envPassword.length < 8) return;

  const countRes = await query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM users`);
  if (Number(countRes.rows[0]?.cnt || 0) > 0) return;

  await query(
    `INSERT INTO users (email, name, password_hash, role, preferred_lang)
     VALUES ($1, $2, $3, 'admin', 'ar')
     ON CONFLICT (email) DO NOTHING`,
    [envEmail, process.env.ADMIN_NAME?.trim() || "System Admin", hashPassword(envPassword)]
  );
}

export async function hasAnyUsers(): Promise<boolean> {
  await maybeBootstrapAdminFromEnv();
  const res = await query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM users`);
  return Number(res.rows[0]?.cnt || 0) > 0;
}

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const raw = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await query(
    `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
    [sha256(raw), userId, expiresAt]
  );
  return { token: raw, expiresAt };
}

export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    expires: expiresAt,
    path: "/",
  });
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE_NAME)?.value;
  if (raw) {
    await query(`DELETE FROM sessions WHERE token_hash = $1`, [sha256(raw)]);
  }
  jar.delete(SESSION_COOKIE_NAME);
}

export async function getSessionUser(): Promise<SessionUser | null> {
  try {
    await maybeBootstrapAdminFromEnv();
    const jar = await cookies();
    const raw = jar.get(SESSION_COOKIE_NAME)?.value;
    if (!raw) return null;

    const res = await query<{
      id: string;
      email: string;
      name: string;
      role: UserRole;
      preferred_lang: "ar" | "en";
    }>(
      `SELECT u.id, u.email, u.name, u.role, u.preferred_lang
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > NOW() AND u.is_active = TRUE`,
      [sha256(raw)]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      preferredLang: row.preferred_lang,
    };
  } catch (err) {
    console.error("getSessionUser error:", err);
    return null;
  }
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) {
    throw new Error("UNAUTHORIZED");
  }
  return user;
}

export async function requireRole(allowed: UserRole[]): Promise<SessionUser> {
  const user = await requireUser();
  if (!allowed.includes(user.role)) {
    throw new Error("FORBIDDEN");
  }
  return user;
}

export async function verifyAgentRequest(req: NextRequest): Promise<{ id: string; name: string } | null> {
  await ensureSchema();
  const authHeader = req.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return null;
  const rawKey = authHeader.slice(7).trim();
  if (!rawKey) return null;

  const keyHash = sha256(rawKey);
  const res = await query<{ id: string; name: string; api_key_hash: string }>(
    `SELECT id, name, api_key_hash FROM agent_devices WHERE api_key_hash = $1 AND is_active = TRUE`,
    [keyHash]
  );
  const row = res.rows[0];
  if (!row) return null;
  const a = Buffer.from(row.api_key_hash, "hex");
  const b = Buffer.from(keyHash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return { id: row.id, name: row.name };
}
