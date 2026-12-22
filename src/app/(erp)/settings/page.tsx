"use client";

import React, { useEffect, useState } from "react";
import { Building2, MapPin, Palette, Plus, Save, Shield, Trash2, Users, X, Sliders } from "lucide-react";
import type { ErpSettings, ThemeAccent, UserRole } from "@/lib/types";

interface AddressRow {
  id: string;
  country_code: string;
  governorate: string;
  city: string;
  is_active: boolean;
  use_count: number;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  is_active: boolean;
}

export default function SettingsPage() {
  const [tab, setTab] = useState<"company" | "invoice" | "buyer" | "addresses" | "workflow" | "ui" | "users">("company");
  const [settings, setSettings] = useState<ErpSettings | null>(null);
  const [addresses, setAddresses] = useState<AddressRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [newGov, setNewGov] = useState("");
  const [newCity, setNewCity] = useState("");
  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPass, setNewUserPass] = useState("");
  const [newUserRole, setNewUserRole] = useState<UserRole>("operator");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function loadAll() {
    const [s, a] = await Promise.all([
      fetch("/api/settings").then((r) => r.json()),
      fetch("/api/addresses").then((r) => r.json()),
    ]);
    if (s.ok) setSettings(s.settings);
    if (a.ok) setAddresses(a.addresses);
    const uRes = await fetch("/api/users");
    if (uRes.ok) {
      const u = await uRes.json();
      if (u.ok) setUsers(u.users);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function saveSection<K extends keyof ErpSettings>(section: K, value: ErpSettings[K]) {
    setMsg("");
    setErr("");
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section, value }),
    });
    const d = await res.json();
    if (res.ok && d.ok) {
      setSettings(d.settings);
      setMsg("تم حفظ التخصيصات بنجاح.");
      if (section === "ui") {
        document.documentElement.dataset.accent = d.settings.ui.accentColor;
      }
    } else {
      setErr(d.error || "تعذر الحفظ.");
    }
  }

  async function addAddress(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/addresses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ countryCode: "EG", governorate: newGov, city: newCity }),
    });
    if (res.ok) {
      setNewGov("");
      setNewCity("");
      loadAll();
    }
  }

  async function toggleAddress(id: string, isActive: boolean) {
    await fetch("/api/addresses", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, isActive }),
    });
    loadAll();
  }

  async function deleteAddress(id: string) {
    await fetch(`/api/addresses?id=${id}`, { method: "DELETE" });
    loadAll();
  }

  async function addUser(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newUserName, email: newUserEmail, password: newUserPass, role: newUserRole }),
    });
    const d = await res.json();
    if (res.ok && d.ok) {
      setNewUserName("");
      setNewUserEmail("");
      setNewUserPass("");
      setMsg("تم إنشاء المستخدم بنجاح.");
      loadAll();
    } else {
      setErr(d.error || "تعذر إنشاء المستخدم.");
    }
  }

  if (!settings) {
    return <div className="card p-8 text-center text-sm text-slate-400">جاري تحميل الإعدادات...</div>;
  }

  const tabs = [
    { key: "company", label: "بيانات الشركة والأنشطة", icon: Building2 },
    { key: "invoice", label: "الفواتير والضرائب والحدود", icon: Sliders },
    { key: "buyer", label: "قواعد المشتري والعنوان", icon: Shield },
    { key: "addresses", label: "قائمة المحافظات العشوائية", icon: MapPin },
    { key: "workflow", label: "الـ Workflow وتكامل ETA", icon: Sliders },
    { key: "ui", label: "المظهر والهوية", icon: Palette },
    { key: "users", label: "المستخدمين والصلاحيات", icon: Users },
  ] as const;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">الإعدادات والتخصيص الشامل</h1>
        <p className="text-sm text-slate-500">تعديل كل قاعدة وإعداد افتراضي في النظام والـ Workflow بدون تعديل الكود</p>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex justify-between">
          <span>{msg}</span><button onClick={() => setMsg("")}><X className="w-4 h-4" /></button>
        </div>
      )}
      {err && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex justify-between">
          <span>{err}</span><button onClick={() => setErr("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border ${tab === t.key ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"}`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === "company" && (
        <div className="card p-6 space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div><label className="block font-semibold mb-1">اسم الشركة (عربي)</label><input value={settings.company.nameAr} onChange={(e) => setSettings({ ...settings, company: { ...settings.company, nameAr: e.target.value } })} className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">اسم الشركة (EN)</label><input value={settings.company.nameEn} onChange={(e) => setSettings({ ...settings, company: { ...settings.company, nameEn: e.target.value } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">رقم التسجيل الضريبي</label><input value={settings.company.taxRegistrationNumber} onChange={(e) => setSettings({ ...settings, company: { ...settings.company, taxRegistrationNumber: e.target.value } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" /></div>
            <div><label className="block font-semibold mb-1">رقم الفرع الافتراضي</label><input value={settings.company.defaultBranchId} onChange={(e) => setSettings({ ...settings, company: { ...settings.company, defaultBranchId: e.target.value } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">المحافظة</label><input value={settings.company.governate} onChange={(e) => setSettings({ ...settings, company: { ...settings.company, governate: e.target.value } })} className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">المدينة / المركز</label><input value={settings.company.regionCity} onChange={(e) => setSettings({ ...settings, company: { ...settings.company, regionCity: e.target.value } })} className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">الشارع</label><input value={settings.company.street} onChange={(e) => setSettings({ ...settings, company: { ...settings.company, street: e.target.value } })} className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">كود النشاط الافتراضي</label><input value={settings.company.defaultActivityCode} onChange={(e) => setSettings({ ...settings, company: { ...settings.company, defaultActivityCode: e.target.value } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" /></div>
          </div>
          <button onClick={() => saveSection("company", settings.company)} className="btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl font-bold"><Save className="w-4 h-4" />حفظ بيانات الشركة</button>
        </div>
      )}

      {tab === "invoice" && (
        <div className="card p-6 space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div><label className="block font-semibold mb-1">نسخة الوثيقة</label><select value={settings.invoice.documentVersion} onChange={(e) => setSettings({ ...settings, invoice: { ...settings.invoice, documentVersion: e.target.value as "1.0" | "0.9" } })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"><option value="1.0">v 1.0 (موصى به)</option><option value="0.9">v 0.9</option></select></div>
            <div><label className="block font-semibold mb-1">النوع الفرعي</label><select value={settings.invoice.invoiceSubtype} onChange={(e) => setSettings({ ...settings, invoice: { ...settings.invoice, invoiceSubtype: e.target.value as "simplified" | "default" } })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"><option value="simplified">فاتورة بسيطة</option><option value="default">إفتراضي</option></select></div>
            <div><label className="block font-semibold mb-1">بادئة EGS</label><input value={settings.invoice.egsPrefix} onChange={(e) => setSettings({ ...settings, invoice: { ...settings.invoice, egsPrefix: e.target.value } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" /></div>
            <div><label className="block font-semibold mb-1">نوع الضريبة الافتراضي</label><input value={settings.invoice.defaultTaxType} onChange={(e) => setSettings({ ...settings, invoice: { ...settings.invoice, defaultTaxType: e.target.value } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" /></div>
            <div><label className="block font-semibold mb-1">النوع الفرعي للضريبة</label><input value={settings.invoice.defaultTaxSubtype} onChange={(e) => setSettings({ ...settings, invoice: { ...settings.invoice, defaultTaxSubtype: e.target.value } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" /></div>
            <div><label className="block font-semibold mb-1">معدل الضريبة الافتراضي %</label><input type="number" value={settings.invoice.defaultTaxRate} onChange={(e) => setSettings({ ...settings, invoice: { ...settings.invoice, defaultTaxRate: Number(e.target.value) } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">سياسة حدود الرقم القومي</label><select value={settings.invoice.enforceNationalIdLimits} onChange={(e) => setSettings({ ...settings, invoice: { ...settings.invoice, enforceNationalIdLimits: e.target.value as "block" | "warn" | "off" } })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"><option value="block">منع الإرسال (Block)</option><option value="warn">تحذير فقط (Warn)</option><option value="off">تعطيل</option></select></div>
            <div><label className="block font-semibold mb-1">حد بدون رقم قومي (ج.م)</label><input type="number" value={settings.invoice.maxWithoutNationalId} onChange={(e) => setSettings({ ...settings, invoice: { ...settings.invoice, maxWithoutNationalId: Number(e.target.value) } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">حد برقم قومي (ج.م)</label><input type="number" value={settings.invoice.maxWithNationalId} onChange={(e) => setSettings({ ...settings, invoice: { ...settings.invoice, maxWithNationalId: Number(e.target.value) } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">بادئة الرقم الداخلي</label><input value={settings.invoice.internalIdPrefix} onChange={(e) => setSettings({ ...settings, invoice: { ...settings.invoice, internalIdPrefix: e.target.value } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" /></div>
            <div><label className="block font-semibold mb-1">الرقم التسلسلي القادم</label><input type="number" value={settings.invoice.nextSequenceNumber} onChange={(e) => setSettings({ ...settings, invoice: { ...settings.invoice, nextSequenceNumber: Number(e.target.value) } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
          </div>
          <button onClick={() => saveSection("invoice", settings.invoice)} className="btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl font-bold"><Save className="w-4 h-4" />حفظ إعدادات الفواتير</button>
        </div>
      )}

      {tab === "buyer" && (
        <div className="card p-6 space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div><label className="block font-semibold mb-1">الاسم الافتراضي للعميل النقدي</label><input value={settings.buyer.defaultBuyerNameFallback} onChange={(e) => setSettings({ ...settings, buyer: { ...settings.buyer, defaultBuyerNameFallback: e.target.value } })} className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">رقم المبنى الافتراضي</label><input value={settings.buyer.defaultBuildingNumber} onChange={(e) => setSettings({ ...settings, buyer: { ...settings.buyer, defaultBuildingNumber: e.target.value } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">قاعدة اسم الشارع</label><select value={settings.buyer.streetRule} onChange={(e) => setSettings({ ...settings, buyer: { ...settings.buyer, streetRule: e.target.value as "same_as_city" | "fixed" | "city_with_prefix" } })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"><option value="same_as_city">نفس اسم المدينة</option><option value="city_with_prefix">شارع + اسم المدينة</option><option value="fixed">نص ثابت</option></select></div>
            <div><label className="block font-semibold mb-1">نص الشارع الثابت</label><input value={settings.buyer.fixedStreetText} onChange={(e) => setSettings({ ...settings, buyer: { ...settings.buyer, fixedStreetText: e.target.value } })} className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={settings.buyer.randomizeAddress} onChange={(e) => setSettings({ ...settings, buyer: { ...settings.buyer, randomizeAddress: e.target.checked } })} />تفعيل اختيار العنوان العشوائي</label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={settings.buyer.preventConsecutiveDuplicateGov} onChange={(e) => setSettings({ ...settings, buyer: { ...settings.buyer, preventConsecutiveDuplicateGov: e.target.checked } })} />منع تكرار نفس المحافظة متتالياً</label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={settings.buyer.allowBusinessInvoices} onChange={(e) => setSettings({ ...settings, buyer: { ...settings.buyer, allowBusinessInvoices: e.target.checked } })} />السماح بفواتير الأعمال (B)</label>
          </div>
          <button onClick={() => saveSection("buyer", settings.buyer)} className="btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl font-bold"><Save className="w-4 h-4" />حفظ قواعد المشتري</button>
        </div>
      )}

      {tab === "addresses" && (
        <div className="card p-6 space-y-4 text-xs">
          <form onSubmit={addAddress} className="flex flex-wrap gap-2">
            <input required value={newGov} onChange={(e) => setNewGov(e.target.value)} placeholder="المحافظة (مثال: اسوان)" className="px-3 py-2 rounded-xl border border-slate-200" />
            <input required value={newCity} onChange={(e) => setNewCity(e.target.value)} placeholder="المدينة / القسم" className="px-3 py-2 rounded-xl border border-slate-200 flex-1 min-w-[200px]" />
            <button type="submit" className="btn-primary inline-flex items-center gap-1 px-4 py-2 rounded-xl font-bold"><Plus className="w-4 h-4" />إضافة</button>
          </form>
          <div className="max-h-96 overflow-y-auto border border-slate-200 rounded-xl">
            <table className="w-full">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="p-2.5 text-start">المحافظة</th>
                  <th className="p-2.5 text-start">المدينة</th>
                  <th className="p-2.5 text-start">مرات الاستخدام</th>
                  <th className="p-2.5 text-start">الحالة</th>
                  <th className="p-2.5 text-start">حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {addresses.map((a) => (
                  <tr key={a.id}>
                    <td className="p-2.5 font-semibold">{a.governorate}</td>
                    <td className="p-2.5">{a.city}</td>
                    <td className="p-2.5">{a.use_count}</td>
                    <td className="p-2.5">
                      <button onClick={() => toggleAddress(a.id, !a.is_active)} className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${a.is_active ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"}`}>
                        {a.is_active ? "مفعل" : "معطل"}
                      </button>
                    </td>
                    <td className="p-2.5"><button onClick={() => deleteAddress(a.id)} className="text-rose-600 p-1"><Trash2 className="w-3.5 h-3.5" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "workflow" && (
        <div className="card p-6 space-y-4 text-xs">
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
            <b>ملاحظة أمان:</b> لا يُحفظ <code>ETA Client Secret</code> ولا <code>USB Token PIN</code> في قاعدة البيانات السحابية. أدخلهما مباشرة داخل برنامج <b>ETA Local Signing Agent</b> على جهاز Windows ليتم تشفيرهما بـ <b>Windows DPAPI</b>.
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div><label className="block font-semibold mb-1">وضع الإرسال الافتراضي</label><select value={settings.workflow.submissionMode} onChange={(e) => setSettings({ ...settings, workflow: { ...settings.workflow, submissionMode: e.target.value as "queue_for_agent" | "dry_run_only" | "manual_review" } })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"><option value="queue_for_agent">إرسال مباشر لطابور التوقيع (Queue for Agent)</option><option value="dry_run_only">وضع الاختبار فقط (Dry-Run Only)</option><option value="manual_review">مراجعة يدوية قبل الطابور</option></select></div>
            <div><label className="block font-semibold mb-1">بيئة ETA</label><select value={settings.workflow.etaEnvironment} onChange={(e) => setSettings({ ...settings, workflow: { ...settings.workflow, etaEnvironment: e.target.value as "production" | "preprod" } })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"><option value="production">Production (فعلي)</option><option value="preprod">PreProd (تجريبي)</option></select></div>
            <div><label className="block font-semibold mb-1">أقصى عدد محاولات (Retry)</label><input type="number" min={1} max={10} value={settings.workflow.maxRetries} onChange={(e) => setSettings({ ...settings, workflow: { ...settings.workflow, maxRetries: Number(e.target.value) } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">اسم صاحب الشهادة المرجعي</label><input value={settings.workflow.certificateOwnerHint} onChange={(e) => setSettings({ ...settings, workflow: { ...settings.workflow, certificateOwnerHint: e.target.value } })} className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={settings.workflow.autoQueueImports} onChange={(e) => setSettings({ ...settings, workflow: { ...settings.workflow, autoQueueImports: e.target.checked } })} />دفع الدفعات المستوردة تلقائياً لطابور الـ Agent</label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={settings.workflow.duplicateInternalIdGuard} onChange={(e) => setSettings({ ...settings, workflow: { ...settings.workflow, duplicateInternalIdGuard: e.target.checked } })} />منع تكرار الرقم الداخلي</label>
          </div>
          <button onClick={() => saveSection("workflow", settings.workflow)} className="btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl font-bold"><Save className="w-4 h-4" />حفظ إعدادات الـ Workflow</button>
        </div>
      )}

      {tab === "ui" && (
        <div className="card p-6 space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div><label className="block font-semibold mb-1">اسم النظام (عربي)</label><input value={settings.ui.appNameAr} onChange={(e) => setSettings({ ...settings, ui: { ...settings.ui, appNameAr: e.target.value } })} className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div><label className="block font-semibold mb-1">اسم النظام (EN)</label><input value={settings.ui.appNameEn} onChange={(e) => setSettings({ ...settings, ui: { ...settings.ui, appNameEn: e.target.value } })} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-slate-200" /></div>
            <div>
              <label className="block font-semibold mb-1">اللون الأساسي للواجهة</label>
              <select value={settings.ui.accentColor} onChange={(e) => setSettings({ ...settings, ui: { ...settings.ui, accentColor: e.target.value as ThemeAccent } })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
                <option value="emerald">أخضر زمردي (Emerald)</option>
                <option value="indigo">نيلي (Indigo)</option>
                <option value="blue">أزرق (Blue)</option>
                <option value="amber">كهرماني (Amber)</option>
              </select>
            </div>
          </div>
          <button onClick={() => saveSection("ui", settings.ui)} className="btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl font-bold"><Save className="w-4 h-4" />حفظ المظهر</button>
        </div>
      )}

      {tab === "users" && (
        <div className="card p-6 space-y-4 text-xs">
          <form onSubmit={addUser} className="grid grid-cols-1 md:grid-cols-5 gap-2">
            <input required value={newUserName} onChange={(e) => setNewUserName(e.target.value)} placeholder="الاسم" className="px-3 py-2 rounded-xl border border-slate-200" />
            <input required type="email" value={newUserEmail} onChange={(e) => setNewUserEmail(e.target.value)} placeholder="email@company.com" dir="ltr" className="px-3 py-2 rounded-xl border border-slate-200" />
            <input required minLength={8} type="password" value={newUserPass} onChange={(e) => setNewUserPass(e.target.value)} placeholder="كلمة مرور (8+)" dir="ltr" className="px-3 py-2 rounded-xl border border-slate-200" />
            <select value={newUserRole} onChange={(e) => setNewUserRole(e.target.value as UserRole)} className="px-3 py-2 rounded-xl border border-slate-200 bg-white">
              <option value="operator">Operator</option>
              <option value="admin">Admin</option>
              <option value="viewer">Viewer</option>
            </select>
            <button type="submit" className="btn-primary rounded-xl font-bold px-4 py-2">إضافة مستخدم</button>
          </form>
          <table className="w-full">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="p-2.5 text-start">الاسم</th>
                <th className="p-2.5 text-start">البريد</th>
                <th className="p-2.5 text-start">الصلاحية</th>
                <th className="p-2.5 text-start">الحالة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="p-2.5 font-semibold">{u.name}</td>
                  <td className="p-2.5 font-mono">{u.email}</td>
                  <td className="p-2.5 uppercase font-bold">{u.role}</td>
                  <td className="p-2.5">{u.is_active ? "نشط" : "معطل"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
