import type {
  BuyerType,
  ComputedInvoiceLine,
  ErpSettings,
  InvoiceLineInput,
} from "./types";

export function round5(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100000) / 100000;
}

export function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function resolveFullItemCode(
  input: Pick<InvoiceLineInput, "codeType" | "itemCode" | "itemSuffix">,
  settings: ErpSettings
): { codeType: "EGS" | "GS1"; fullCode: string; suffix: string } {
  const codeType = input.codeType ?? settings.invoice.defaultCodeType;
  const rawSuffix = (input.itemSuffix || "").trim();
  const rawCode = (input.itemCode || "").trim();
  const prefix = settings.invoice.egsPrefix || `EG-${settings.company.taxRegistrationNumber}-`;

  if (codeType === "GS1") {
    const code = rawCode || rawSuffix;
    return { codeType: "GS1", fullCode: code, suffix: rawSuffix || code };
  }

  if (rawCode.startsWith("EG-")) {
    const parts = rawCode.split("-");
    const suffix = rawSuffix || parts.slice(2).join("-");
    return { codeType: "EGS", fullCode: rawCode, suffix };
  }
  const suffix = rawSuffix || rawCode;
  return {
    codeType: "EGS",
    fullCode: `${prefix}${suffix}`,
    suffix,
  };
}

export function computeLines(
  lines: InvoiceLineInput[],
  settings: ErpSettings
): {
  computed: ComputedInvoiceLine[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  grandTotal: number;
} {
  let subtotal = 0;
  let discountTotal = 0;
  let taxTotal = 0;
  let grandTotal = 0;

  const computed = lines.map((line, idx) => {
    const qty = round5(Math.max(0, Number(line.quantity || 0)));
    const price = round5(Math.max(0, Number(line.unitPrice || 0)));
    const salesTotal = round5(qty * price);

    const discRate = round5(Math.max(0, Math.min(100, Number(line.discountRate || 0))));
    const discAmount =
      line.discountAmount !== undefined && Number(line.discountAmount) > 0
        ? round5(Math.min(salesTotal, Number(line.discountAmount)))
        : round5((salesTotal * discRate) / 100);

    const netTotal = round5(salesTotal - discAmount);
    const taxType = (line.taxType || settings.invoice.defaultTaxType || "T1").trim();
    const taxSubtype = (line.taxSubtype || settings.invoice.defaultTaxSubtype || "V009").trim();
    const taxRate = round5(
      line.taxRate !== undefined && line.taxRate !== null
        ? Math.max(0, Number(line.taxRate))
        : settings.invoice.defaultTaxRate
    );
    const taxAmount = round5((netTotal * taxRate) / 100);
    const totalAmount = round5(netTotal + taxAmount);

    const { codeType, fullCode, suffix } = resolveFullItemCode(line, settings);

    subtotal = round5(subtotal + salesTotal);
    discountTotal = round5(discountTotal + discAmount);
    taxTotal = round5(taxTotal + taxAmount);
    grandTotal = round5(grandTotal + totalAmount);

    return {
      lineNo: idx + 1,
      catalogItemId: line.catalogItemId ?? null,
      codeType,
      itemCode: fullCode,
      itemSuffix: suffix,
      description: (line.description || suffix).trim(),
      unitType: (line.unitType || settings.invoice.defaultUnitType || "EA").trim(),
      quantity: qty,
      unitPrice: price,
      salesTotal,
      discountRate: discRate,
      discountAmount: discAmount,
      netTotal,
      taxType,
      taxSubtype,
      taxRate,
      taxAmount,
      totalAmount,
    };
  });

  return { computed, subtotal, discountTotal, taxTotal, grandTotal };
}

export function validateInvoiceRules(params: {
  buyerType: BuyerType;
  buyerName: string;
  buyerNationalId?: string | null;
  buyerTaxRegNo?: string | null;
  grandTotal: number;
  lines: ComputedInvoiceLine[];
  settings: ErpSettings;
}): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { buyerType, buyerName, buyerNationalId, buyerTaxRegNo, grandTotal, lines, settings } = params;

  if (!lines.length) {
    errors.push("يجب إضافة بند واحد على الأقل.");
  }
  if (!buyerName.trim()) {
    errors.push("اسم المشتري مطلوب.");
  }
  for (const l of lines) {
    if (!l.itemSuffix.trim() && !l.itemCode.trim()) {
      errors.push(`البند #${l.lineNo}: كود الصنف مطلوب.`);
    }
    if (l.quantity <= 0) {
      errors.push(`البند #${l.lineNo}: الكمية يجب أن تكون أكبر من صفر.`);
    }
    if (l.unitPrice <= 0) {
      errors.push(`البند #${l.lineNo}: السعر يجب أن يكون أكبر من صفر.`);
    }
  }

  if (buyerType === "B") {
    if (!settings.buyer.allowBusinessInvoices) {
      errors.push("فواتير الأعمال (B) معطّلة حالياً من الإعدادات.");
    }
    if (!buyerTaxRegNo || !/^\d{9}$/.test(buyerTaxRegNo.trim())) {
      errors.push("فواتير الأعمال تتطلب رقم تسجيل ضريبي صحيح مكوّن من 9 أرقام.");
    }
  }

  if (buyerType === "P") {
    const nid = (buyerNationalId || "").trim();
    if (nid && !/^\d{14}$/.test(nid)) {
      errors.push("الرقم القومي يجب أن يتكون من 14 رقماً.");
    }

    const mode = settings.invoice.enforceNationalIdLimits;
    if (mode !== "off") {
      if (!nid && grandTotal > settings.invoice.maxWithoutNationalId) {
        const msg = `إجمالي الفاتورة (${round2(grandTotal)}) يتجاوز حد (${settings.invoice.maxWithoutNationalId}) لشخص بدون رقم قومي.`;
        if (mode === "block") errors.push(msg);
        else warnings.push(msg);
      }
      if (nid && grandTotal > settings.invoice.maxWithNationalId) {
        const msg = `إجمالي الفاتورة (${round2(grandTotal)}) يتجاوز حد (${settings.invoice.maxWithNationalId}) لشخص برقم قومي.`;
        if (mode === "block") errors.push(msg);
        else warnings.push(msg);
      }
    }
  }

  if (buyerType === "F" && !settings.buyer.allowForeignInvoices) {
    errors.push("فواتير الأجانب (F) معطّلة حالياً من الإعدادات.");
  }

  return { errors, warnings };
}

