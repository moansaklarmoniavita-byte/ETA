import { NextResponse } from "next/server";
import { ensureSchema, query } from "@/lib/db";

export async function GET() {
  try {
    await ensureSchema();
    const res = await query<{ now: string }>(`SELECT NOW()::text AS now`);
    return NextResponse.json({
      ok: true,
      db: "connected",
      time: res.rows[0]?.now,
    });
  } catch (err) {
    console.error("Health check error:", err);
    return NextResponse.json(
      { ok: false, db: "error", message: "Database connection failed" },
      { status: 500 }
    );
  }
}
