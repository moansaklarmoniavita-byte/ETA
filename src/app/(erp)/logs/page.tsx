"use client";

import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { fmtDate } from "@/components/StatusBadge";

interface LogRow {
  id: string;
  actor_type: string;
  actor_label: string;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export default function LogsPage() {
  const [logs, setLogs] = useState<LogRow[]>([]);

  async function load() {
    const res = await fetch("/api/audit");
    const d = await res.json();
    if (d.ok) setLogs(d.logs);
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">سجل التدقيق والنشاطات</h1>
          <p className="text-sm text-slate-500">توثيق كل عملية إنشاء فاتورة أو استيراد أو تعديل إعدادات أو استجابة من الـ Agent</p>
        </div>
        <button onClick={load} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold hover:bg-slate-50">
          <RefreshCw className="w-3.5 h-3.5" />
          تحديث
        </button>
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="p-3 text-start">الوقت</th>
                <th className="p-3 text-start">الفاعل</th>
                <th className="p-3 text-start">الحدث</th>
                <th className="p-3 text-start">الكيان</th>
                <th className="p-3 text-start">التفاصيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!logs.length ? (
                <tr><td colSpan={5} className="p-8 text-center text-slate-400">لا توجد سجلات بعد.</td></tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50">
                    <td className="p-3 whitespace-nowrap text-slate-500">{fmtDate(l.created_at)}</td>
                    <td className="p-3">
                      <span className="font-semibold">{l.actor_label}</span>{" "}
                      <span className="text-[10px] uppercase text-slate-400">({l.actor_type})</span>
                    </td>
                    <td className="p-3 font-mono font-semibold text-emerald-700">{l.action}</td>
                    <td className="p-3 font-mono text-[11px]">{l.entity_type || "—"}</td>
                    <td className="p-3 font-mono text-[11px] text-slate-500 max-w-md truncate" title={JSON.stringify(l.details)}>
                      {JSON.stringify(l.details)}
                    </td>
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
