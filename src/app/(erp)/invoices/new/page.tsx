"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Save, Search, Send, ShieldCheck, Shuffle, Trash2, AlertCircle, CheckCircle2 } from "lucide-react";
import { ETA_EGYPT_ADDRESSES, ETA_GOVERNORATES, resolveEtaAddress, searchEtaAddresses } from "@/lib/address-resolver";
import { ETA_TAX_TYPES, ETA_UNIT_TYPES } from "@/lib/defaults";
import { fmtMoney } from "@/components/StatusBadge";
import type { BuyerType, ErpSettings } from "@/lib/types";

interface CatalogItem {
  id: string;
  code_type: "EGS" | "GS1";
  code_suffix: string;
  full_code: string;
  name: string;
  unit_type: string;
  default_price: number;
  tax_type: string;
  tax_subtype: string;
  tax_rate: number;
}

interface Template {
  id: string;
  name: string;
  description: string;
  is_default: boolean;
  config: Record<string, unknown>;
}

interface DraftLine {
  key: string;
  catalogItemId?: string | null;
  codeType: "EGS" | "GS1";
  itemSuffix: string;
  description: string;
  unitType: string;
  quantity: number;
  unitPrice: number;
  discountRate: number;
  taxType: string;
  taxSubtype: string;
  taxRate: number;
}

