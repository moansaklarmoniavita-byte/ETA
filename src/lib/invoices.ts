import { resolveEtaAddress } from "./address-resolver";
import { writeAuditLog } from "./audit";
import { ensureSchema, query, withClient } from "./db";
import { buildEtaPayloadV1, computeLines, validateInvoiceRules } from "./eta-builder";
import { allocateInternalId, getSettings, pickRandomEgyptAddress } from "./settings";
import type { BuyerType, InvoiceLineInput, InvoiceStatus, SessionUser } from "./types";

export interface CreateInvoiceParams {
  internalId?: string | null;
  issueDate?: string | null;
  issueMode?: "auto" | "manual";
  buyerType?: BuyerType;
  buyerName?: string;
  buyerNationalId?: string | null;
  buyerTaxRegNo?: string | null;
  buyerCountry?: string | null;
  buyerGovernorate?: string | null;
  buyerCity?: string | null;
  buyerStreet?: string | null;
  buyerBuildingNo?: string | null;
  randomizeAddress?: boolean;
  activityCode?: string | null;
  branchId?: string | null;
  notes?: string | null;
  batchId?: string | null;
  templateId?: string | null;
  lines: InvoiceLineInput[];
  action?: "draft" | "queue" | "dry_run";
  user: SessionUser;
}

