"use client";

import React, { useEffect, useState } from "react";
import { Download, FileSpreadsheet, Link2, RefreshCw, Trash2, UploadCloud, CheckCircle2, AlertTriangle } from "lucide-react";
import { fmtDate } from "@/components/StatusBadge";

interface Mapping {
  invoiceGroup: string;
  buyerType: string;
  buyerName: string;
  nationalId: string;
  taxRegNo: string;
  governorate: string;
  city: string;
  itemCode: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountRate: string;
  taxRate: string;
  issueDate: string;
  issueTime: string;
  notes: string;
}

const MAPPING_FIELDS: Array<{ key: keyof Mapping; label: string; aliases: string[] }> = [
  { key: "invoiceGroup", label: "مجموعة الفاتورة (للصفوف الرأسية فقط)", aliases: ["invoice_group", "group", "invoice", "فاتورة", "رقم الفاتورة"] },
  { key: "buyerType", label: "نوع المشتري (P/B/F)", aliases: ["buyer_type", "type", "نوع المشتري", "النوع"] },
  { key: "buyerName", label: "اسم المشتري / الشخص", aliases: ["buyer_name", "name", "customer", "اسم الشخص", "اسم المشتري", "اسم", "العميل"] },
  { key: "nationalId", label: "الرقم القومي", aliases: ["national_id", "nid", "الرقم القومي"] },
  { key: "taxRegNo", label: "رقم التسجيل الضريبي (للأعمال)", aliases: ["tax_reg_no", "tax_id", "رقم التسجيل"] },
  { key: "governorate", label: "المحافظة (مطابقة ذكية مع ETA)", aliases: ["governorate", "governate", "gov", "المحافظة", "محافظة"] },
  { key: "city", label: "المدينة / القسم / المركز (مطابقة ذكية)", aliases: ["city", "region", "district", "المدينة", "القسم", "المركز"] },
  { key: "itemCode", label: "كود الصنف (مثلاً DK21) *", aliases: ["item_code", "code", "sku", "كود المنتج", "كود", "الكود"] },
  { key: "description", label: "وصف الصنف", aliases: ["description", "desc", "item_name", "وصف الصنف", "الوصف", "الصنف", "صنف"] },
  { key: "quantity", label: "الكمية *", aliases: ["quantity", "qty", "الكمية", "كمية"] },
  { key: "unitPrice", label: "سعر الوحدة *", aliases: ["unit_price", "price", "السعر", "سعر"] },
  { key: "discountRate", label: "الخصم %", aliases: ["discount_rate", "discount", "الخصم", "خصم"] },
  { key: "taxRate", label: "نسبة الضريبة %", aliases: ["tax_rate", "vat", "الضريبة", "ضريبة"] },
  { key: "issueDate", label: "تاريخ الإصدار (اختياري)", aliases: ["issue_date", "date", "التاريخ", "تاريخ"] },
  { key: "issueTime", label: "وقت الإصدار (اختياري — بتوقيت القاهرة)", aliases: ["issue_time", "time", "الوقت", "وقت"] },
  { key: "notes", label: "ملاحظات", aliases: ["notes", "note", "ملاحظات"] },
];

const EMPTY_MAPPING: Mapping = {
  invoiceGroup: "",
  buyerType: "",
  buyerName: "",
  nationalId: "",
  taxRegNo: "",
  governorate: "",
  city: "",
  itemCode: "",
  description: "",
  quantity: "",
  unitPrice: "",
  discountRate: "",
  taxRate: "",
  issueDate: "",
  issueTime: "",
  notes: "",
};

function autoMap(headers: string[]): Mapping {
  const m = { ...EMPTY_MAPPING };
  const isNonRateTaxHeader = (low: string) =>
    /ضريب\S*\s*\d+\s*%|قبل\s+الضريب|شامل\s+الضريب|بعد\s+الضريب|اجمالي|إجمالي|مبلغ|قيمه|قيمة/.test(low);
  for (const field of MAPPING_FIELDS) {
    const exact = headers.find((h) => {
      const low = h.toLowerCase().trim();
      return field.aliases.some((a) => low === a.toLowerCase());
    });
    const found =
      exact ||
      headers.find((h) => {
        const low = h.toLowerCase().trim();
        if (field.key === "taxRate" && isNonRateTaxHeader(low)) return false;
        return field.aliases.some((a) => low.includes(a.toLowerCase()));
      });
    if (found) m[field.key] = found;
  }
  return m;
}

