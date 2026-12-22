import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { writeAuditLog } from "@/lib/audit";
import { requireRole } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";
import { createInvoiceRecord } from "@/lib/invoices";
import { getSettings } from "@/lib/settings";
import type { BuyerType, InvoiceLineInput } from "@/lib/types";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 1000;

interface MappingConfig {
  invoiceGroup?: string;
  buyerType?: string;
  buyerName?: string;
  nationalId?: string;
  taxRegNo?: string;
  governorate?: string;
  city?: string;
  itemCode?: string;
  description?: string;
  quantity?: string;
  unitPrice?: string;
  discountRate?: string;
  taxRate?: string;
  issueDate?: string;
  issueTime?: string;
  notes?: string;
}

function pickField(row: Record<string, unknown>, col?: string): string {
  if (!col) return "";
  const val = row[col];
  return val === undefined || val === null ? "" : String(val).trim();
}

function parseNumber(raw: string, fallback: number): number {
  const cleaned = raw.replace(/[,\s٬\u00a0]/g, "").replace(/٫/g, ".");
  if (!cleaned) return fallback;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : fallback;
}

function parsePercentRate(raw: string, fallback: number): number {
  const s = raw.trim();
  if (!s) return fallback;
  const hasPercent = s.endsWith("%");
  const num = Number((hasPercent ? s.slice(0, -1) : s).trim());
  if (!Number.isFinite(num) || num < 0) return fallback;
  // SheetJS parses Excel/Sheets percentage cells like "14%" as numeric 0.14
  if (!hasPercent && num > 0 && num < 1) {
    return Math.round(num * 100 * 100000) / 100000;
  }
  return num;
}

const ITEM_CODE_SLOT_RE = /^(?:كود(?:\s+المنتج|\s+الصنف)?|الكود|صنف|item[\s_]*code|itemcode|item|sku|code)\s*(\d+)$/i;

function findSlotValue(row: Record<string, unknown>, slot: number, basePatterns: RegExp[]): string {
  for (const [rawKey, rawVal] of Object.entries(row)) {
    const key = rawKey.trim().replace(/\s+/g, " ");
    for (const pat of basePatterns) {
      const m = key.match(pat);
      if (m && Number(m[1]) === slot) {
        return rawVal === undefined || rawVal === null ? "" : String(rawVal).trim();
      }
    }
  }
  return "";
}

