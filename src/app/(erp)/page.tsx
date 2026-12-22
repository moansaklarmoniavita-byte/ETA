"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Cpu,
  FileSpreadsheet,
  FileText,
  PlusCircle,
  TrendingUp,
} from "lucide-react";
import { StatusBadge, fmtDate, fmtMoney } from "@/components/StatusBadge";

interface DashboardData {
  stats: {
    total_invoices: number;
    sent_count: number;
    queued_count: number;
    error_count: number;
    dry_run_count: number;
    total_sales: number;
    total_tax: number;
  };
  agents: Array<{
    id: string;
    name: string;
    hostname: string | null;
    mode: string;
    pkcs11_status: string;
    agent_version: string | null;
    last_heartbeat_at: string | null;
    is_active: boolean;
  }>;
  recentInvoices: Array<{
    id: string;
    internal_id: string;
    buyer_name: string;
    buyer_type: string;
    grand_total: number;
    status: string;
    eta_uuid: string | null;
    created_at: string;
  }>;
  recentLogs: Array<{
    id: string;
    actor_type: string;
    actor_label: string;
    action: string;
    created_at: string;
  }>;
}

function isOnline(ts: string | null): boolean {
  if (!ts) return false;
  return Date.now() - new Date(ts).getTime() < 90 * 1000;
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/dashboard")
      .then((r) => r.json())
      .then((d) => {
        if (!d.ok) setError(d.error || "تعذر تحميل لوحة التحكم.");
        else setData(d);
      })
      .catch(() => setError("تعذر الاتصال بالسيرفر."));
  }, []);

  if (error) {
    return <div className="card p-6 text-rose-600 text-sm">{error}</div>;
  }

  const s = data?.stats;
  const kpis = [
    {
      label: "إجمالي الفواتير",
      value: s?.total_invoices ?? "—",
      icon: FileText,
      cls: "bg-slate-100 text-slate-700",
    },
    {
      label: "تم إرسالها / مقبولة",
      value: s?.sent_count ?? "—",
      icon: CheckCircle2,
      cls: "bg-emerald-50 text-emerald-700",
    },
    {
      label: "في طابور الـ Agent",
      value: s?.queued_count ?? "—",
      icon: Clock,
      cls: "bg-amber-50 text-amber-700",
    },
    {
      label: "أخطاء / مرفوضة",
      value: s?.error_count ?? "—",
      icon: AlertTriangle,
      cls: "bg-rose-50 text-rose-700",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">لوحة التحكم</h1>
          <p className="text-sm text-slate-500">
            متابعة الفواتير الإلكترونية وحالة الـ Workflows ووكيل التوقيع المحلي (PKCS#11)
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/imports"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            استيراد Excel / Google Sheet
          </Link>
          <Link
            href="/invoices/new"
            className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold"
          >
            <PlusCircle className="w-4 h-4" />
            إنشاء فاتورة جديدة
          </Link>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="card p-5 flex items-center justify-between">
              <div>
                <div className="text-xs font-medium text-slate-500">{k.label}</div>
                <div className="text-2xl font-bold mt-1">{k.value}</div>
              </div>
              <div className={`w-11 h-11 rounded-xl flex items-center justify-center ${k.cls}`}>
                <Icon className="w-5 h-5" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Totals + Agent Health */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="card p-5 lg:col-span-2 flex flex-col justify-between gap-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <TrendingUp className="w-4 h-4 text-emerald-600" />
            ملخص القيم المالية
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
              <div className="text-xs text-slate-500">إجمالي المبيعات (شامل الضريبة)</div>
              <div className="text-xl font-bold text-slate-900 mt-1">
                {s ? fmtMoney(s.total_sales) : "—"}
              </div>
            </div>
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4">
              <div className="text-xs text-emerald-700">إجمالي ضريبة القيمة المضافة</div>
              <div className="text-xl font-bold text-emerald-900 mt-1">
                {s ? fmtMoney(s.total_tax) : "—"}
              </div>
            </div>
            <div className="rounded-xl bg-violet-50 border border-violet-200 p-4">
              <div className="text-xs text-violet-700">فواتير اختبار Dry-Run</div>
              <div className="text-xl font-bold text-violet-900 mt-1">
                {s?.dry_run_count ?? "—"}
              </div>
            </div>
          </div>
        </div>

        <div className="card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <Cpu className="w-4 h-4 text-indigo-600" />
              وكيل التوقيع المحلي
            </div>
            <Link href="/workflows" className="text-xs text-emerald-700 hover:underline inline-flex items-center gap-1">
              إدارة
              <ArrowUpRight className="w-3 h-3" />
            </Link>
          </div>
          {!data?.agents?.length ? (
            <div className="text-xs text-slate-500 py-4 leading-relaxed">
              لا يوجد جهاز توقيع مسجّل بعد. افتح صفحة <b>الـ Workflows والـ Agent</b> لإنشاء مفتاح ربط لبرنامج Windows المحلي.
            </div>
          ) : (
            <div className="space-y-2.5">
              {data.agents.map((a) => {
                const online = isOnline(a.last_heartbeat_at);
                return (
                  <div
                    key={a.id}
                    className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-800 truncate">{a.name}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {a.mode} • {a.pkcs11_status}
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        online
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${online ? "bg-emerald-500" : "bg-slate-500"}`} />
                      {online ? "متصل" : "غير متصل"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Recent Invoices + Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="card p-5 lg:col-span-2 overflow-hidden">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-slate-900">أحدث الفواتير</h2>
            <Link href="/invoices" className="text-xs font-semibold text-emerald-700 hover:underline">
              عرض الكل
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-start font-semibold">الرقم الداخلي</th>
                  <th className="py-2 text-start font-semibold">المشتري</th>
                  <th className="py-2 text-start font-semibold">الإجمالي</th>
                  <th className="py-2 text-start font-semibold">الحالة</th>
                  <th className="py-2 text-start font-semibold">التاريخ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!data?.recentInvoices?.length ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400">
                      لا توجد فواتير بعد. ابدأ بإنشاء فاتورة أو استيراد ملف Excel / Google Sheet.
                    </td>
                  </tr>
                ) : (
                  data.recentInvoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50">
                      <td className="py-2.5 font-mono font-semibold">
                        <Link href={`/invoices?view=${inv.id}`} className="text-emerald-700 hover:underline">
                          {inv.internal_id}
                        </Link>
                      </td>
                      <td className="py-2.5">{inv.buyer_name}</td>
                      <td className="py-2.5 font-semibold">{fmtMoney(inv.grand_total)}</td>
                      <td className="py-2.5">
                        <StatusBadge status={inv.status} />
                      </td>
                      <td className="py-2.5 text-slate-500">{fmtDate(inv.created_at)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Activity className="w-4 h-4 text-slate-600" />
              آخر النشاطات
            </div>
            <Link href="/logs" className="text-xs font-semibold text-emerald-700 hover:underline">
              السجل الكامل
            </Link>
          </div>
          <div className="space-y-2.5">
            {!data?.recentLogs?.length ? (
              <div className="text-xs text-slate-400 py-6 text-center">لا توجد نشاطات بعد.</div>
            ) : (
              data.recentLogs.map((log) => (
                <div key={log.id} className="border-b border-slate-100 pb-2 last:border-0">
                  <div className="text-xs font-semibold text-slate-800">{log.action}</div>
                  <div className="text-[11px] text-slate-500">
                    {log.actor_label} • {fmtDate(log.created_at)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
