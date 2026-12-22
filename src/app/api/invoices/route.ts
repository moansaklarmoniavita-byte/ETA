import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, requireUser } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";
import { createInvoiceRecord } from "@/lib/invoices";

const lineSchema = z.object({
  catalogItemId: z.string().uuid().nullable().optional(),
  codeType: z.enum(["EGS", "GS1"]).optional(),
  itemCode: z.string().optional(),
  itemSuffix: z.string().trim().min(1),
  description: z.string().trim().optional().default(""),
  unitType: z.string().trim().optional(),
  quantity: z.coerce.number().positive(),
  unitPrice: z.coerce.number().positive(),
  discountRate: z.coerce.number().min(0).max(100).optional(),
  discountAmount: z.coerce.number().min(0).optional(),
  taxType: z.string().trim().optional(),
  taxSubtype: z.string().trim().optional(),
  taxRate: z.coerce.number().min(0).max(100).optional(),
});

const createInvoiceSchema = z.object({
  internalId: z.string().trim().max(80).nullable().optional(),
  issueDate: z.string().nullable().optional(),
  issueTime: z.string().trim().max(30).nullable().optional(),
  issueMode: z.enum(["auto", "manual"]).optional(),
  buyerType: z.enum(["P", "B", "F"]).optional(),
  buyerName: z.string().trim().max(200).optional(),
  buyerNationalId: z.string().trim().max(30).nullable().optional(),
  buyerTaxRegNo: z.string().trim().max(30).nullable().optional(),
  buyerCountry: z.string().trim().max(4).nullable().optional(),
  buyerGovernorate: z.string().trim().max(100).nullable().optional(),
  buyerCity: z.string().trim().max(120).nullable().optional(),
  buyerStreet: z.string().trim().max(200).nullable().optional(),
  buyerBuildingNo: z.string().trim().max(30).nullable().optional(),
  randomizeAddress: z.boolean().optional(),
  activityCode: z.string().trim().max(20).nullable().optional(),
  branchId: z.string().trim().max(20).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  templateId: z.string().uuid().nullable().optional(),
  action: z.enum(["draft", "queue", "dry_run"]).default("draft"),
  lines: z.array(lineSchema).min(1),
});

export async function GET(req: NextRequest) {
  try {
    await requireUser();
    await ensureSchema();
    const status = req.nextUrl.searchParams.get("status")?.trim() || "";
    const q = req.nextUrl.searchParams.get("q")?.trim() || "";
    const rawLimit = (req.nextUrl.searchParams.get("limit") || "all").trim().toLowerCase();
    const showAll = rawLimit === "all";
    const limit = showAll ? 5000 : Math.min(5000, Math.max(1, Number(rawLimit) || 50));
    const page = showAll ? 1 : Math.max(1, Number(req.nextUrl.searchParams.get("page") || 1));
    const offset = (page - 1) * limit;

    const conds: string[] = [];
    const params: unknown[] = [];
    if (status && status !== "all") {
      params.push(status);
      conds.push(`i.status = $${params.length}`);
    }
    if (q) {
      params.push(`%${q}%`);
      conds.push(
        `(i.internal_id ILIKE $${params.length} OR i.buyer_name ILIKE $${params.length} OR COALESCE(i.eta_uuid,'') ILIKE $${params.length} OR COALESCE(i.buyer_national_id,'') ILIKE $${params.length})`
      );
    }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";

    const countRes = await query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM invoices i ${where}`,
      params
    );
    const total = countRes.rows[0]?.total ?? 0;

    const dataParams = [...params, limit, offset];
    const res = await query(
      `SELECT i.id, i.internal_id, i.document_version, i.invoice_subtype, i.issue_date,
              i.buyer_type, i.buyer_name, i.buyer_national_id, i.buyer_tax_reg_no,
              i.buyer_governorate, i.buyer_city, i.currency,
              i.subtotal, i.tax_total, i.grand_total, i.status,
              i.eta_uuid, i.eta_status, i.eta_errors, i.created_at,
              (SELECT COUNT(*)::int FROM invoice_lines l WHERE l.invoice_id = i.id) AS line_count
       FROM invoices i
       ${where}
       ORDER BY i.created_at DESC, i.internal_id DESC
       LIMIT $${dataParams.length - 1}
       OFFSET $${dataParams.length}`,
      dataParams
    );
    return NextResponse.json({
      ok: true,
      invoices: res.rows,
      total,
      page,
      limit: showAll ? "all" : limit,
      totalPages: showAll ? 1 : Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("GET /api/invoices error:", err);
    return NextResponse.json({ error: "Failed to load invoices" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRole(["admin", "operator"]);
    const body = createInvoiceSchema.parse(await req.json());
    const result = await createInvoiceRecord({ ...body, user });
    if (!result.ok) {
      return NextResponse.json({ ok: false, errors: result.errors, warnings: result.warnings }, { status: 400 });
    }
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "بيانات الفاتورة غير صالحة.", details: err.flatten() }, { status: 400 });
    }
    console.error("POST /api/invoices error:", err);
    return NextResponse.json({ error: msg || "تعذر إنشاء الفاتورة." }, { status: 400 });
  }
}
