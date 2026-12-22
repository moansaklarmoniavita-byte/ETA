import React from "react";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { getSessionUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function ErpLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login");
  }
  const settings = await getSettings();

  return (
    <AppShell
      user={user}
      appNameAr={settings.ui.appNameAr}
      appNameEn={settings.ui.appNameEn}
      accentColor={settings.ui.accentColor}
      companyName={settings.company.nameAr}
      taxRegNo={settings.company.taxRegistrationNumber}
    >
      {children}
    </AppShell>
  );
}
