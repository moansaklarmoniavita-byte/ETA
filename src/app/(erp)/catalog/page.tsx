"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Search, Trash2, Edit3, X } from "lucide-react";
import { ETA_TAX_TYPES, ETA_UNIT_TYPES } from "@/lib/defaults";
import { fmtMoney } from "@/components/StatusBadge";

interface Item {
  id: string;
  code_type: "EGS" | "GS1";
  code_suffix: string;
  full_code: string;
  name: string;
  category: string;
  unit_type: string;
  default_price: number;
  tax_type: string;
  tax_subtype: string;
  tax_rate: number;
  is_active: boolean;
}

const BLANK = {
  id: undefined as string | undefined,
  codeType: "EGS" as "EGS" | "GS1",
  codeSuffix: "",
  name: "",
  category: "الإطارات",
  unitType: "EA",
  defaultPrice: 0,
  taxType: "T1",
  taxSubtype: "V009",
  taxRate: 14,
  isActive: true,
};

export default function CatalogPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [q, setQ] = useState("");
  const [form, setForm] = useState(BLANK);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/catalog${q ? `?q=${encodeURIComponent(q)}` : ""}`);
    const d = await res.json();
    if (d.ok) setItems(d.items);
  }, [q]);

  useEffect(() => {
    load();
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const method = form.id ? "PUT" : "POST";
    const res = await fetch("/api/catalog", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const d = await res.json();
    if (d.ok) {
      setOpen(false);
      setForm(BLANK);
      setMsg("تم حفظ الصنف بنجاح.");
      load();
    } else {
      setMsg(d.error || "تعذر الحفظ.");
    }
  }

  async function del(id: string) {
    if (!confirm("تأكيد حذف الصنف؟")) return;
    await fetch(`/api/catalog?id=${id}`, { method: "DELETE" });
    load();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">كتالوج الأصناف (EGS / GS1)</h1>
          <p className="text-sm text-slate-500">الأصناف المحفوظة تلقائياً من بوابة الضرائب + إضافة وتعديل الأسعار الافتراضية والضرائب</p>
        </div>
        <button onClick={() => { setForm(BLANK); setOpen(true); }} className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold">
          <Plus className="w-4 h-4" />
          إضافة صنف
        </button>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="card p-4">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث بالكود مثل DK21 أو الاسم..." className="w-full ps-9 pe-3 py-2 rounded-xl border border-slate-200 text-sm" />
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="p-3 text-start">اللاحقة</th>
                <th className="p-3 text-start">الكود الكامل</th>
                <th className="p-3 text-start">الاسم</th>
                <th className="p-3 text-start">الفئة</th>
                <th className="p-3 text-start">الوحدة</th>
                <th className="p-3 text-start">السعر الافتراضي</th>
                <th className="p-3 text-start">الضريبة</th>
                <th className="p-3 text-start">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((it) => (
                <tr key={it.id} className="hover:bg-slate-50">
                  <td className="p-3 font-mono font-bold text-emerald-700">{it.code_suffix}</td>
                  <td className="p-3 font-mono text-slate-500">{it.full_code}</td>
                  <td className="p-3 font-semibold">{it.name}</td>
                  <td className="p-3 text-slate-600">{it.category}</td>
                  <td className="p-3">{it.unit_type}</td>
                  <td className="p-3">{fmtMoney(it.default_price)}</td>
                  <td className="p-3">{it.tax_type} / {it.tax_subtype} ({it.tax_rate}%)</td>
                  <td className="p-3">
                    <div className="flex gap-1">
                      <button
                        onClick={() => {
                          setForm({
                            id: it.id,
                            codeType: it.code_type,
                            codeSuffix: it.code_suffix,
                            name: it.name,
                            category: it.category,
                            unitType: it.unit_type,
                            defaultPrice: Number(it.default_price),
                            taxType: it.tax_type,
                            taxSubtype: it.tax_subtype,
                            taxRate: Number(it.tax_rate),
                            isActive: it.is_active,
                          });
                          setOpen(true);
                        }}
                        className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-700"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button onClick={() => del(it.id)} className="p-1.5 rounded-lg hover:bg-rose-100 text-rose-600">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form onSubmit={save} className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">{form.id ? "تعديل صنف" : "إضافة صنف جديد"}</h2>
              <button type="button" onClick={() => setOpen(false)}><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">النوع</label>
                <select value={form.codeType} onChange={(e) => setForm({ ...form, codeType: e.target.value as "EGS" | "GS1" })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
                  <option value="EGS">EGS</option>
                  <option value="GS1">GS1</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">لاحقة الكود *</label>
                <input required value={form.codeSuffix} onChange={(e) => setForm({ ...form, codeSuffix: e.target.value })} placeholder="DK21" dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold mb-1">اسم الصنف *</label>
                <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="block font-semibold mb-1">الفئة</label>
                <input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="block font-semibold mb-1">الوحدة</label>
                <select value={form.unitType} onChange={(e) => setForm({ ...form, unitType: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
                  {ETA_UNIT_TYPES.map((u) => <option key={u.code} value={u.code}>{u.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">السعر الافتراضي</label>
                <input type="number" step="0.01" min="0" value={form.defaultPrice} onChange={(e) => setForm({ ...form, defaultPrice: Number(e.target.value) })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="block font-semibold mb-1">نوع الضريبة</label>
                <select value={form.taxType} onChange={(e) => setForm({ ...form, taxType: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
                  {ETA_TAX_TYPES.map((t) => <option key={t.code} value={t.code}>{t.labelAr}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">النوع الفرعي للضريبة</label>
                <input value={form.taxSubtype} onChange={(e) => setForm({ ...form, taxSubtype: e.target.value })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">نسبة الضريبة %</label>
                <input type="number" step="0.01" min="0" max="100" value={form.taxRate} onChange={(e) => setForm({ ...form, taxRate: Number(e.target.value) })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOpen(false)} className="px-4 py-2 rounded-xl border border-slate-200">إلغاء</button>
              <button type="submit" className="btn-primary px-5 py-2 rounded-xl font-bold">حفظ</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
