import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  ETA_EGYPT_ADDRESSES,
  ETA_GOVERNORATES,
  resolveEtaAddress,
  resolveEtaGovernorate,
  searchEtaAddresses,
} from "@/lib/address-resolver";
import { requireRole, requireUser } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";
import { getSettings, pickRandomEgyptAddress } from "@/lib/settings";

const createSchema = z.object({
  countryCode: z.string().trim().min(2).max(4).default("EG"),
  governorate: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(120),
});

export async function GET(req: NextRequest) {
  try {
    await requireUser();
    await ensureSchema();
    const sp = req.nextUrl.searchParams;

    if (sp.get("random") === "1") {
      const settings = await getSettings();
      const addr = await pickRandomEgyptAddress(settings);
      return NextResponse.json({ ok: true, address: addr });
    }
    if (sp.get("resolve") === "1") {
      const result = resolveEtaAddress(sp.get("gov"), sp.get("city"));
      return NextResponse.json({ ok: true, result });
    }
    if (sp.has("search")) {
      const matches = searchEtaAddresses(sp.get("search") || "", sp.get("gov"), 15);
      return NextResponse.json({ ok: true, matches });
    }
    if (sp.has("gov")) {
      const gov = resolveEtaGovernorate(sp.get("gov"));
      return NextResponse.json({
        ok: true,
        governorate: gov,
        cities: gov ? ETA_EGYPT_ADDRESSES[gov] || [] : [],
      });
    }
    if (sp.get("catalog") === "1") {
      return NextResponse.json({
        ok: true,
        governorates: ETA_GOVERNORATES,
        map: ETA_EGYPT_ADDRESSES,
      });
    }

    const res = await query(
      `SELECT id, country_code, governorate, city, is_active, use_count, last_used_at
       FROM address_pool ORDER BY governorate ASC, city ASC`
    );
    return NextResponse.json({
      ok: true,
      governorates: ETA_GOVERNORATES,
      addresses: res.rows,
    });
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.json({ error: "Failed to fetch addresses" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireRole(["admin", "operator"]);
    await ensureSchema();
    const body = createSchema.parse(await req.json());
    const res = await query(
      `INSERT INTO address_pool (country_code, governorate, city)
       VALUES ($1, $2, $3)
       ON CONFLICT (country_code, governorate, city) DO UPDATE SET is_active = TRUE
       RETURNING id, country_code, governorate, city, is_active, use_count`,
      [body.countryCode.toUpperCase(), body.governorate, body.city]
    );
    return NextResponse.json({ ok: true, address: res.rows[0] });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر إضافة العنوان." }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await requireRole(["admin"]);
    const body = z.object({ id: z.string().uuid(), isActive: z.boolean() }).parse(await req.json());
    await query(`UPDATE address_pool SET is_active = $1 WHERE id = $2`, [body.isActive, body.id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر التحديث." }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await requireRole(["admin"]);
    const id = req.nextUrl.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
    await query(`DELETE FROM address_pool WHERE id = $1`, [id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: "تعذر الحذف." }, { status: 400 });
  }
}