function detectMultiItemSlots(headers: string[]): number[] {
  const re = /^(?:كود(?:\s+المنتج|\s+الصنف)?|الكود|item[\s_]*code|itemcode|sku|code)\s*(\d+)$/i;
  const slots = new Set<number>();
  for (const h of headers) {
    const m = h.trim().replace(/\s+/g, " ").match(re);
    if (m) slots.add(Number(m[1]));
  }
  return slots.size >= 2 ? Array.from(slots).sort((a, b) => a - b) : [];
}

interface SheetSource {
  id: string;
  name: string;
  sheet_url: string;
  sheet_gid: string;
  column_mapping: Mapping;
  last_synced_at: string | null;
  last_row_count: number;
  last_status: string;
}

interface ImportBatch {
  id: string;
  source_type: string;
  source_name: string;
  total_invoices: number;
  valid_count: number;
  error_count: number;
  created_at: string;
}

export default function ImportsPage() {
  const [tab, setTab] = useState<"excel" | "sheets">("excel");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [fileName, setFileName] = useState("");
  const [sourceType, setSourceType] = useState<"excel" | "google_sheet">("excel");
  const [mapping, setMapping] = useState<Mapping>(EMPTY_MAPPING);
  const [commitAction, setCommitAction] = useState<"draft" | "dry_run" | "queue">("draft");
  const [defaultBuyerType, setDefaultBuyerType] = useState<"P" | "B" | "F">("P");
  const [randomizeAddress, setRandomizeAddress] = useState(true);

  const [sheetName, setSheetName] = useState("");
  const [sheetUrl, setSheetUrl] = useState("");
  const [sheetGid, setSheetGid] = useState("0");
  const [sources, setSources] = useState<SheetSource[]>([]);
  const [batches, setBatches] = useState<ImportBatch[]>([]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<{
    validCount: number;
    errorCount: number;
    results: Array<{ group: string; ok: boolean; internalId?: string; errors?: string[] }>;
  } | null>(null);

  async function loadMeta() {
    const res = await fetch("/api/imports/google-sheets");
    const d = await res.json();
    if (d.ok) {
      setSources(d.sources || []);
      setBatches(d.batches || []);
    }
  }

  useEffect(() => {
    loadMeta();
  }, []);

  async function handleFileUpload(file: File) {
    setError("");
    setSummary(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/imports/excel", { method: "POST", body: fd });
      const d = await res.json();
      if (!res.ok || !d.ok) {
        setError(d.error || "تعذر قراءة الملف.");
        return;
      }
      setSourceType("excel");
      setFileName(d.fileName);
      setHeaders(d.headers);
      setRows(d.rows);
      const mapped = autoMap(d.headers);
      setMapping(mapped);
      if (mapped.governorate || mapped.city) setRandomizeAddress(false);
    } catch {
      setError("خطأ أثناء رفع الملف.");
    } finally {
      setBusy(false);
    }
  }

  async function fetchGoogleSheet(urlToFetch: string, gidToFetch: string, saveIt = false) {
    setError("");
    setSummary(null);
    setBusy(true);
    try {
      const res = await fetch("/api/imports/google-sheets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: saveIt ? "save" : "preview",
          name: sheetName.trim() || undefined,
          sheetUrl: urlToFetch,
          sheetGid: gidToFetch || "0",
          columnMapping: mapping,
        }),
      });
      const d = await res.json();
      if (!res.ok || !d.ok) {
        setError(d.error || "تعذر قراءة Google Sheet.");
        return;
      }
      setSourceType("google_sheet");
      setFileName(sheetName.trim() || `Google Sheet ${d.sheetId.slice(0, 8)}`);
      setHeaders(d.headers);
      setRows(d.rows);
      const mapped = autoMap(d.headers);
      setMapping(mapped);
      if (mapped.governorate || mapped.city) setRandomizeAddress(false);
      if (saveIt) await loadMeta();
    } catch {
      setError("خطأ في الاتصال.");
    } finally {
      setBusy(false);
    }
  }

  async function commitBatch() {
    if (!rows.length) return;
    const hasMulti = detectMultiItemSlots(headers).length >= 2;
    if (!hasMulti && (!mapping.itemCode || !mapping.unitPrice)) {
      setError("يرجى ربط عمود كود الصنف وعمود السعر على الأقل.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/imports/excel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType,
          sourceName: fileName,
          fileName: sourceType === "excel" ? fileName : undefined,
          mapping,
          rows,
          action: commitAction,
          randomizeAddress,
          defaultBuyerType,
        }),
      });
      const d = await res.json();
      if (!res.ok || !d.ok) {
        setError(d.error || "تعذر استيراد الدفعة.");
        return;
      }
      setSummary({ validCount: d.validCount, errorCount: d.errorCount, results: d.results || [] });
      await loadMeta();
    } catch {
      setError("خطأ أثناء حفظ الدفعة.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteSource(id: string) {
    await fetch(`/api/imports/google-sheets?id=${id}`, { method: "DELETE" });
    loadMeta();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">استيراد البيانات (Excel & Google Sheets)</h1>
          <p className="text-sm text-slate-500">ارفع ملف Excel/CSV أو الصق رابط Google Sheet مع ربط الأعمدة وتجميع الفواتير متعددة البنود</p>
        </div>
        <a
          href="/api/invoices/template"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold hover:bg-slate-50"
        >
          <Download className="w-4 h-4 text-emerald-600" />
          تحميل قالب Excel جاهز
        </a>
      </div>

      {/* Tabs */}
      <div className="inline-flex p-1 rounded-xl bg-slate-200/70 gap-1">
        <button
          onClick={() => setTab("excel")}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold ${tab === "excel" ? "bg-white shadow text-slate-900" : "text-slate-600"}`}
        >
          <FileSpreadsheet className="w-4 h-4" />
          رفع ملف Excel / CSV
        </button>
        <button
          onClick={() => setTab("sheets")}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold ${tab === "sheets" ? "bg-white shadow text-slate-900" : "text-slate-600"}`}
        >
          <Link2 className="w-4 h-4" />
          ربط Google Sheet
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {tab === "excel" ? (
        <label className="card p-10 border-2 border-dashed border-slate-300 hover:border-emerald-500 transition-colors cursor-pointer flex flex-col items-center justify-center text-center gap-2">
          <UploadCloud className="w-10 h-10 text-emerald-600" />
          <div className="text-sm font-bold text-slate-800">اضغط لاختيار ملف .xlsx أو .xls أو .csv</div>
          <div className="text-xs text-slate-500">الحد الأقصى 5 ميجابايت / 1000 صف</div>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFileUpload(f);
            }}
          />
        </label>
      ) : (
        <div className="card p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">اسم الربط (اختياري)</label>
              <input value={sheetName} onChange={(e) => setSheetName(e.target.value)} placeholder="مبيعات ديسمبر" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-600 mb-1">رابط Google Sheet (Anyone with link can view)</label>
              <input value={sheetUrl} onChange={(e) => setSheetUrl(e.target.value)} dir="ltr" placeholder="https://docs.google.com/spreadsheets/d/..." className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">GID الورقة (اختياري)</label>
              <input value={sheetGid} onChange={(e) => setSheetGid(e.target.value)} dir="ltr" placeholder="0" className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button disabled={busy || !sheetUrl} onClick={() => fetchGoogleSheet(sheetUrl, sheetGid, false)} className="btn-primary px-4 py-2 rounded-xl text-xs font-bold">
              {busy ? "جاري الجلب..." : "قراءة ومعاينة الشيت"}
            </button>
            <button disabled={busy || !sheetUrl} onClick={() => fetchGoogleSheet(sheetUrl, sheetGid, true)} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold hover:bg-slate-50">
              قراءة وحفظ الرابط للمزامنة الدائمة
            </button>
          </div>

          {sources.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="text-xs font-bold text-slate-700">الروابط المحفوظة</div>
              {sources.map((s) => (
                <div key={s.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold">{s.name}</div>
                    <div className="text-[11px] text-slate-500 font-mono truncate max-w-md">{s.sheet_url}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-500">{s.last_row_count} صف • {fmtDate(s.last_synced_at)}</span>
                    <button onClick={() => fetchGoogleSheet(s.sheet_url, s.sheet_gid, false)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold">
                      <RefreshCw className="w-3 h-3" />
                      مزامنة
                    </button>
                    <button onClick={() => deleteSource(s.id)} className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Column Mapping & Preview */}
      {rows.length > 0 && (
        <div className="card p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold">ربط الأعمدة — {fileName}</h2>
              <p className="text-xs text-slate-500">تم العثور على {rows.length} صف و{headers.length} عمود</p>
              {detectMultiItemSlots(headers).length >= 2 && (
                <p className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  تم اكتشاف أعمدة منتجات متعددة في الصف الواحد ({detectMultiItemSlots(headers).join("، ")}) — سيتم دمج كل المنتجات غير الفارغة في نفس الفاتورة تلقائياً!
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 font-medium">
                <input type="checkbox" checked={randomizeAddress} onChange={(e) => setRandomizeAddress(e.target.checked)} />
                عناوين مصرية عشوائية
              </label>
              <select value={defaultBuyerType} onChange={(e) => setDefaultBuyerType(e.target.value as "P" | "B" | "F")} className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold" title="نوع المشتري الافتراضي لو الشيت مفيهوش عمود نوع المشتري">
                <option value="P">شخص (Person - P)</option>
                <option value="B">أعمال (Business - B)</option>
                <option value="F">أجنبي (Foreign - F)</option>
              </select>
              <select value={commitAction} onChange={(e) => setCommitAction(e.target.value as "draft" | "dry_run" | "queue")} className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold">
                <option value="draft">حفظ كفواتير جاهزة</option>
                <option value="dry_run">حفظ وإرسال لاختبار Dry-Run</option>
                <option value="queue">حفظ وإرسال مباشر للـ Agent</option>
              </select>
              <button disabled={busy} onClick={commitBatch} className="btn-primary px-4 py-2 rounded-xl text-xs font-bold">
                {busy ? "جاري الاستيراد..." : "تنفيذ الاستيراد"}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {MAPPING_FIELDS.map((f) => (
              <div key={f.key}>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">{f.label}</label>
                <select
                  value={mapping[f.key]}
                  onChange={(e) => setMapping((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">— غير مربوط —</option>
                  {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>{headers.map((h) => <th key={h} className="p-2 text-start font-semibold whitespace-nowrap">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice(0, 10).map((r, i) => (
                  <tr key={i}>
                    {headers.map((h) => <td key={h} className="p-2 whitespace-nowrap">{String(r[h] ?? "")}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > 10 && <div className="text-[11px] text-slate-500">يتم عرض أول 10 صفوف من أصل {rows.length}.</div>}
        </div>
      )}

      {summary && (
        <div className="card p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-emerald-700">
            <CheckCircle2 className="w-5 h-5" />
            نتيجة الاستيراد: {summary.validCount} فاتورة ناجحة • {summary.errorCount} خطأ
          </div>
          <div className="space-y-1 text-xs max-h-48 overflow-y-auto">
            {summary.results.map((r, i) => (
              <div key={i} className={`p-2 rounded-lg ${r.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>
                <b>{r.group}:</b> {r.ok ? `تم إنشاء ${r.internalId}` : r.errors?.join(" | ")}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Batch History */}
      <div className="card p-5">
        <h2 className="text-sm font-bold mb-3">سجل دفعات الاستيراد</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 text-start">المصدر</th>
                <th className="py-2 text-start">النوع</th>
                <th className="py-2 text-start">إجمالي الفواتير</th>
                <th className="py-2 text-start">ناجح</th>
                <th className="py-2 text-start">أخطاء</th>
                <th className="py-2 text-start">التاريخ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!batches.length ? (
                <tr><td colSpan={6} className="py-6 text-center text-slate-400">لا توجد دفعات مستوردة بعد.</td></tr>
              ) : (
                batches.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2 font-semibold">{b.source_name}</td>
                    <td className="py-2">{b.source_type}</td>
                    <td className="py-2">{b.total_invoices}</td>
                    <td className="py-2 text-emerald-700 font-bold">{b.valid_count}</td>
                    <td className="py-2 text-rose-600 font-bold">{b.error_count}</td>
                    <td className="py-2 text-slate-500">{fmtDate(b.created_at)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
