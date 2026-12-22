import type { Metadata } from "next";
import { Cairo } from "next/font/google";
import "./globals.css";

const cairo = Cairo({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-cairo",
  display: "swap",
});

export const metadata: Metadata = {
  title: "نظام ETA ERP | بوابة الفاتورة الإلكترونية",
  description:
    "نظام ERP متكامل لإدارة وإصدار الفواتير الإلكترونية المصرية مع استيراد Excel و Google Sheets ووكيل توقيع PKCS#11.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={cairo.variable}>
      <body className="antialiased min-h-screen">{children}</body>
    </html>
  );
}
