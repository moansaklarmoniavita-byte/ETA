"use client";

import React from "react";
import type { InvoiceStatus, JobStatus } from "@/lib/types";

const STATUS_META: Record<
  InvoiceStatus | JobStatus,
  { ar: string; en: string; cls: string }
> = {
  draft: { ar: "مسودة", en: "Draft", cls: "bg-slate-100 text-slate-700 border-slate-200" },
  validated: { ar: "جاهزة", en: "Validated", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  queued: { ar: "في الطابور", en: "Queued", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  pending: { ar: "بانتظار Agent", en: "Pending", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  claimed: { ar: "تم الاستلام", en: "Claimed", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  signing: { ar: "جاري التوقيع", en: "Signing", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  submitting: { ar: "جاري الإرسال", en: "Submitting", cls: "bg-blue-50 text-blue-700 border-blue-200" },
  processing: { ar: "قيد التنفيذ", en: "Processing", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  submitted: { ar: "تم الإرسال", en: "Submitted", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  completed: { ar: "مكتملة", en: "Completed", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  valid: { ar: "مقبولة (Valid)", en: "Valid", cls: "bg-emerald-100 text-emerald-800 border-emerald-300" },
  dry_run: { ar: "اختبار Dry-Run", en: "Dry-Run", cls: "bg-violet-50 text-violet-700 border-violet-200" },
  invalid: { ar: "مرفوضة", en: "Invalid", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  failed: { ar: "فشل", en: "Failed", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  cancelled: { ar: "ملغاة", en: "Cancelled", cls: "bg-zinc-100 text-zinc-600 border-zinc-200" },
};

export function StatusBadge({
  status,
  lang = "ar",
}: {
  status: string;
  lang?: "ar" | "en";
}) {
  const m = STATUS_META[status as InvoiceStatus] ?? {
    ar: status,
    en: status,
    cls: "bg-slate-100 text-slate-700 border-slate-200",
  };
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${m.cls}`}
    >
      {lang === "ar" ? m.ar : m.en}
    </span>
  );
}

export function fmtMoney(val: number | string | null | undefined, currency = "EGP"): string {
  const num = Number(val || 0);
  return `${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency === "EGP" ? "ج.م" : currency}`;
}

export function fmtDate(val?: string | null): string {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString("en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