export async function createInvoiceRecord(params: CreateInvoiceParams) {
  await ensureSchema();
  const settings = await getSettings();

  const buyerType: BuyerType = params.buyerType || settings.buyer.defaultBuyerType || "P";
  const buyerName = (params.buyerName || settings.buyer.defaultBuyerNameFallback || "عميل نقدي").trim();

  // Enrich lines from catalog if catalog descriptions/prices aren't provided
  const enrichedLines: InvoiceLineInput[] = [];
  for (const line of params.lines) {
    const suffix = (line.itemSuffix || "").trim();
    const rawCode = (line.itemCode || "").trim();
    let desc = (line.description || "").trim();
    let unitType = line.unitType || settings.invoice.defaultUnitType;
    let unitPrice = Number(line.unitPrice || 0);
    let catalogItemId = line.catalogItemId || null;

    if (!desc || unitPrice <= 0 || !catalogItemId) {
      const catRes = await query<{
        id: string;
        name: string;
        description: string;
        unit_type: string;
        default_price: string;
        full_code: string;
        tax_type: string;
        tax_subtype: string;
        tax_rate: string;
      }>(
        `SELECT id, name, description, unit_type, default_price, full_code, tax_type, tax_subtype, tax_rate
         FROM catalog_items
         WHERE LOWER(code_suffix) = LOWER($1) OR LOWER(full_code) = LOWER($2)
         LIMIT 1`,
        [suffix, rawCode || suffix]
      );
      const cat = catRes.rows[0];
      if (cat) {
        catalogItemId = cat.id;
        if (!desc) desc = cat.name || cat.description;
        if (!line.unitType) unitType = cat.unit_type;
        if (unitPrice <= 0 && Number(cat.default_price) > 0) unitPrice = Number(cat.default_price);
      }
    }

    enrichedLines.push({
      ...line,
      catalogItemId,
      description: desc || suffix || rawCode,
      unitType,
      unitPrice,
    });
  }

  const { computed, subtotal, discountTotal, taxTotal, grandTotal } = computeLines(enrichedLines, settings);

  const validation = validateInvoiceRules({
    buyerType,
    buyerName,
    buyerNationalId: params.buyerNationalId,
    buyerTaxRegNo: params.buyerTaxRegNo,
    grandTotal,
    lines: computed,
    settings,
  });

  if (validation.errors.length > 0) {
    return { ok: false as const, errors: validation.errors, warnings: validation.warnings };
  }

  const shouldRandomize =
    params.randomizeAddress ??
    (settings.buyer.randomizeAddress && (!params.buyerGovernorate && !params.buyerCity));

  let resolvedAddress: {
    country: string;
    governorate: string;
    city: string;
    street: string;
    buildingNo: string;
  };

  if (shouldRandomize) {
    resolvedAddress = await pickRandomEgyptAddress(settings);
  } else {
    const smart = resolveEtaAddress(params.buyerGovernorate, params.buyerCity);
    if (!smart.matched) {
      return {
        ok: false as const,
        errors: [
          `العنوان (${params.buyerGovernorate || "—"} / ${params.buyerCity || "—"}) غير مطابق لقائمة المحافظات والمدن الرسمية في ETA. اختر القيمة من القائمة أو فعّل العنوان العشوائي.`,
        ],
        warnings: validation.warnings,
      };
    }
    const exactCity = smart.city;
    const rawStreet = (params.buyerStreet || "").trim();
    const shouldNormalizeStreet =
      !rawStreet ||
      rawStreet === (params.buyerCity || "").trim();
    const finalStreet = shouldNormalizeStreet
      ? settings.buyer.streetRule === "fixed"
        ? settings.buyer.fixedStreetText || exactCity
        : settings.buyer.streetRule === "city_with_prefix"
          ? `شارع ${exactCity}`
          : exactCity
      : rawStreet;

    resolvedAddress = {
      country: params.buyerCountry || settings.buyer.defaultCountry || "EG",
      governorate: smart.governorate,
      city: exactCity,
      street: finalStreet,
      buildingNo: params.buyerBuildingNo || settings.buyer.defaultBuildingNumber || "1",
    };
  }

  const issueDateIso = params.issueDate
    ? new Date(params.issueDate).toISOString().replace(/\.\d{3}Z$/, "Z")
    : new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

  const activityCode = (params.activityCode || settings.company.defaultActivityCode || "4520").trim();
  const branchId = (params.branchId || settings.company.defaultBranchId || "0").trim();

  let action = params.action || "draft";
  if (action === "queue" && settings.workflow.submissionMode === "dry_run_only") {
    action = "dry_run";
  }

  const initialStatus: InvoiceStatus =
    action === "queue" || action === "dry_run" ? "queued" : "validated";

  const created = await withClient(async (client) => {
    await client.query("BEGIN");
    try {
      const internalId =
        params.internalId?.trim() || (await allocateInternalId(settings));

      if (settings.workflow.duplicateInternalIdGuard) {
        const dup = await client.query(`SELECT id FROM invoices WHERE internal_id = $1`, [internalId]);
        if (dup.rows.length > 0) {
          throw new Error(`الرقم الداخلي (${internalId}) مستخدم بالفعل.`);
        }
      }

      const etaPayload = buildEtaPayloadV1({
        internalId,
        issueDateIso,
        activityCode,
        branchId,
        documentType: settings.invoice.documentType,
        documentVersion: settings.invoice.documentVersion,
        currency: settings.invoice.currency,
        buyerType,
        buyerName,
        buyerNationalId: params.buyerNationalId,
        buyerTaxRegNo: params.buyerTaxRegNo,
        buyerCountry: resolvedAddress.country,
        buyerGovernorate: resolvedAddress.governorate,
        buyerCity: resolvedAddress.city,
        buyerStreet: resolvedAddress.street,
        buyerBuildingNo: resolvedAddress.buildingNo,
        lines: computed,
        subtotal,
        discountTotal,
        taxTotal,
        grandTotal,
        settings,
      });

      const invRes = await client.query<{ id: string; internal_id: string }>(
        `INSERT INTO invoices (
          batch_id, template_id, internal_id, document_type, document_version, invoice_subtype,
          issue_date, issue_mode, buyer_type, buyer_name, buyer_national_id, buyer_tax_reg_no,
          buyer_country, buyer_governorate, buyer_city, buyer_street, buyer_building_no,
          address_randomized, activity_code, branch_id, currency,
          subtotal, discount_total, tax_total, grand_total,
          status, eta_payload, notes, created_by
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11, $12,
          $13, $14, $15, $16, $17,
          $18, $19, $20, $21,
          $22, $23, $24, $25,
          $26, $27::jsonb, $28, $29
        ) RETURNING id, internal_id`,
        [
          params.batchId ?? null,
          params.templateId ?? null,
          internalId,
          settings.invoice.documentType,
          settings.invoice.documentVersion,
          settings.invoice.invoiceSubtype,
          issueDateIso,
          params.issueMode || (params.issueDate ? "manual" : "auto"),
          buyerType,
          buyerName,
          params.buyerNationalId?.trim() || null,
          params.buyerTaxRegNo?.trim() || null,
          resolvedAddress.country,
          resolvedAddress.governorate,
          resolvedAddress.city,
          resolvedAddress.street,
          resolvedAddress.buildingNo,
          shouldRandomize,
          activityCode,
          branchId,
          settings.invoice.currency,
          subtotal,
          discountTotal,
          taxTotal,
          grandTotal,
          initialStatus,
          JSON.stringify(etaPayload),
          params.notes?.trim() || null,
          params.user.id,
        ]
      );

      const invoiceId = invRes.rows[0].id;
      for (const l of computed) {
        await client.query(
          `INSERT INTO invoice_lines (
            invoice_id, line_no, catalog_item_id, code_type, item_code, item_suffix,
            description, unit_type, quantity, unit_price, sales_total,
            discount_rate, discount_amount, net_total,
            tax_type, tax_subtype, tax_rate, tax_amount, total_amount
          ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11,
            $12, $13, $14,
            $15, $16, $17, $18, $19
          )`,
          [
            invoiceId,
            l.lineNo,
            l.catalogItemId,
            l.codeType,
            l.itemCode,
            l.itemSuffix,
            l.description,
            l.unitType,
            l.quantity,
            l.unitPrice,
            l.salesTotal,
            l.discountRate,
            l.discountAmount,
            l.netTotal,
            l.taxType,
            l.taxSubtype,
            l.taxRate,
            l.taxAmount,
            l.totalAmount,
          ]
        );
      }

      let jobId: string | null = null;
      if (action === "queue" || action === "dry_run") {
        const jobRes = await client.query<{ id: string }>(
          `INSERT INTO workflow_jobs (invoice_id, job_type, status, max_attempts, eta_payload)
           VALUES ($1, $2, 'pending', $3, $4::jsonb)
           RETURNING id`,
          [
            invoiceId,
            action === "dry_run" ? "dry_run" : "sign_and_submit",
            settings.workflow.maxRetries || 3,
            JSON.stringify(etaPayload),
          ]
        );
        jobId = jobRes.rows[0].id;
      }

      await client.query("COMMIT");
      return { invoiceId, internalId, jobId, grandTotal, status: initialStatus, etaPayload };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  });

  await writeAuditLog({
    actorType: "user",
    actorId: params.user.id,
    actorLabel: params.user.email,
    action: action === "draft" ? "invoice.created" : `invoice.created_and_${action}`,
    entityType: "invoice",
    entityId: created.invoiceId,
    details: {
      internalId: created.internalId,
      grandTotal: created.grandTotal,
      buyerType,
      buyerName,
      jobId: created.jobId,
    },
  });

  return { ok: true as const, ...created, warnings: validation.warnings };
}
