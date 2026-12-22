import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { z } from "zod";
import { requireRole, requireUser } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";
import { buildGoogleSheetsCsvUrl } from "@/lib/eta-builder";

const MAX_CSV_BYTES = 3 * 1024 * 1024;

const previewSchema = z.object({
  action: z.enum(["preview", "save"]).default("preview"),
  name: z.string().trim().max(120).optional(),
  sheetUrl: z.string().trim().url(),
  sheetGid: z.string().trim().optional(),
  columnMapping: z.record(z.string(), z.string()).optional(),
  autoQueue: z.boolean().optional(),
});

async function fetchSheetCsv(rawUrl: string, overrideGid?: string) {
  const { sheetId, gid, csvUrl } = buildGoogleSheetsCsvUrl(rawUrl, overrideGid);
  const resp = await fetch(csvUrl, {
    method: "GET",
    redirect: "follow",
    headers: { "User-Agent": "ETA-ERP-SheetSync/1.0" },
    signal: AbortSignal.timeout(15000),
  });
  if (!resp.ok) {
    throw new Error(
      `تعذر جلب الشيت (HTTP ${resp.status}). تأكد إن الشيت متاح للمشاركة (Anyone with the link can view) أو منشور للويب.`
    );
  }
  const text = await resp.text();
  if (text.length > MAX_CSV_BYTES) {
    throw new Error("حجم الشيت كبير جداً (أكثر من 3 ميجابايت).");
  }
  if (text.trimStart().startsWith("<!DOCTYPE") || text.trimStart().startsWith("<html")) {
    throw new Error("الشيت غير متاح للعرض العام (أعاد صفحة تسجيل دخول Google). غيّر الصلاحية إلى Anyone with the link.");
  }
  const wb = XLSX.read(text, { type: "string", raw: false });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: "" });
  const headers = rows.length ? Object.keys(rows[0]) : [];
  return { sheetId, gid, csvUrl, headers, rows };
}

export async function GET() {
  try {
    await requireUser();
    await ensureSchema();
    const sources = await query(`SELECT * FROM google_sheet_sources ORDER BY updated_at DESC`);
    const batches = await query(
      `SELECT id, source_type, source_name, file_name, total_invoices, valid_count, error_count, status, created_at
       FROM import_batches ORDER BY created_at DESC LIMIT 30`
    );
    return NextResponse.json({ ok: true, sources: sources.rows, batches: batches.rows });
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.json({ error: "Failed to load sheet sources" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRole(["admin", "operator"]);
    await ensureSchema();
    const body = previewSchema.parse(await req.json());
    const data = await fetchSheetCsv(body.sheetUrl, body.sheetGid);

    if (body.action === "save") {
      const saved = await query(
        `INSERT INTO google_sheet_sources (name, sheet_url, sheet_id, sheet_gid, column_mapping, auto_queue, last_synced_at, last_row_count, last_status, created_by)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7, 'synced', $8)
         RETURNING *`,
        [
          body.name?.trim() || `Google Sheet ${data.sheetId.slice(0, 8)}`,
          body.sheetUrl,
          data.sheetId,
          data.gid,
          JSON.stringify(body.columnMapping || {}),
          Boolean(body.autoQueue),
          data.rows.length,
          user.id,
        ]
      );
      return NextResponse.json({ ok: true, source: saved.rows[0], ...data });
    }

    return NextResponse.json({ ok: true, ...data });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (err instanceof z.ZodError) return NextResponse.json({ error: "رابط Google Sheet غير صالح." }, { status: 400 });
    return NextResponse.json({ error: msg || "تعذر قراءة Google Sheet." }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await requireRole(["admin", "operator"]);
    const id = req.nextUrl.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
    await query(`DELETE FROM google_sheet_sources WHERE id = $1`, [id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر الحذف." }, { status: 400 });
  }
}
