import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { requireUser } from "@/lib/auth";

export async function GET() {
  try {
    await requireUser();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rows = [
    {
      invoice_group: "INV-1",
      buyer_type: "P",
      buyer_name: "عميل نقدي",
      national_id: "",
      governorate: "الجيزة",
      city: "الدقي",
      item_code: "DK21",
      description: "كاوتش خارجي 18/300 (نيوجول فيتنامي)",
      quantity: 1,
      unit_price: 100,
      discount_rate: 0,
      tax_rate: 14,
      issue_date: "",
      notes: "مثال: يتحول تلقائياً إلى الجيزه / قسم الدقى",
    },
    {
      invoice_group: "INV-2",
      buyer_type: "P",
      buyer_name: "محمد أحمد",
      national_id: "29001011234567",
      governorate: "",
      city: "",
      item_code: "AC15",
      description: "11.2/20 باكستاني 12 تيلة",
      quantity: 2,
      unit_price: 500,
      discount_rate: 0,
      tax_rate: 14,
      issue_date: "",
      notes: "مثال عنوان عشوائي + متعددة الأصناف",
    },
    {
      invoice_group: "INV-2",
      buyer_type: "P",
      buyer_name: "محمد أحمد",
      national_id: "29001011234567",
      governorate: "",
      city: "",
      item_code: "DK2",
      description: "كاوتش خارجي 10/350 (نيوجول فيتنامي)",
      quantity: 1,
      unit_price: 300,
      discount_rate: 0,
      tax_rate: 14,
      issue_date: "",
      notes: "نفس الفاتورة INV-2",
    },
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, "ETA_Invoices");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="eta-invoices-template.xlsx"',
    },
  });
}
