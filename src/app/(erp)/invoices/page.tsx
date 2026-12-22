"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Code2, Download, Play, PlusCircle, RefreshCw, Search, Trash2, X, XCircle } from "lucide-react";
import { StatusBadge, fmtDate, fmtMoney } from "@/components/StatusBadge";

interface InvoiceRow {
  id: string;
  internal_id: string;
  document_version: string;
  invoice_subtype: string;
  issue_date: string;
  buyer_type: string;
  buyer_name: string;
  buyer_national_id: string | null;
  buyer_governorate: string;
  buyer_city: string;
  subtotal: number;
  tax_total: number;
  grand_total: number;
  status: string;
  eta_uuid: string | null;
  eta_errors: string[] | null;
  line_count: number;
  created_at: string;
}

export default function InvoicesPage() {
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState<"all" | "50" | "100" | "200">("all");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<{
    invoice: InvoiceRow & { eta_payload: Record<string, unknown>; buyer_street: string; buyer_building_no: string; notes: string | null };
    lines: Array<{ id: string; line_no: number; item_code: string; description: string; quantity: number; unit_price: number; tax_type: string; tax_rate: number; tax_amount: number; total_amount: number }>;
  } | null>(null);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      if (status !== "all") sp.set("status", status);
      if (q.trim()) sp.set("q", q.trim());
      sp.set("limit", pageSize);
      if (pageSize !== "all") sp.set("page", String(page));
      const res = await fetch(`/api/invoices?${sp.toString()}`);
      const d = await res.json();
      if (d.ok) {
        setInvoices(d.invoices);
        setTotal(typeof d.total === "number" ? d.total : d.invoices.length);
        setTotalPages(typeof d.totalPages === "number" ? d.totalPages : 1);
      }
    } finally {
      setLoading(false);
    }
  }, [q, status, pageSize, page]);

  useEffect(() => {
    load();
  }, [load]);

  async function openDetail(id: string) {
    const res = await fetch(`/api/invoices/${id}`);
    const d = await res.json();
    if (d.ok) setSelected({ invoice: d.invoice, lines: d.lines });
  }

  async function runAction(id: string, action: "queue" | "dry_run" | "cancel") {
    const res = await fetch(`/api/invoices/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const d = await res.json();
    setMsg(d.ok ? "تم تنفيذ الإجراء بنجاح." : d.error || "خطأ.");
    await load();
    if (selected?.invoice.id === id) openDetail(id);
  }

  async function removeInvoice(id: string) {
    if (!confirm("تأكيد حذف الفاتورة؟")) return;
    const res = await fetch(`/api/invoices/${id}`, { method: "DELETE" });
    const d = await res.json();
    setMsg(d.ok ? "تم الحذف." : d.error || "تعذر الحذف.");
    if (d.ok) {
      setSelected(null);
      load();
    }
  }

  function exportCsv() {
    const header = ["internal_id", "buyer_type", "buyer_name", "national_id", "governorate", "city", "subtotal", "tax_total", "grand_total", "status", "eta_uuid"];
    const lines = [header.join(",")];
    for (const inv of invoices) {
      lines.push(
        [
          inv.internal_id,
          inv.buyer_type,
          inv.buyer_name,
          inv.buyer_national_id || "",
          inv.buyer_governorate,
          inv.buyer_city,
          inv.subtotal,
          inv.tax_total,
          inv.grand_total,
          inv.status,
          inv.eta_uuid || "",
        ]
          .map((v) => {
            const s = String(v);
            const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
            return `"${safe.replace(/"/g, '""')}"`;
          })
          .join(",")
      );
    }
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "eta-invoices-export.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">إدارة الفواتير</h1>
          <p className="text-sm text-slate-500">عرض الفواتير، معاينة ETA JSON v1.0، وإرسالها لطابور الـ Agent</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={exportCsv} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold hover:bg-slate-50">
            <Download className="w-4 h-4" />
            تصدير CSV
          </button>
          <Link href="/invoices/new" className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold">
            <PlusCircle className="w-4 h-4" />
            فاتورة جديدة
          </Link>
        </div>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="card p-4 flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="بحث بالرقم الداخلي، اسم المشتري، الرقم القومي، أو UUID..."
            className="w-full ps-9 pe-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
        >
          <option value="all">كل الحالات</option>
          <option value="validated">جاهزة</option>
          <option value="queued">في الطابور</option>
          <option value="processing">قيد التنفيذ</option>
          <option value="submitted">تم الإرسال</option>
          <option value="valid">مقبولة (Valid)</option>
          <option value="dry_run">Dry-Run</option>
          <option value="failed">فشل</option>
          <option value="invalid">مرفوضة</option>
          <option value="cancelled">ملغاة</option>
        </select>
        <select
          value={pageSize}
          onChange={(e) => {
            setPageSize(e.target.value as "all" | "50" | "100" | "200");
            setPage(1);
          }}
          className="px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
          title="عدد الفواتير المعروضة"
        >
          <option value="all">عرض الكل</option>
          <option value="50">50 لكل صفحة</option>
          <option value="100">100 لكل صفحة</option>
          <option value="200">200 لكل صفحة</option>
        </select>
        <button onClick={load} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold hover:bg-slate-50">
          <RefreshCw className="w-3.5 h-3.5" />
          تحديث
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 px-1">
        <span>
          {loading
            ? "جاري التحميل..."
            : `عرض ${invoices.length} من أصل ${total} فاتورة${pageSize !== "all" ? ` • صفحة ${page} من ${totalPages}` : ""}`}
        </span>
        {pageSize !== "all" && totalPages > 1 && (
          <div className="flex items-center gap-2">
            <button
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold disabled:opacity-40 hover:bg-slate-50"
            >
              السابق
            </button>
            <button
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold disabled:opacity-40 hover:bg-slate-50"
            >
              التالي
            </button>
          </div>
        )}
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="p-3 text-start font-semibold">الرقم الداخلي</th>
                <th className="p-3 text-start font-semibold">المشتري</th>
                <th className="p-3 text-start font-semibold">العنوان</th>
                <th className="p-3 text-start font-semibold">البنود</th>
                <th className="p-3 text-start font-semibold">الإجمالي</th>
                <th className="p-3 text-start font-semibold">الحالة</th>
                <th className="p-3 text-start font-semibold">UUID</th>
                <th className="p-3 text-start font-semibold">التاريخ</th>
                <th className="p-3 text-start font-semibold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={9} className="p-8 text-center text-slate-400">جاري التحميل...</td></tr>
              ) : !invoices.length ? (
                <tr><td colSpan={9} className="p-8 text-center text-slate-400">لا توجد فواتير مطابقة.</td></tr>
              ) : (
                invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50">
                    <td className="p-3 font-mono font-semibold text-emerald-700">
                      <button onClick={() => openDetail(inv.id)} className="hover:underline">
                        {inv.internal_id}
                      </button>
                    </td>
                    <td className="p-3">
                      <div className="font-semibold">{inv.buyer_name}</div>
                      <div className="text-[11px] text-slate-400">{inv.buyer_type} {inv.buyer_national_id ? `• ${inv.buyer_national_id}` : ""}</div>
                    </td>
                    <td className="p-3 text-slate-600">{inv.buyer_governorate} / {inv.buyer_city}</td>
                    <td className="p-3">{inv.line_count}</td>
                    <td className="p-3 font-bold">{fmtMoney(inv.grand_total)}</td>
                    <td className="p-3"><StatusBadge status={inv.status} /></td>
                    <td className="p-3 font-mono text-[11px] text-slate-500 max-w-[140px] truncate" title={inv.eta_uuid || ""}>
                      {inv.eta_uuid || "—"}
                    </td>
                    <td className="p-3 text-slate-500 whitespace-nowrap">{fmtDate(inv.created_at)}</td>
                    <td className="p-3 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <button onClick={() => openDetail(inv.id)} title="تفاصيل و JSON" className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600">
                          <Code2 className="w-3.5 h-3.5" />
                        </button>
                        {(inv.status === "validated" || inv.status === "failed" || inv.status === "dry_run") && (
                          <button onClick={() => runAction(inv.id, "queue")} title="إرسال للـ Agent" className="p-1.5 rounded-lg hover:bg-emerald-100 text-emerald-700">
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {inv.status !== "submitted" && inv.status !== "valid" && (
                          <button onClick={() => removeInvoice(inv.id)} title="حذف" className="p-1.5 rounded-lg hover:bg-rose-100 text-rose-600">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detail Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold font-mono">{selected.invoice.internal_id}</h2>
                <div className="flex items-center gap-2 mt-1">
                  <StatusBadge status={selected.invoice.status} />
                  {selected.invoice.eta_uuid && (
                    <span className="text-xs font-mono text-emerald-700">UUID: {selected.invoice.eta_uuid}</span>
                  )}
                </div>
              </div>
              <button onClick={() => setSelected(null)} className="p-2 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">المشتري</div>
                  <div className="font-bold mt-1">{selected.invoice.buyer_name} ({selected.invoice.buyer_type})</div>
                  {selected.invoice.buyer_national_id && <div className="font-mono mt-0.5">{selected.invoice.buyer_national_id}</div>}
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">العنوان</div>
                  <div className="font-semibold mt-1">
                    مبنى {selected.invoice.buyer_building_no}، {selected.invoice.buyer_street}، {selected.invoice.buyer_city}، {selected.invoice.buyer_governorate}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="text-emerald-700">الإجمالي</div>
                  <div className="font-bold text-base text-emerald-900 mt-1">{fmtMoney(selected.invoice.grand_total)}</div>
                  <div className="text-emerald-700">الضريبة: {fmtMoney(selected.invoice.tax_total)}</div>
                </div>
              </div>

              <div>
                <h3 className="font-bold text-sm mb-2">البنود</h3>
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="p-2 text-start">#</th>
                        <th className="p-2 text-start">كود الصنف</th>
                        <th className="p-2 text-start">الوصف</th>
                        <th className="p-2 text-start">الكمية</th>
                        <th className="p-2 text-start">السعر</th>
                        <th className="p-2 text-start">الضريبة</th>
                        <th className="p-2 text-start">الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selected.lines.map((l) => (
                        <tr key={l.id}>
                          <td className="p-2">{l.line_no}</td>
                          <td className="p-2 font-mono">{l.item_code}</td>
                          <td className="p-2">{l.description}</td>
                          <td className="p-2">{l.quantity}</td>
                          <td className="p-2">{fmtMoney(l.unit_price)}</td>
                          <td className="p-2">{l.tax_type} {l.tax_rate}% ({fmtMoney(l.tax_amount)})</td>
                          <td className="p-2 font-bold">{fmtMoney(l.total_amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h3 className="font-bold text-sm mb-2">ETA v1.0 JSON Payload (بدون التوقيع)</h3>
                <pre dir="ltr" className="p-4 rounded-xl bg-slate-900 text-emerald-300 overflow-x-auto text-[11px] max-h-72">
                  {JSON.stringify(selected.invoice.eta_payload, null, 2)}
                </pre>
              </div>
            </div>
            <div className="p-4 border-t border-slate-200 flex flex-wrap gap-2 justify-end">
              <button onClick={() => runAction(selected.invoice.id, "dry_run")} className="px-3.5 py-2 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-xs font-semibold">
                اختبار Dry-Run
              </button>
              <button onClick={() => runAction(selected.invoice.id, "queue")} className="btn-primary px-4 py-2 rounded-xl text-xs font-semibold">
                إرسال إلى الـ Agent
              </button>
              {selected.invoice.status !== "cancelled" && selected.invoice.status !== "valid" && (
                <button onClick={() => runAction(selected.invoice.id, "cancel")} className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold">
                  <XCircle className="w-3.5 h-3.5" />
                  إلغاء
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
