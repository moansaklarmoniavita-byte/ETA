import etaAddressesRaw from "@/data/eta-egypt-addresses.json";
import type { ErpSettings } from "./types";

export const DEFAULT_SETTINGS: ErpSettings = {
  company: {
    nameAr: "عبد السلام محمد محمود محمد    مدين لاستيراد",
    nameEn: "Abdelsalam Mohamed Mahmoud Mohamed Import",
    taxRegistrationNumber: "500729743",
    defaultBranchId: "0",
    branchName: "المقر الرئيسي",
    country: "EG",
    governate: "الدقهلية",
    regionCity: "مركز المنصورة",
    street: "  كفر طناح - مركز المنصورة ",
    buildingNumber: "0",
    floor: "",
    room: "",
    postalCode: "",
    defaultActivityCode: "4520",
    activityCodes: [
      { code: "4610", nameAr: "تجارة الجملة على أساس عقد أو مقابل", nameEn: "Wholesale trade on a fee or contract basis", isPrimary: true, isActive: true },
      { code: "4530", nameAr: "بيع قطع غيار وملحقات المركبات", nameEn: "Sale of motor vehicle parts and accessories", isPrimary: false, isActive: true },
      { code: "4520", nameAr: "صيانة وإصلاح المركبات ذات المحركات", nameEn: "Maintenance and repair of motor vehicles", isPrimary: false, isActive: true },
      { code: "6810", nameAr: "الأنشطة العقارية", nameEn: "Real estate activities", isPrimary: false, isActive: false },
    ],
  },
  invoice: {
    documentType: "I",
    documentVersion: "1.0",
    invoiceSubtype: "simplified",
    currency: "EGP",
    defaultUnitType: "EA",
    defaultCodeType: "EGS",
    egsPrefix: "EG-500729743-",
    internalIdMode: "prefix_seq",
    internalIdPrefix: "ETA-",
    nextSequenceNumber: 1001,
    issueDateMode: "auto",
    defaultTaxType: "T1",
    defaultTaxSubtype: "V009",
    defaultTaxRate: 14,
    enforceNationalIdLimits: "block",
    maxWithoutNationalId: 25000,
    maxWithNationalId: 450000,
  },
  buyer: {
    defaultBuyerType: "P",
    defaultBuyerNameFallback: "عميل نقدي",
    allowBusinessInvoices: true,
    allowForeignInvoices: true,
    randomizeAddress: true,
    preventConsecutiveDuplicateGov: true,
    defaultCountry: "EG",
    defaultBuildingNumber: "1",
    streetRule: "same_as_city",
    fixedStreetText: "الشارع الرئيسي",
  },
  workflow: {
    submissionMode: "queue_for_agent",
    autoQueueImports: true,
    maxRetries: 3,
    duplicateInternalIdGuard: true,
    requireReviewAboveAmount: 0,
    etaEnvironment: "production",
    etaClientIdHint: "",
    certificateOwnerHint: "عبد السلام محمد محمود محمد",
  },
  ui: {
    appNameAr: "نظام ETA ERP",
    appNameEn: "ETA ERP System",
    defaultLang: "ar",
    accentColor: "emerald",
  },
};

export const SEED_ADDRESSES: Array<{ governorate: string; city: string }> = Object.entries(
  etaAddressesRaw as Record<string, string[]>
).flatMap(([governorate, cities]) => cities.map((city) => ({ governorate, city })));

export const SEED_CATALOG_ITEMS = [
  { codeSuffix: "DK21", name: "كاوتش خارجي 18/300 (نيوجول فيتنامي)", category: "الإطارات" },
  { codeSuffix: "AC15", name: "11.2/20 باكستاني 12 تيلة", category: "الإطارات" },
  { codeSuffix: "DK2", name: "كاوتش خارجي 10/350 (نيوجول فيتنامي)", category: "الإطارات" },
  { codeSuffix: "DK23", name: "كاوتش خارجي 18/325 (نيوجول فيتنامي)", category: "الإطارات" },
  { codeSuffix: "A12", name: "علبة بكس رقم زيرو (ماهانت - الهند)", category: "أطقم تصليح الإطارات المسطحة" },
  { codeSuffix: "AC5", name: "38/15.5 باكستاني 14 تيلة", category: "الإطارات" },
  { codeSuffix: "D5", name: "شنبر داخلي 12/500 (نيوجول فيتنامي)", category: "الإطارات" },
  { codeSuffix: "DK3", name: "كاوتش خارجي 12/450 (نيوجول فيتنامي)", category: "الإطارات" },
  { codeSuffix: "DK4", name: "صنف EGS DK4", category: "الإطارات" },
];

export const SEED_WORKFLOW_TEMPLATES = [
  {
    name: "فاتورة نقدية سريعة (شخص بدون رقم قومي)",
    description: "مناسبة لفواتير الأشخاص الأقل من 25,000 ج.م مع عنوان عشوائي وضريبة T1 14%.",
    isDefault: true,
    config: {
      buyerType: "P",
      requireNationalId: false,
      maxAmount: 25000,
      randomizeAddress: true,
      taxType: "T1",
      taxSubtype: "V009",
      taxRate: 14,
      submissionMode: "queue_for_agent",
      activityCode: "4520",
    },
  },
  {
    name: "فاتورة شخص برقم قومي (متعددة الأصناف)",
    description: "مناسبة لفواتير الأشخاص متعددة البنود حتى حد 450,000 ج.م.",
    isDefault: false,
    config: {
      buyerType: "P",
      requireNationalId: true,
      maxAmount: 450000,
      randomizeAddress: true,
      taxType: "T1",
      taxSubtype: "V009",
      taxRate: 14,
      submissionMode: "queue_for_agent",
      activityCode: "4520",
    },
  },
  {
    name: "اختبار آمن Dry-Run بدون إرسال",
    description: "يبني JSON الفاتورة ويختبره عبر الـ Agent بدون أي توقيع أو إرسال للضرائب.",
    isDefault: false,
    config: {
      buyerType: "P",
      requireNationalId: false,
      maxAmount: 450000,
      randomizeAddress: true,
      taxType: "T1",
      taxSubtype: "V009",
      taxRate: 14,
      submissionMode: "dry_run_only",
      activityCode: "4520",
    },
  },
];

export const ETA_TAX_TYPES = [
  { code: "T1", labelAr: "ضريبة القيمة المضافة (T1)", defaultSubtype: "V009" },
  { code: "T2", labelAr: "ضريبة الجدول النسبية (T2)", defaultSubtype: "Tbl01" },
  { code: "T3", labelAr: "ضريبة الجدول القطعية (T3)", defaultSubtype: "Tbl02" },
  { code: "T4", labelAr: "الخصم تحت حساب الضريبة (T4)", defaultSubtype: "W002" },
];

export const ETA_UNIT_TYPES = [
  { code: "EA", label: "قطعة / وحدة (EA)" },
  { code: "ST", label: "طقم (ST)" },
  { code: "BOX", label: "صندوق (BOX)" },
  { code: "KGM", label: "كيلوجرام (KGM)" },
  { code: "LTR", label: "لتر (LTR)" },
  { code: "MTR", label: "متر (MTR)" },
];