export default function NewInvoicePage() {
  const router = useRouter();
  const [settings, setSettings] = useState<ErpSettings | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [selectedTpl, setSelectedTpl] = useState("");

  const [internalId, setInternalId] = useState("");
  const [issueDate, setIssueDate] = useState("");
  const [activityCode, setActivityCode] = useState("4520");
  const [buyerType, setBuyerType] = useState<BuyerType>("P");
  const [buyerName, setBuyerName] = useState("عميل نقدي");
  const [buyerNationalId, setBuyerNationalId] = useState("");
  const [buyerTaxRegNo, setBuyerTaxRegNo] = useState("");
  const [randomizeAddress, setRandomizeAddress] = useState(true);
  const [governorate, setGovernorate] = useState("الجيزه");
  const [city, setCity] = useState("قسم الدقى");
  const [street, setStreet] = useState("قسم الدقى");
  const [buildingNo, setBuildingNo] = useState("1");
  const [smartAddrQuery, setSmartAddrQuery] = useState("");
  const [smartMsg, setSmartMsg] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([
    {
      key: "l1",
      codeType: "EGS",
      itemSuffix: "DK21",
      description: "كاوتش خارجي 18/300 (نيوجول فيتنامي)",
      unitType: "EA",
      quantity: 1,
      unitPrice: 100,
      discountRate: 0,
      taxType: "T1",
      taxSubtype: "V009",
      taxRate: 14,
    },
  ]);

  const [errors, setErrors] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([
      fetch("/api/settings").then((r) => r.json()),
      fetch("/api/catalog").then((r) => r.json()),
      fetch("/api/workflows/templates").then((r) => r.json()),
    ]).then(([s, c, t]) => {
      if (s.ok) {
        const st: ErpSettings = s.settings;
        setSettings(st);
        setActivityCode(st.company.defaultActivityCode);
        setBuyerType(st.buyer.defaultBuyerType);
        setBuyerName(st.buyer.defaultBuyerNameFallback);
        setRandomizeAddress(st.buyer.randomizeAddress);
        setBuildingNo(st.buyer.defaultBuildingNumber);
        setLines((prev) =>
          prev.map((l) => ({
            ...l,
            taxType: st.invoice.defaultTaxType,
            taxSubtype: st.invoice.defaultTaxSubtype,
            taxRate: st.invoice.defaultTaxRate,
            unitType: st.invoice.defaultUnitType,
          }))
        );
      }
      if (c.ok) setCatalog(c.items);
      if (t.ok) setTemplates(t.templates);
    });
  }, []);

  function applyTemplate(tplId: string) {
    setSelectedTpl(tplId);
    const tpl = templates.find((x) => x.id === tplId);
    if (!tpl) return;
    const cfg = tpl.config || {};
    if (cfg.buyerType === "P" || cfg.buyerType === "B" || cfg.buyerType === "F") setBuyerType(cfg.buyerType);
    if (typeof cfg.randomizeAddress === "boolean") setRandomizeAddress(cfg.randomizeAddress);
    if (typeof cfg.activityCode === "string") setActivityCode(cfg.activityCode);
    if (typeof cfg.taxRate === "number" || typeof cfg.taxType === "string") {
      setLines((prev) =>
        prev.map((l) => ({
          ...l,
          taxType: (cfg.taxType as string) || l.taxType,
          taxSubtype: (cfg.taxSubtype as string) || l.taxSubtype,
          taxRate: typeof cfg.taxRate === "number" ? cfg.taxRate : l.taxRate,
        }))
      );
    }
  }

  async function pickRandomAddr() {
    const res = await fetch("/api/addresses?random=1");
    const d = await res.json();
    if (d.ok && d.address) {
      setGovernorate(d.address.governorate);
      setCity(d.address.city);
      setStreet(d.address.street);
      setBuildingNo(d.address.buildingNo);
      setSmartMsg(`تم السحب العشوائي: ${d.address.governorate} / ${d.address.city}`);
      setRandomizeAddress(false);
    }
  }

  const govCities = useMemo(() => ETA_EGYPT_ADDRESSES[governorate] || [], [governorate]);
  const smartSuggestions = useMemo(
    () => (smartAddrQuery.trim() ? searchEtaAddresses(smartAddrQuery, null, 8) : []),
    [smartAddrQuery]
  );

  function applyExactAddress(gov: string, exactCity: string) {
    setGovernorate(gov);
    setCity(exactCity);
    const streetRule = settings?.buyer.streetRule || "same_as_city";
    setStreet(
      streetRule === "fixed"
        ? settings?.buyer.fixedStreetText || exactCity
        : streetRule === "city_with_prefix"
          ? `شارع ${exactCity}`
          : exactCity
    );
    setSmartMsg(`مطابق لقائمة ETA: ${gov} ← ${exactCity}`);
    setSmartAddrQuery("");
    setRandomizeAddress(false);
  }

  function runSmartResolve() {
    const res = resolveEtaAddress("", smartAddrQuery.trim() || city);
    if (res.matched) {
      applyExactAddress(res.governorate, res.city);
    } else {
      setSmartMsg(`لم يتم العثور على تطابق لـ "${smartAddrQuery}" — اختر من القائمة الرسمية.`);
    }
  }

  function addLine() {
    setLines((prev) => [
      ...prev,
      {
        key: `l${Date.now()}`,
        codeType: settings?.invoice.defaultCodeType || "EGS",
        itemSuffix: "",
        description: "",
        unitType: settings?.invoice.defaultUnitType || "EA",
        quantity: 1,
        unitPrice: 0,
        discountRate: 0,
        taxType: settings?.invoice.defaultTaxType || "T1",
        taxSubtype: settings?.invoice.defaultTaxSubtype || "V009",
        taxRate: settings?.invoice.defaultTaxRate ?? 14,
      },
    ]);
  }

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function selectCatalogItem(key: string, suffix: string) {
    const match = catalog.find(
      (c) => c.code_suffix.toLowerCase() === suffix.toLowerCase() || c.full_code.toLowerCase() === suffix.toLowerCase()
    );
    if (match) {
      updateLine(key, {
        catalogItemId: match.id,
        codeType: match.code_type,
        itemSuffix: match.code_suffix,
        description: match.name,
        unitType: match.unit_type,
        unitPrice: Number(match.default_price) > 0 ? Number(match.default_price) : undefined,
        taxType: match.tax_type,
        taxSubtype: match.tax_subtype,
        taxRate: Number(match.tax_rate),
      });
    } else {
      updateLine(key, { itemSuffix: suffix, catalogItemId: null });
    }
  }

  const totals = useMemo(() => {
    let sub = 0;
    let disc = 0;
    let tax = 0;
    let grand = 0;
    for (const l of lines) {
      const sales = (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0);
      const d = (sales * (Number(l.discountRate) || 0)) / 100;
      const net = sales - d;
      const t = (net * (Number(l.taxRate) || 0)) / 100;
      sub += sales;
      disc += d;
      tax += t;
      grand += net + t;
    }
    return { sub, disc, tax, grand };
  }, [lines]);

  const limitWarning = useMemo(() => {
    if (!settings || buyerType !== "P" || settings.invoice.enforceNationalIdLimits === "off") return "";
    const nid = buyerNationalId.trim();
    if (!nid && totals.grand > settings.invoice.maxWithoutNationalId) {
      return `تنبيه: الإجمالي يتجاوز حد ${settings.invoice.maxWithoutNationalId.toLocaleString()} ج.م لشخص بدون رقم قومي.`;
    }
    if (nid && totals.grand > settings.invoice.maxWithNationalId) {
      return `تنبيه: الإجمالي يتجاوز حد ${settings.invoice.maxWithNationalId.toLocaleString()} ج.م لشخص برقم قومي.`;
    }
    return "";
  }, [settings, buyerType, buyerNationalId, totals.grand]);

  async function submit(action: "draft" | "dry_run" | "queue") {
    setErrors([]);
    setWarnings([]);
    setSaving(true);
    try {
      const res = await fetch("/api/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          internalId: internalId.trim() || null,
          issueDate: issueDate || null,
          issueMode: issueDate ? "manual" : "auto",
          activityCode,
          buyerType,
          buyerName,
          buyerNationalId: buyerType === "P" ? buyerNationalId.trim() || null : null,
          buyerTaxRegNo: buyerType === "B" ? buyerTaxRegNo.trim() || null : null,
          randomizeAddress,
          buyerGovernorate: governorate,
          buyerCity: city,
          buyerStreet: street,
          buyerBuildingNo: buildingNo,
          notes,
          templateId: selectedTpl || null,
          action,
          lines: lines.map((l) => ({
            catalogItemId: l.catalogItemId,
            codeType: l.codeType,
            itemSuffix: l.itemSuffix,
            description: l.description,
            unitType: l.unitType,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discountRate: l.discountRate,
            taxType: l.taxType,
            taxSubtype: l.taxSubtype,
            taxRate: l.taxRate,
          })),
        }),
      });
      const d = await res.json();
      if (!res.ok || !d.ok) {
        setErrors(d.errors || [d.error || "تعذر حفظ الفاتورة."]);
        setWarnings(d.warnings || []);
        return;
      }
      router.push("/invoices");
    } catch {
      setErrors(["تعذر الاتصال بالسيرفر."]);
    } finally {
      setSaving(false);
    }
  }

  const egsPrefix = settings?.invoice.egsPrefix || "EG-500729743-";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">إنشاء فاتورة جديدة</h1>
          <p className="text-sm text-slate-500">
            البادئة المعتمدة: <span className="font-mono font-semibold text-slate-700">{egsPrefix}</span> • نسخة الوثيقة v{settings?.invoice.documentVersion || "1.0"}
          </p>
        </div>
        {templates.length > 0 && (
          <select
            value={selectedTpl}
            onChange={(e) => applyTemplate(e.target.value)}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
          >
            <option value="">تطبيق قالب Workflow...</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        )}
      </div>

      {(errors.length > 0 || warnings.length > 0 || limitWarning) && (
        <div className="space-y-2">
          {errors.length > 0 && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs space-y-1">
              {errors.map((e, i) => <div key={i} className="flex items-center gap-1.5"><AlertCircle className="w-3.5 h-3.5 shrink-0" />{e}</div>)}
            </div>
          )}
          {(limitWarning || warnings.length > 0) && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs space-y-1">
              {limitWarning && <div>{limitWarning}</div>}
              {warnings.map((w, i) => <div key={i}>{w}</div>)}
            </div>
          )}
        </div>
      )}

      {/* Step 1: Basic Info */}
      <div className="card p-5 space-y-4">
        <h2 className="text-sm font-bold text-slate-900">1. معلومات أساسية</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">الرقم الداخلي (اتركه فارغاً للتوليد التلقائي)</label>
            <input value={internalId} onChange={(e) => setInternalId(e.target.value)} placeholder="Auto" dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">تاريخ الإصدار (اختياري / تلقائي)</label>
            <input type="datetime-local" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">كود النشاط الضريبي</label>
            <select value={activityCode} onChange={(e) => setActivityCode(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
              {(settings?.company.activityCodes || [{ code: "4520", nameAr: "صيانة وإصلاح المركبات", nameEn: "", isPrimary: false, isActive: true }]).filter((a) => a.isActive).map((a) => (
                <option key={a.code} value={a.code}>{a.code} — {a.nameAr}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Step 2: Buyer & Address */}
      <div className="card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">2. بيانات المشتري والعنوان</h2>
          <div className="flex items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-slate-700">
              <input type="checkbox" checked={randomizeAddress} onChange={(e) => setRandomizeAddress(e.target.checked)} className="rounded" />
              توليد عنوان عشوائي عند الحفظ
            </label>
            <button type="button" onClick={pickRandomAddr} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 font-semibold">
              <Shuffle className="w-3.5 h-3.5 text-emerald-600" />
              سحب عشوائي الآن
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">نوع المشتري</label>
            <select value={buyerType} onChange={(e) => setBuyerType(e.target.value as BuyerType)} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
              <option value="P">شخص (P)</option>
              <option value="B">أعمال (B)</option>
              <option value="F">أجنبي (F)</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">اسم المشتري *</label>
            <input value={buyerName} onChange={(e) => setBuyerName(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
          </div>
          {buyerType === "P" ? (
            <div>
              <label className="block font-semibold text-slate-600 mb-1">الرقم القومي (14 رقم — مطلوب فوق {settings?.invoice.maxWithoutNationalId?.toLocaleString() || "25,000"})</label>
              <input value={buyerNationalId} onChange={(e) => setBuyerNationalId(e.target.value)} dir="ltr" maxLength={14} placeholder="اختياري تحت الحد" className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" />
            </div>
          ) : (
            <div>
              <label className="block font-semibold text-slate-600 mb-1">رقم التسجيل الضريبي (9 أرقام)</label>
              <input value={buyerTaxRegNo} onChange={(e) => setBuyerTaxRegNo(e.target.value)} dir="ltr" maxLength={9} className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" />
            </div>
          )}
        </div>

        {!randomizeAddress && (
          <div className="space-y-3 text-xs pt-3 border-t border-slate-100">
            {/* Smart quick finder */}
            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-bold text-emerald-900 flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5" />
                  بحث ذكي عن أي منطقة أو مدينة (حتى لو مش عارف هي قسم ولا مركز!)
                </label>
                {smartMsg && (
                  <span className="text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {smartMsg}
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  value={smartAddrQuery}
                  onChange={(e) => setSmartAddrQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      runSmartResolve();
                    }
                  }}
                  placeholder='اكتب مثلاً: الدقي، 6 أكتوبر، مدينة نصر، شبين الكوم، طنطا، الغردقة، الأقصر...'
                  className="flex-1 px-3 py-2 rounded-xl border border-emerald-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <button
                  type="button"
                  onClick={runSmartResolve}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700"
                >
                  مطابقة تلقائية
                </button>
              </div>
              {smartSuggestions.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {smartSuggestions.map((s) => (
                    <button
                      type="button"
                      key={`${s.governorate}-${s.city}`}
                      onClick={() => applyExactAddress(s.governorate, s.city)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-emerald-200 hover:bg-emerald-100 text-[11px] font-semibold text-slate-800"
                    >
                      {s.governorate} — <span className="text-emerald-700">{s.city}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">المحافظة (قائمة ETA الرسمية — 27)</label>
                <select
                  value={governorate}
                  onChange={(e) => {
                    const g = e.target.value;
                    setGovernorate(g);
                    const firstCity = ETA_EGYPT_ADDRESSES[g]?.[0] || "";
                    setCity(firstCity);
                    if ((settings?.buyer.streetRule || "same_as_city") === "same_as_city") {
                      setStreet(firstCity);
                    }
                    setSmartMsg(`قيمة ETA: ${g} / ${firstCity}`);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  {ETA_GOVERNORATES.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">المدينة / القسم / المركز ({govCities.length} خيار)</label>
                <select
                  value={city}
                  onChange={(e) => {
                    const c = e.target.value;
                    setCity(c);
                    if ((settings?.buyer.streetRule || "same_as_city") === "same_as_city") {
                      setStreet(c);
                    }
                    setSmartMsg(`قيمة ETA: ${governorate} / ${c}`);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  {govCities.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">اسم الشارع (مطابق للقسم/المدينة)</label>
                <input value={street} onChange={(e) => setStreet(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">رقم المبنى</label>
                <input value={buildingNo} onChange={(e) => setBuildingNo(e.target.value)} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Step 3: Lines */}
      <div className="card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">3. البنود والأصناف</h2>
          <button type="button" onClick={addLine} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800">
            <Plus className="w-3.5 h-3.5" />
            إضافة بند
          </button>
        </div>

        <datalist id="catalog-suffixes">
          {catalog.map((c) => (
            <option key={c.id} value={c.code_suffix}>{c.name}</option>
          ))}
        </datalist>

        <div className="space-y-3">
          {lines.map((l, idx) => (
            <div key={l.key} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-700">بند #{idx + 1}</span>
                {lines.length > 1 && (
                  <button type="button" onClick={() => setLines((p) => p.filter((x) => x.key !== l.key))} className="text-rose-600 hover:text-rose-700 p-1">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-6 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">لاحقة الكود ({egsPrefix}*)</label>
                  <input
                    list="catalog-suffixes"
                    value={l.itemSuffix}
                    onChange={(e) => selectCatalogItem(l.key, e.target.value)}
                    placeholder="DK21"
                    dir="ltr"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-mono"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">الوصف</label>
                  <input
                    value={l.description}
                    onChange={(e) => updateLine(l.key, { description: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">الوحدة</label>
                  <select value={l.unitType} onChange={(e) => updateLine(l.key, { unitType: e.target.value })} className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white">
                    {ETA_UNIT_TYPES.map((u) => <option key={u.code} value={u.code}>{u.code}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">الكمية</label>
                  <input type="number" step="0.01" min="0.01" value={l.quantity} onChange={(e) => updateLine(l.key, { quantity: Number(e.target.value) })} dir="ltr" className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">سعر الوحدة (ج.م)</label>
                  <input type="number" step="0.01" min="0" value={l.unitPrice} onChange={(e) => updateLine(l.key, { unitPrice: Number(e.target.value) })} dir="ltr" className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white" />
                </div>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">خصم %</label>
                  <input type="number" step="0.01" min="0" max="100" value={l.discountRate} onChange={(e) => updateLine(l.key, { discountRate: Number(e.target.value) })} dir="ltr" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">نوع الضريبة</label>
                  <select value={l.taxType} onChange={(e) => updateLine(l.key, { taxType: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
                    {ETA_TAX_TYPES.map((t) => <option key={t.code} value={t.code}>{t.labelAr}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">النوع الفرعي</label>
                  <input value={l.taxSubtype} onChange={(e) => updateLine(l.key, { taxSubtype: e.target.value })} dir="ltr" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">نسبة الضريبة %</label>
                  <input type="number" step="0.01" min="0" max="100" value={l.taxRate} onChange={(e) => updateLine(l.key, { taxRate: Number(e.target.value) })} dir="ltr" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white" />
                </div>
              </div>
            </div>
          ))}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">ملاحظات داخلية</label>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" />
        </div>
      </div>

      {/* Summary & Actions */}
      <div className="card p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-6 text-xs">
          <div><div className="text-slate-500">قبل الضريبة</div><div className="font-bold text-base">{fmtMoney(totals.sub)}</div></div>
          <div><div className="text-slate-500">الخصم</div><div className="font-bold text-base">{fmtMoney(totals.disc)}</div></div>
          <div><div className="text-slate-500">الضريبة</div><div className="font-bold text-base text-emerald-700">{fmtMoney(totals.tax)}</div></div>
          <div><div className="text-slate-500">الإجمالي النهائي</div><div className="font-extrabold text-xl text-slate-900">{fmtMoney(totals.grand)}</div></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={saving} onClick={() => submit("draft")} className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-bold hover:bg-slate-50">
            <Save className="w-4 h-4" />
            حفظ جاهزة
          </button>
          <button type="button" disabled={saving} onClick={() => submit("dry_run")} className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-violet-300 bg-violet-50 text-violet-700 text-xs font-bold hover:bg-violet-100">
            <ShieldCheck className="w-4 h-4" />
            إرسال اختبار Dry-Run
          </button>
          <button type="button" disabled={saving} onClick={() => submit("queue")} className="btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold">
            <Send className="w-4 h-4" />
            حفظ وإرسال للـ Agent
          </button>
        </div>
      </div>
    </div>
  );
}