export function buildEtaPayloadV1(params: {
  internalId: string;
  issueDateIso: string;
  activityCode: string;
  branchId: string;
  documentType: string;
  documentVersion: string;
  currency: string;
  buyerType: BuyerType;
  buyerName: string;
  buyerNationalId?: string | null;
  buyerTaxRegNo?: string | null;
  buyerCountry: string;
  buyerGovernorate: string;
  buyerCity: string;
  buyerStreet: string;
  buyerBuildingNo: string;
  lines: ComputedInvoiceLine[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  grandTotal: number;
  settings: ErpSettings;
}) {
  const { settings } = params;
  const receiverId =
    params.buyerType === "B"
      ? (params.buyerTaxRegNo || "").trim()
      : params.buyerType === "P"
        ? (params.buyerNationalId || "").trim()
        : (params.buyerNationalId || params.buyerTaxRegNo || "").trim();

  // Aggregate taxes per taxType
  const taxTotalsMap = new Map<string, number>();
  for (const line of params.lines) {
    taxTotalsMap.set(line.taxType, round5((taxTotalsMap.get(line.taxType) || 0) + line.taxAmount));
  }

  const netAmountTotal = round5(params.subtotal - params.discountTotal);

  return {
    issuer: {
      address: {
        branchID: params.branchId || settings.company.defaultBranchId || "0",
        country: settings.company.country || "EG",
        governate: settings.company.governate,
        regionCity: settings.company.regionCity,
        street: settings.company.street,
        buildingNumber: settings.company.buildingNumber || "0",
        postalCode: settings.company.postalCode || "",
        floor: settings.company.floor || "",
        room: settings.company.room || "",
        landmark: "",
        additionalInformation: "",
      },
      type: "B",
      id: settings.company.taxRegistrationNumber,
      name: settings.company.nameAr,
    },
    receiver: {
      address: {
        country: params.buyerCountry || settings.buyer.defaultCountry || "EG",
        governate: params.buyerGovernorate,
        regionCity: params.buyerCity,
        street: params.buyerStreet,
        buildingNumber: params.buyerBuildingNo || settings.buyer.defaultBuildingNumber || "1",
      },
      type: params.buyerType,
      ...(receiverId ? { id: receiverId } : {}),
      name: params.buyerName,
    },
    documentType: params.documentType || "I",
    documentTypeVersion: params.documentVersion || "1.0",
    dateTimeIssued: params.issueDateIso,
    taxpayerActivityCode: params.activityCode || settings.company.defaultActivityCode,
    internalID: params.internalId,
    invoiceLines: params.lines.map((l) => ({
      description: l.description,
      itemType: l.codeType,
      itemCode: l.itemCode,
      unitType: l.unitType,
      quantity: l.quantity,
      internalCode: l.itemSuffix,
      salesTotal: l.salesTotal,
      total: l.totalAmount,
      valueDifference: 0,
      totalTaxableFees: 0,
      netTotal: l.netTotal,
      itemsDiscount: 0,
      unitValue: {
        currencySold: params.currency || "EGP",
        amountEGP: l.unitPrice,
      },
      discount: {
        rate: l.discountRate,
        amount: l.discountAmount,
      },
      taxableItems: [
        {
          taxType: l.taxType,
          amount: l.taxAmount,
          subType: l.taxSubtype,
          rate: l.taxRate,
        },
      ],
    })),
    totalSalesAmount: params.subtotal,
    totalDiscountAmount: params.discountTotal,
    netAmount: netAmountTotal,
    taxTotals: Array.from(taxTotalsMap.entries()).map(([taxType, amount]) => ({
      taxType,
      amount,
    })),
    totalAmount: params.grandTotal,
    extraDiscountAmount: 0,
    totalItemsDiscountAmount: 0,
  };
}

/**
 * Safely parse a Google Sheets URL and convert it to a CSV export URL.
 * Strict SSRF guard: only allows https://docs.google.com/spreadsheets/d/<ID>/...
 */
export function buildGoogleSheetsCsvUrl(rawUrl: string, overrideGid?: string | null): {
  sheetId: string;
  gid: string;
  csvUrl: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("رابط Google Sheet غير صالح.");
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "docs.google.com") {
    throw new Error("يُسمح فقط بروابط https://docs.google.com/spreadsheets/...");
  }
  const match = parsed.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,})/);
  if (!match) {
    throw new Error("تعذر استخراج معرّف الجدول من رابط Google Sheet.");
  }
  const sheetId = match[1];
  const gidFromHash = parsed.hash.match(/gid=(\d+)/)?.[1];
  const gidFromQuery = parsed.searchParams.get("gid");
  const gid = (overrideGid || gidFromQuery || gidFromHash || "0").replace(/\D/g, "") || "0";

  return {
    sheetId,
    gid,
    csvUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`,
  };
}

export function sanitizeCsvCell(value: unknown): string {
  const s = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}
