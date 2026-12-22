export type Lang = "ar" | "en";
export type UserRole = "admin" | "operator" | "viewer";
export type BuyerType = "P" | "B" | "F";
export type CodeType = "EGS" | "GS1";
export type ThemeAccent = "emerald" | "indigo" | "blue" | "amber";

export type InvoiceStatus =
  | "draft"
  | "validated"
  | "queued"
  | "processing"
  | "submitted"
  | "valid"
  | "invalid"
  | "dry_run"
  | "failed"
  | "cancelled";

export type JobStatus =
  | "pending"
  | "claimed"
  | "signing"
  | "submitting"
  | "completed"
  | "failed"
  | "cancelled";

export interface ActivityCodeSetting {
  code: string;
  nameAr: string;
  nameEn: string;
  isPrimary: boolean;
  isActive: boolean;
}

export interface ErpSettings {
  company: {
    nameAr: string;
    nameEn: string;
    taxRegistrationNumber: string;
    defaultBranchId: string;
    branchName: string;
    country: string;
    governate: string;
    regionCity: string;
    street: string;
    buildingNumber: string;
    floor: string;
    room: string;
    postalCode: string;
    defaultActivityCode: string;
    activityCodes: ActivityCodeSetting[];
  };
  invoice: {
    documentType: "I" | "C" | "D";
    documentVersion: "1.0" | "0.9";
    invoiceSubtype: "simplified" | "default";
    currency: string;
    defaultUnitType: string;
    defaultCodeType: CodeType;
    egsPrefix: string;
    internalIdMode: "auto" | "prefix_seq" | "manual";
    internalIdPrefix: string;
    nextSequenceNumber: number;
    issueDateMode: "auto" | "manual";
    defaultTaxType: string;
    defaultTaxSubtype: string;
    defaultTaxRate: number;
    enforceNationalIdLimits: "block" | "warn" | "off";
    maxWithoutNationalId: number;
    maxWithNationalId: number;
  };
  buyer: {
    defaultBuyerType: BuyerType;
    defaultBuyerNameFallback: string;
    allowBusinessInvoices: boolean;
    allowForeignInvoices: boolean;
    randomizeAddress: boolean;
    preventConsecutiveDuplicateGov: boolean;
    defaultCountry: string;
    defaultBuildingNumber: string;
    streetRule: "same_as_city" | "fixed" | "city_with_prefix";
    fixedStreetText: string;
  };
  workflow: {
    submissionMode: "queue_for_agent" | "dry_run_only" | "manual_review";
    autoQueueImports: boolean;
    maxRetries: number;
    duplicateInternalIdGuard: boolean;
    requireReviewAboveAmount: number;
    etaEnvironment: "production" | "preprod";
    etaClientIdHint: string;
    certificateOwnerHint: string;
  };
  ui: {
    appNameAr: string;
    appNameEn: string;
    defaultLang: Lang;
    accentColor: ThemeAccent;
  };
}

export interface InvoiceLineInput {
  catalogItemId?: string | null;
  codeType?: CodeType;
  itemCode?: string;
  itemSuffix: string;
  description: string;
  unitType?: string;
  quantity: number;
  unitPrice: number;
  discountRate?: number;
  discountAmount?: number;
  taxType?: string;
  taxSubtype?: string;
  taxRate?: number;
}

export interface ComputedInvoiceLine {
  lineNo: number;
  catalogItemId: string | null;
  codeType: CodeType;
  itemCode: string;
  itemSuffix: string;
  description: string;
  unitType: string;
  quantity: number;
  unitPrice: number;
  salesTotal: number;
  discountRate: number;
  discountAmount: number;
  netTotal: number;
  taxType: string;
  taxSubtype: string;
  taxRate: number;
  taxAmount: number;
  totalAmount: number;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  preferredLang: Lang;
}
