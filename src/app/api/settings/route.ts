import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { requireRole, requireUser } from "@/lib/auth";
import { getSettings, updateSettingsSection } from "@/lib/settings";
import type { ErpSettings } from "@/lib/types";

const updateSchema = z.object({
  section: z.enum(["company", "invoice", "buyer", "workflow", "ui"]),
  value: z.record(z.string(), z.unknown()),
});

export async function GET() {
  try {
    await requireUser();
    const settings = await getSettings();
    return NextResponse.json({ ok: true, settings });
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Failed to load settings" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await requireRole(["admin"]);
    const body = updateSchema.parse(await req.json());
    const section = body.section as keyof ErpSettings;

    // Never allow storing raw secrets in cloud settings
    const forbidden = ["clientSecret", "client_secret", "tokenPin", "token_pin", "password"];
    for (const f of forbidden) {
      if (f in body.value) delete body.value[f];
    }

    const updated = await updateSettingsSection(section, body.value as Partial<ErpSettings[typeof section]>, user.id);

    await writeAuditLog({
      actorType: "user",
      actorId: user.id,
      actorLabel: user.email,
      action: `settings.update.${section}`,
      entityType: "settings",
      entityId: section,
      details: { keys: Object.keys(body.value) },
    });

    return NextResponse.json({ ok: true, settings: updated });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "صلاحية المدير مطلوبة لتعديل الإعدادات." }, { status: 403 });
    if (err instanceof z.ZodError) return NextResponse.json({ error: "بيانات الإعدادات غير صالحة." }, { status: 400 });
    return NextResponse.json({ error: "تعذر حفظ الإعدادات." }, { status: 500 });
  }
}
