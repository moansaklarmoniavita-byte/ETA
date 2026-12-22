import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { requireRole, requireUser } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";
import { resolveFullItemCode } from "@/lib/eta-builder";
import { getSettings } from "@/lib/settings";

const itemSchema = z.object({
  id: z.string().uuid().optional(),
  codeType: z.enum(["EGS", "GS1"]).default("EGS"),
  codeSuffix: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(400).optional(),
  category: z.string().trim().max(120).optional(),
  unitType: z.string().trim().min(1).max(16).default("EA"),
  defaultPrice: z.coerce.number().min(0).default(0),
  taxType: z.string().trim().min(1).max(10).default("T1"),
  taxSubtype: z.string().trim().min(1).max(20).default("V009"),
  taxRate: z.coerce.number().min(0).max(100).default(14),
  isActive: z.boolean().default(true),
});

export async function GET(req: NextRequest) {
  try {
    await requireUser();
    await ensureSchema();
    const q = (req.nextUrl.searchParams.get("q") || "").trim();
    const res = q
      ? await query(
          `SELECT * FROM catalog_items
           WHERE full_code ILIKE $1 OR code_suffix ILIKE $1 OR name ILIKE $1 OR category ILIKE $1
           ORDER BY updated_at DESC LIMIT 300`,
          [`%${q}%`]
        )
      : await query(`SELECT * FROM catalog_items ORDER BY created_at ASC LIMIT 500`);
    return NextResponse.json({ ok: true, items: res.rows });
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.json({ error: "Failed to load catalog" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRole(["admin", "operator"]);
    await ensureSchema();
    const settings = await getSettings();
    const body = itemSchema.parse(await req.json());
    const { fullCode, suffix } = resolveFullItemCode(
      { codeType: body.codeType, itemSuffix: body.codeSuffix },
      settings
    );

    const res = await query(
      `INSERT INTO catalog_items (
        code_type, code_suffix, full_code, name, description, category,
        unit_type, default_price, tax_type, tax_subtype, tax_rate, is_active
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      ON CONFLICT (full_code) DO UPDATE SET
        name = EXCLUDED.name, description = EXCLUDED.description, category = EXCLUDED.category,
        unit_type = EXCLUDED.unit_type, default_price = EXCLUDED.default_price,
        tax_type = EXCLUDED.tax_type, tax_subtype = EXCLUDED.tax_subtype,
        tax_rate = EXCLUDED.tax_rate, is_active = EXCLUDED.is_active, updated_at = NOW()
      RETURNING *`,
      [
        body.codeType,
        suffix,
        fullCode,
        body.name,
        body.description || body.name,
        body.category || "",
        body.unitType,
        body.defaultPrice,
        body.taxType,
        body.taxSubtype,
        body.taxRate,
        body.isActive,
      ]
    );

    await writeAuditLog({
      actorType: "user",
      actorId: user.id,
      actorLabel: user.email,
      action: "catalog.upsert",
      entityType: "catalog_item",
      entityId: res.rows[0].id,
      details: { fullCode, name: body.name },
    });

    return NextResponse.json({ ok: true, item: res.rows[0] });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (err instanceof z.ZodError) return NextResponse.json({ error: "بيانات الصنف غير صالحة." }, { status: 400 });
    return NextResponse.json({ error: "تعذر حفظ الصنف." }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await requireRole(["admin", "operator"]);
    const settings = await getSettings();
    const body = itemSchema.extend({ id: z.string().uuid() }).parse(await req.json());
    const { fullCode, suffix } = resolveFullItemCode(
      { codeType: body.codeType, itemSuffix: body.codeSuffix },
      settings
    );
    const res = await query(
      `UPDATE catalog_items SET
        code_type=$1, code_suffix=$2, full_code=$3, name=$4, description=$5, category=$6,
        unit_type=$7, default_price=$8, tax_type=$9, tax_subtype=$10, tax_rate=$11, is_active=$12, updated_at=NOW()
       WHERE id=$13 RETURNING *`,
      [
        body.codeType,
        suffix,
        fullCode,
        body.name,
        body.description || body.name,
        body.category || "",
        body.unitType,
        body.defaultPrice,
        body.taxType,
        body.taxSubtype,
        body.taxRate,
        body.isActive,
        body.id,
      ]
    );
    if (!res.rows[0]) return NextResponse.json({ error: "الصنف غير موجود." }, { status: 404 });

    await writeAuditLog({
      actorType: "user",
      actorId: user.id,
      actorLabel: user.email,
      action: "catalog.update",
      entityType: "catalog_item",
      entityId: body.id,
      details: { fullCode },
    });

    return NextResponse.json({ ok: true, item: res.rows[0] });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر تحديث الصنف." }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await requireRole(["admin"]);
    const id = req.nextUrl.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
    await query(`DELETE FROM catalog_items WHERE id = $1`, [id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر الحذف." }, { status: 400 });
  }
}
