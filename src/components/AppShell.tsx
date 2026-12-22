"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  FileSpreadsheet,
  FileText,
  Globe,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PlusCircle,
  Settings,
  Workflow,
  X,
  ShieldCheck,
} from "lucide-react";
import type { Lang, SessionUser, ThemeAccent } from "@/lib/types";

interface ShellProps {
  user: SessionUser;
  appNameAr: string;
  appNameEn: string;
  accentColor: ThemeAccent;
  companyName: string;
  taxRegNo: string;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { href: "/", icon: LayoutDashboard, ar: "لوحة التحكم", en: "Dashboard" },
  { href: "/invoices/new", icon: PlusCircle, ar: "فاتورة جديدة", en: "New Invoice" },
  { href: "/invoices", icon: FileText, ar: "الفواتير", en: "Invoices" },
  { href: "/imports", icon: FileSpreadsheet, ar: "Excel & Google Sheets", en: "Excel & Sheets" },
  { href: "/catalog", icon: Package, ar: "كتالوج الأصناف", en: "Catalog (EGS)" },
  { href: "/workflows", icon: Workflow, ar: "الـ Workflows والـ Agent", en: "Workflows & Agent" },
  { href: "/settings", icon: Settings, ar: "الإعدادات والتخصيص", en: "Settings" },
  { href: "/logs", icon: History, ar: "سجل التدقيق", en: "Audit Logs" },
];

export function AppShell({
  user,
  appNameAr,
  appNameEn,
  accentColor,
  companyName,
  taxRegNo,
  children,
}: ShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [lang, setLang] = useState<Lang>(user.preferredLang || "ar");
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const saved = window.localStorage.getItem("eta_erp_lang");
    if (saved === "ar" || saved === "en") setLang(saved);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.documentElement.dataset.accent = accentColor || "emerald";
  }, [lang, accentColor]);

  function toggleLang() {
    const next: Lang = lang === "ar" ? "en" : "ar";
    setLang(next);
    window.localStorage.setItem("eta_erp_lang", next);
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 z-40 h-screen w-68 shrink-0 bg-slate-900 text-slate-100 flex flex-col transition-transform duration-200 ${
          mobileOpen
            ? "translate-x-0"
            : lang === "ar"
              ? "translate-x-full lg:translate-x-0"
              : "-translate-x-full lg:translate-x-0"
        }`}
      >
        <div className="p-5 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm truncate">
                {lang === "ar" ? appNameAr : appNameEn}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {taxRegNo} • ETA v1.0
              </div>
            </div>
          </div>
          <button
            type="button"
            className="lg:hidden p-1.5 text-slate-400 hover:text-white"
            onClick={() => setMobileOpen(false)}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname === item.href ||
                  (item.href !== "/invoices" && pathname.startsWith(item.href));
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  active
                    ? "bg-white/15 text-white shadow-sm"
                    : "text-slate-300 hover:bg-white/5 hover:text-white"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{lang === "ar" ? item.ar : item.en}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3">
          <div className="text-xs text-slate-400 truncate" title={companyName}>
            {companyName}
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">{user.name}</div>
              <div className="text-[11px] text-slate-400 uppercase">{user.role}</div>
            </div>
            <button
              type="button"
              onClick={logout}
              title={lang === "ar" ? "تسجيل الخروج" : "Logout"}
              className="p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-white/5"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-15 bg-white/90 backdrop-blur border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-semibold text-slate-700 truncate">
              {companyName}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Globe className="w-3.5 h-3.5" />
              {lang === "ar" ? "EN" : "عربي"}
            </button>
            <Link
              href="/invoices/new"
              className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              {lang === "ar" ? "فاتورة جديدة" : "New Invoice"}
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
