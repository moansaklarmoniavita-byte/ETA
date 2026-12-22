import { ensureSchema, query } from "./db";
import { DEFAULT_SETTINGS } from "./defaults";
import type { ErpSettings } from "./types";

export async function getSettings(): Promise<ErpSettings> {
  await ensureSchema();
  const res = await query<{ key: string; value: Record<string, unknown> }>(
    `SELECT key, value FROM erp_settings`
  );
  const merged: ErpSettings = structuredClone(DEFAULT_SETTINGS);
  for (const row of res.rows) {
    if (row.key in merged) {
      const k = row.key as keyof ErpSettings;
      merged[k] = { ...merged[k], ...row.value } as never;
    }
  }
  return merged;
}

export async function updateSettingsSection<K extends keyof ErpSettings>(
  section: K,
  value: Partial<ErpSettings[K]>,
  userId: string
): Promise<ErpSettings> {
  await ensureSchema();
  const current = await getSettings();
  const nextVal = { ...current[section], ...value };
  await query(
    `INSERT INTO erp_settings (key, value, updated_at, updated_by)
     VALUES ($1, $2::jsonb, NOW(), $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
    [section, JSON.stringify(nextVal), userId]
  );
  return getSettings();
}

export async function allocateInternalId(settings: ErpSettings): Promise<string> {
  if (settings.invoice.internalIdMode === "auto") {
    return `${Date.now().toString().slice(-10)}${Math.floor(10 + Math.random() * 89)}`;
  }
  const res = await query<{ value: ErpSettings["invoice"] }>(
    `SELECT value FROM erp_settings WHERE key = 'invoice' FOR UPDATE`
  );
  const currentInv = res.rows[0]?.value ?? settings.invoice;
  const seq = Number(currentInv.nextSequenceNumber || 1001);
  const prefix = currentInv.internalIdPrefix || "ETA-";
  await query(
    `UPDATE erp_settings
     SET value = jsonb_set(value, '{nextSequenceNumber}', to_jsonb($1::int)), updated_at = NOW()
     WHERE key = 'invoice'`,
    [seq + 1]
  );
  return `${prefix}${seq}`;
}

export async function pickRandomEgyptAddress(settings: ErpSettings): Promise<{
  country: string;
  governorate: string;
  city: string;
  street: string;
  buildingNo: string;
}> {
  await ensureSchema();
  let lastGov: string | null = null;
  if (settings.buyer.preventConsecutiveDuplicateGov) {
    const lastRes = await query<{ governorate: string }>(
      `SELECT governorate FROM address_pool WHERE last_used_at IS NOT NULL ORDER BY last_used_at DESC LIMIT 1`
    );
    lastGov = lastRes.rows[0]?.governorate ?? null;
  }

  let res = await query<{ id: string; governorate: string; city: string; country_code: string }>(
    lastGov
      ? `SELECT id, governorate, city, country_code FROM address_pool WHERE is_active = TRUE AND governorate <> $1 ORDER BY RANDOM() LIMIT 1`
      : `SELECT id, governorate, city, country_code FROM address_pool WHERE is_active = TRUE ORDER BY RANDOM() LIMIT 1`,
    lastGov ? [lastGov] : []
  );

  if (!res.rows[0]) {
    res = await query<{ id: string; governorate: string; city: string; country_code: string }>(
      `SELECT id, governorate, city, country_code FROM address_pool WHERE is_active = TRUE ORDER BY RANDOM() LIMIT 1`
    );
  }

  const picked = res.rows[0] ?? {
    id: "",
    governorate: "اسوان",
    city: "قسم أول أسوان",
    country_code: "EG",
  };

  if (picked.id) {
    await query(
      `UPDATE address_pool SET use_count = use_count + 1, last_used_at = NOW() WHERE id = $1`,
      [picked.id]
    );
  }

  const street =
    settings.buyer.streetRule === "fixed"
      ? settings.buyer.fixedStreetText || picked.city
      : settings.buyer.streetRule === "city_with_prefix"
        ? `شارع ${picked.city}`
        : picked.city;

  return {
    country: picked.country_code || settings.buyer.defaultCountry || "EG",
    governorate: picked.governorate,
    city: picked.city,
    street,
    buildingNo: settings.buyer.defaultBuildingNumber || "1",
  };
}