function extractLinesFromRow(
  row: Record<string, unknown>,
  mapping: MappingConfig,
  defaultTaxRate: number
): InvoiceLineInput[] {
  // Detect horizontal numbered item columns: e.g. "كود المنتج 1", "كود المنتج 2", "السعر 1", "السعر2"
  const slots = new Set<number>();
  for (const rawKey of Object.keys(row)) {
    const key = rawKey.trim().replace(/\s+/g, " ");
    const m = key.match(ITEM_CODE_SLOT_RE);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n >= 1 && n <= 50) slots.add(n);
    }
  }

  const sharedDiscount = parsePercentRate(pickField(row, mapping.discountRate), 0);
  const sharedTaxRate = parsePercentRate(pickField(row, mapping.taxRate), defaultTaxRate);

  if (slots.size >= 2) {
    const sorted = Array.from(slots).sort((a, b) => a - b);
    const out: InvoiceLineInput[] = [];
    for (const slot of sorted) {
      const code = findSlotValue(row, slot, [ITEM_CODE_SLOT_RE]);
      if (!code) continue; // Skip empty item slots (e.g. invoice with 1 item when sheet has 2 slots)
      const qtyRaw = findSlotValue(row, slot, [/^(?:الكمية|كمية|quantity|qty)\s*(\d+)$/i]);
      const priceRaw = findSlotValue(row, slot, [/^(?:سعر\s+الوحدة|السعر|سعر|unit[\s_]*price|price)\s*(\d+)$/i]);
      const desc = findSlotValue(row, slot, [/^(?:وصف\s+الصنف|الوصف|وصف|الصنف|صنف|description|desc)\s*(\d+)$/i]);
      const discRaw = findSlotValue(row, slot, [/^(?:الخصم|خصم|discount[\s_]*rate|discount)\s*(\d+)$/i]);
      const taxRaw = findSlotValue(row, slot, [/^(?:نسبة\s+الضريبة|الضريبة|ضريبة|tax[\s_]*rate|vat)\s*(\d+)$/i]);
      const unitRaw = findSlotValue(row, slot, [/^(?:نوع\s+الوحدة|الوحدة|unit[\s_]*type|unit)\s*(\d+)$/i]);
      out.push({
        itemSuffix: code,
        description: desc,
        unitType: unitRaw ? unitRaw.toUpperCase() : undefined,
        quantity: parseNumber(qtyRaw, 1),
        unitPrice: parseNumber(priceRaw, 0),
        discountRate: discRaw !== "" ? parsePercentRate(discRaw, 0) : sharedDiscount,
        taxRate: taxRaw !== "" ? parsePercentRate(taxRaw, defaultTaxRate) : sharedTaxRate,
      });
    }
    return out;
  }

  return [
    {
      itemSuffix: pickField(row, mapping.itemCode),
      description: pickField(row, mapping.description),
      quantity: parseNumber(pickField(row, mapping.quantity), 1),
      unitPrice: parseNumber(pickField(row, mapping.unitPrice), 0),
      discountRate: sharedDiscount,
      taxRate: sharedTaxRate,
    },
  ];
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRole(["admin", "operator"]);
    await ensureSchema();
    const contentType = req.headers.get("content-type") || "";

    // Mode 1: Parse uploaded Excel/CSV file and return headers + preview rows
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json({ error: "يرجى اختيار ملف Excel أو CSV." }, { status: 400 });
      }
      if (file.size > MAX_BYTES) {
        return NextResponse.json({ error: "حجم الملف يتجاوز 5 ميجابايت." }, { status: 400 });
      }
      const allowed = /\.(xlsx|xls|csv)$/i.test(file.name);
      if (!allowed) {
        return NextResponse.json({ error: "الامتدادات المدعومة فقط: .xlsx, .xls, .csv" }, { status: 400 });
      }

      const buffer = Buffer.from(await file.arrayBuffer());
      const wb = XLSX.read(buffer, { type: "buffer", raw: false });
      const sheetName = wb.SheetNames[0];
      if (!sheetName) {
        return NextResponse.json({ error: "الملف لا يحتوي على أي ورقة عمل." }, { status: 400 });
      }
      const ws = wb.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: "" });
      if (rows.length > MAX_ROWS) {
        return NextResponse.json({ error: `الحد الأقصى ${MAX_ROWS} صف في الدفعة الواحدة.` }, { status: 400 });
      }
      const headers = rows.length ? Object.keys(rows[0]) : [];
      return NextResponse.json({
        ok: true,
        fileName: file.name,
        sheetName,
        totalRows: rows.length,
        headers,
        rows,
      });
    }

    // Mode 2: Commit mapped rows into invoices batch
    const body = (await req.json()) as {
      sourceType?: "excel" | "google_sheet";
      sourceName?: string;
      fileName?: string;
      sheetSourceId?: string | null;
      mapping: MappingConfig;
      rows: Array<Record<string, unknown>>;
      action?: "draft" | "queue" | "dry_run";
      randomizeAddress?: boolean;
      defaultBuyerType?: BuyerType;
    };

    if (!Array.isArray(body.rows) || body.rows.length === 0) {
      return NextResponse.json({ error: "لا توجد صفوف للاستيراد." }, { status: 400 });
    }
    if (body.rows.length > MAX_ROWS) {
      return NextResponse.json({ error: `الحد الأقصى ${MAX_ROWS} صف.` }, { status: 400 });
    }

    const settings = await getSettings();
    const mapping = body.mapping || {};
    const action =
      body.action ||
      (settings.workflow.autoQueueImports ? "queue" : "draft");

    // Group rows by invoiceGroup (if mapped & non-empty) or 1 row = 1 invoice
    // Skip empty/totals summary rows (e.g. Excel bottom "SUM" row with no buyer and no item codes)
    const groups = new Map<string, Array<Record<string, unknown>>>();
    body.rows.forEach((row, idx) => {
      const candidateLines = extractLinesFromRow(row, mapping, settings.invoice.defaultTaxRate).filter(
        (l) => (l.itemSuffix || "").trim() !== ""
      );
      const bName = pickField(row, mapping.buyerName);
      const bNid = pickField(row, mapping.nationalId);
      const bTax = pickField(row, mapping.taxRegNo);
      if (candidateLines.length === 0 && !bName && !bNid && !bTax) {
        return;
      }
      const grp = pickField(row, mapping.invoiceGroup);
      const key = grp || `__ROW_${idx + 1}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(row);
    });

    const batchRes = await query<{ id: string }>(
      `INSERT INTO import_batches (source_type, source_name, file_name, sheet_source_id, total_invoices, status, created_by)
       VALUES ($1, $2, $3, $4, $5, 'processing', $6) RETURNING id`,
      [
        body.sourceType || "excel",
        body.sourceName || body.fileName || "Excel Import",
        body.fileName || null,
        body.sheetSourceId || null,
        groups.size,
        user.id,
      ]
    );
    const batchId = batchRes.rows[0].id;

    let validCount = 0;
    let errorCount = 0;
    const results: Array<{ group: string; ok: boolean; internalId?: string; grandTotal?: number; errors?: string[] }> = [];

    for (const [groupKey, groupRows] of groups.entries()) {
      const head = groupRows[0];
      const rawBuyerType = pickField(head, mapping.buyerType).toUpperCase();
      const buyerType: BuyerType =
        rawBuyerType === "B" || rawBuyerType === "أعمال" || rawBuyerType === "اعمال"
          ? "B"
          : rawBuyerType === "F" || rawBuyerType === "أجنبي" || rawBuyerType === "اجنبي"
            ? "F"
            : rawBuyerType === "P" || rawBuyerType === "شخص"
              ? "P"
              : body.defaultBuyerType || settings.buyer.defaultBuyerType || "P";
      const buyerName = pickField(head, mapping.buyerName) || settings.buyer.defaultBuyerNameFallback;
      const nationalId = pickField(head, mapping.nationalId) || null;
      const taxRegNo = pickField(head, mapping.taxRegNo) || null;
      const rowGov = pickField(head, mapping.governorate) || null;
      const rowCity = pickField(head, mapping.city) || null;
      const issueDate = pickField(head, mapping.issueDate) || null;
      const issueTime = pickField(head, mapping.issueTime) || null;
      const notes = pickField(head, mapping.notes) || null;
      const hasRowAddress = Boolean(rowGov || rowCity);

      const lines: InvoiceLineInput[] = groupRows.flatMap((r) =>
        extractLinesFromRow(r, mapping, settings.invoice.defaultTaxRate)
      );

      try {
        const inv = await createInvoiceRecord({
          buyerType,
          buyerName,
          buyerNationalId: nationalId,
          buyerTaxRegNo: taxRegNo,
          buyerGovernorate: rowGov,
          buyerCity: rowCity,
          issueDate,
          issueTime,
          notes,
          batchId,
          randomizeAddress: hasRowAddress ? false : (body.randomizeAddress ?? settings.buyer.randomizeAddress),
          lines,
          action,
          user,
        });
        if (inv.ok) {
          validCount++;
          results.push({ group: groupKey, ok: true, internalId: inv.internalId, grandTotal: inv.grandTotal });
        } else {
          errorCount++;
          results.push({ group: groupKey, ok: false, errors: inv.errors });
        }
      } catch (err) {
        errorCount++;
        results.push({ group: groupKey, ok: false, errors: [(err as Error).message] });
      }
    }

    await query(
      `UPDATE import_batches SET valid_count=$1, error_count=$2, status='completed', summary=$3::jsonb WHERE id=$4`,
      [validCount, errorCount, JSON.stringify({ action, totalGroups: groups.size }), batchId]
    );

    await writeAuditLog({
      actorType: "user",
      actorId: user.id,
      actorLabel: user.email,
      action: "import.batch_committed",
      entityType: "import_batch",
      entityId: batchId,
      details: { sourceType: body.sourceType || "excel", validCount, errorCount, action },
    });

    return NextResponse.json({ ok: true, batchId, validCount, errorCount, results });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    console.error("Import error:", err);
    return NextResponse.json({ error: msg || "فشل استيراد الملف." }, { status: 400 });
  }
}
