import etaAddressesRaw from "@/data/eta-egypt-addresses.json";

export const ETA_EGYPT_ADDRESSES: Record<string, string[]> = etaAddressesRaw;
export const ETA_GOVERNORATES: string[] = Object.keys(ETA_EGYPT_ADDRESSES);

export interface EtaAddressEntry {
  governorate: string;
  city: string;
  normGov: string;
  normCity: string;
  coreCity: string;
  kind: "qism" | "markaz" | "madina" | "other";
}

export function normalizeArabic(input: string): string {
  return String(input || "")
    .replace(/\u0640/g, "") // strip tatweel
    .replace(/[\u064B-\u065F\u0670]/g, "") // strip tashkeel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[()*\-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function classifyAndStrip(rawCity: string): { kind: EtaAddressEntry["kind"]; coreCity: string } {
  const n = normalizeArabic(rawCity);
  if (n.startsWith("قسم ")) {
    const rest = n
      .replace(/^قسم\s+/, "")
      .replace(/^(اول|ثان|ثاني|ثالث|رابع)\s+/, "")
      .trim();
    return { kind: "qism", coreCity: rest };
  }
  if (n.startsWith("مركز ")) {
    return { kind: "markaz", coreCity: n.replace(/^مركز\s+/, "").trim() };
  }
  if (n.startsWith("مدينه ")) {
    return { kind: "madina", coreCity: n.replace(/^مدينه\s+/, "").trim() };
  }
  return { kind: "other", coreCity: n };
}

export const ETA_ADDRESS_ENTRIES: EtaAddressEntry[] = Object.entries(ETA_EGYPT_ADDRESSES).flatMap(
  ([governorate, cities]) =>
    cities.map((city) => {
      const { kind, coreCity } = classifyAndStrip(city);
      return {
        governorate,
        city,
        normGov: normalizeArabic(governorate),
        normCity: normalizeArabic(city),
        coreCity,
        kind,
      };
    })
);

const COMMON_ALIASES: Record<string, { gov?: string; cityContains: string }> = {
  "6 اكتوبر": { gov: "الجيزه", cityContains: "اول 6 اكتوبر" },
  "اكتوبر": { gov: "الجيزه", cityContains: "اول 6 اكتوبر" },
  "السادس من اكتوبر": { gov: "الجيزه", cityContains: "اول 6 اكتوبر" },
  "التجمع": { gov: "القاهرة", cityContains: "التجمع الخامس" },
  "التجمع الخامس": { gov: "القاهرة", cityContains: "التجمع الخامس" },
  "التجمع الاول": { gov: "القاهرة", cityContains: "التجمع الاول" },
  "القاهره الجديده": { gov: "القاهرة", cityContains: "التجمع الخامس" },
  "مدينه نصر": { gov: "القاهرة", cityContains: "اول مدينه نصر" },
  "الهرم": { gov: "الجيزه", cityContains: "الاهرام" },
  "الاهرام": { gov: "الجيزه", cityContains: "الاهرام" },
  "امبابه": { gov: "الجيزه", cityContains: "قسم امبابه" },
  "فيصل": { gov: "الجيزه", cityContains: "بولاق الدكرور" },
  "سموحه": { gov: "الاسكندرية", cityContains: "سيدي جابر" },
  "وسط البلد": { gov: "القاهرة", cityContains: "قصرالنيل" },
  "العتبه": { gov: "القاهرة", cityContains: "الموسكي" },
  "العجمي": { gov: "الاسكندرية", cityContains: "الدخيله" },
  "منشيه ناصر": { gov: "القاهرة", cityContains: "منشاه ناصر" },
  "المنصوره ثان": { gov: "الدقهلية", cityContains: "ثاني لمنصوره" },
  "ثان المنصوره": { gov: "الدقهلية", cityContains: "ثاني لمنصوره" },
  "ثاني المنصوره": { gov: "الدقهلية", cityContains: "ثاني لمنصوره" },
  "العاشر": { gov: "الشرقية", cityContains: "اول مدينه العاشر" },
  "العاشر من رمضان": { gov: "الشرقية", cityContains: "اول مدينه العاشر" },
  "شرم الشيخ": { gov: "جنوب  سيناء", cityContains: "اول شرم الشيخ" },
  "شرم": { gov: "جنوب  سيناء", cityContains: "اول شرم الشيخ" },
  "الغردقه": { gov: "البحر الأحمـــر", cityContains: "اول الغردقه" },
  "السادات": { gov: "المنوفية", cityContains: "السادات" },
  "برج العرب": { gov: "الاسكندرية", cityContains: "برج العرب" },
  "العاصمه الاداريه": { gov: "القاهرة", cityContains: "العاصمه الاداريه" },
  "الساحل": { gov: "مطـــــروح", cityContains: "الساحل الشمالي" },
  "العلمين": { gov: "مطـــــروح", cityContains: "قسم العلمين" },
  "شبرا": { gov: "القاهرة", cityContains: "قسم شبرا" },
  "شبرا الخيمه": { gov: "القليوبية", cityContains: "اول شبرا الخيمه" },
  "المحله": { gov: "الغربية", cityContains: "اول المحله الكبري" },
  "المحله الكبري": { gov: "الغربية", cityContains: "اول المحله الكبري" },
  "المنصوره": { gov: "الدقهلية", cityContains: "اول المنصوره" },
  "الزقازيق": { gov: "الشرقية", cityContains: "اول الزقازيق" },
  "اسوان": { gov: "اسوان", cityContains: "اول اسوان" },
  "قنا": { gov: "قنا", cityContains: "قسم قنا" },
  "الاقصر": { gov: "الأقصــــر", cityContains: "قسم الاقصر" },
  "اسيوط": { gov: "أسيوط", cityContains: "اول اسيوط" },
  "سوهاج": { gov: "سوهاج", cityContains: "اول سوهاج" },
  "الاسماعيليه": { gov: "الاسماعيلية", cityContains: "اول الاسماعيليه" },
  "المنيا": { gov: "المنيا", cityContains: "اول المنيا" },
  "الفيوم": { gov: "الفيوم", cityContains: "اول الفيوم" },
  "طنطا": { gov: "الغربية", cityContains: "اول طنطا" },
  "بنها": { gov: "القليوبية", cityContains: "اول بنها" },
  "دمياط": { gov: "دمياط", cityContains: "اول دمياط" },
  "بني سويف": { gov: "بنى سويف", cityContains: "قسم بني سويف" },
  "كفر الشيخ": { gov: "كفر الشيخ", cityContains: "اول كفر الشيخ" },
  "مطروح": { gov: "مطـــــروح", cityContains: "مرسي مطروح" },
  "مرسي مطروح": { gov: "مطـــــروح", cityContains: "مرسي مطروح" },
  "العريش": { gov: "شمال سيناء", cityContains: "اول العريش" },
  "الطور": { gov: "جنوب  سيناء", cityContains: "قسم الطور" },
  "طابا": { gov: "جنوب  سيناء", cityContains: "قسم طابا" },
  "قصر النيل": { gov: "القاهرة", cityContains: "قصرالنيل" },
  "الدقي": { gov: "الجيزه", cityContains: "قسم الدقي" },
  "منشأه القناطر": { gov: "الجيزه", cityContains: "منشأهالقناطر" },
};

export interface ResolveResult {
  matched: boolean;
  governorate: string;
  city: string;
  exact: boolean;
  reason: "exact" | "normalized_exact" | "alias" | "smart_prefix" | "contains" | "gov_only" | "unmatched";
  alternatives: Array<{ governorate: string; city: string }>;
}

const KIND_RANK: Record<EtaAddressEntry["kind"], number> = {
  qism: 0,
  madina: 1,
  markaz: 2,
  other: 3,
};

function sortPreferred(entries: EtaAddressEntry[]): EtaAddressEntry[] {
  return [...entries].sort((a, b) => {
    const kDiff = KIND_RANK[a.kind] - KIND_RANK[b.kind];
    if (kDiff !== 0) return kDiff;
    const aFirst = a.normCity.includes("اول") ? 0 : 1;
    const bFirst = b.normCity.includes("اول") ? 0 : 1;
    if (aFirst !== bFirst) return aFirst - bFirst;
    return a.city.length - b.city.length;
  });
}

export function resolveEtaGovernorate(rawGov?: string | null): string | null {
  const raw = (rawGov || "").trim();
  if (!raw) return null;
  if (raw in ETA_EGYPT_ADDRESSES) return raw;
  const norm = normalizeArabic(raw);
  const found = ETA_GOVERNORATES.find((g) => normalizeArabic(g) === norm);
  if (found) return found;
  const partial = ETA_GOVERNORATES.find((g) => normalizeArabic(g).includes(norm) || norm.includes(normalizeArabic(g)));
  return partial || null;
}

function normalizeOrdinalCity(normCity: string): string {
  // Convert reversed "<name> اول/ثان/ثاني/ثالث" -> "اول/ثاني/ثالث <name>"
  // Note: JS \b does not work on Arabic letters, so match whitespace/string edges explicitly.
  const rev = normCity.match(/^(.+?)\s+(اول|ثان|ثاني|ثالث|رابع)$/);
  const s = rev ? `${rev[2]} ${rev[1]}` : normCity;
  return s.replace(/(^|\s)ثان(?=\s|$)/g, "$1ثاني").trim();
}

function stripParens(raw: string): string {
  return raw.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
}

function extractParenText(raw: string): string {
  const m = raw.match(/\(([^)]+)\)/);
  return m ? m[1].trim() : "";
}

function normalizeCityKey(s: string): string {
  return s
    .replace(/^(قسم|مركز|مدينه)\s+/, "")
    .replace(/(^|\s)ثان(?=\s|$)/g, "$1ثاني")
    .replace(/(^|\s)مدينه\s+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Smartly resolves any user-typed Egyptian governorate/city (e.g. "الجيزة" + "الدقي" OR just "الدقي")
 * into the EXACT verbatim ETA dropdown strings (e.g. governorate: "الجيزه", city: "قسم الدقى").
 */
export function resolveEtaAddress(rawGov?: string | null, rawCity?: string | null): ResolveResult {
  const gInput = (rawGov || "").trim();
  const cInput = (rawCity || "").trim();
  const matchedGov = resolveEtaGovernorate(gInput);

  // 1) Exact verbatim hit
  if (matchedGov && cInput && ETA_EGYPT_ADDRESSES[matchedGov]?.includes(cInput)) {
    return {
      matched: true,
      governorate: matchedGov,
      city: cInput,
      exact: true,
      reason: "exact",
      alternatives: [],
    };
  }

  const normCity = normalizeArabic(cInput);
  const pool = matchedGov
    ? ETA_ADDRESS_ENTRIES.filter((e) => e.governorate === matchedGov)
    : ETA_ADDRESS_ENTRIES;

  if (!normCity) {
    if (matchedGov) {
      const preferred = sortPreferred(pool)[0];
      return {
        matched: true,
        governorate: matchedGov,
        city: preferred.city,
        exact: false,
        reason: "gov_only",
        alternatives: sortPreferred(pool).slice(0, 8).map((e) => ({ governorate: e.governorate, city: e.city })),
      };
    }
    return { matched: false, governorate: gInput, city: cInput, exact: false, reason: "unmatched", alternatives: [] };
  }

  // 2) Normalized exact city name match (handles ه/ة, ي/ى, hamza, tatweels, double spaces)
  const normExact = sortPreferred(pool.filter((e) => e.normCity === normCity));
  if (normExact.length > 0) {
    return {
      matched: true,
      governorate: normExact[0].governorate,
      city: normExact[0].city,
      exact: false,
      reason: "normalized_exact",
      alternatives: normExact.slice(0, 8).map((e) => ({ governorate: e.governorate, city: e.city })),
    };
  }

  // 3) Match core/prefix/reversed-ordinal inside the matched governorate BEFORE global aliases
  //    (fixes "القاهرة / الساحل" -> "قسم الساحل" instead of Matrouh's "الساحل الشمالي"!)
  const cityCandidates = [
    normCity,
    normalizeOrdinalCity(normCity),
    normalizeArabic(stripParens(cInput)),
    normalizeOrdinalCity(normalizeArabic(stripParens(cInput))),
  ].filter((v, idx, arr) => v && arr.indexOf(v) === idx);

  for (const cand of cityCandidates) {
    const candKey = normalizeCityKey(cand);
    const coreMatches = sortPreferred(
      pool.filter((e) => {
        const eNoPrefix = e.normCity.replace(/^(قسم|مركز|مدينه)\s+/, "").trim();
        const eKey = normalizeCityKey(e.normCity);
        return (
          e.normCity === cand ||
          eNoPrefix === cand ||
          e.coreCity === cand ||
          eKey === candKey
        );
      })
    );
    if (coreMatches.length > 0) {
      return {
        matched: true,
        governorate: coreMatches[0].governorate,
        city: coreMatches[0].city,
        exact: false,
        reason: "smart_prefix",
        alternatives: coreMatches.slice(0, 8).map((e) => ({ governorate: e.governorate, city: e.city })),
      };
    }
  }

  // 4) Check curated common Egyptian aliases — respect explicit governorate when given
  for (const cand of cityCandidates) {
    const alias = COMMON_ALIASES[cand];
    if (alias && (!matchedGov || !alias.gov || resolveEtaGovernorate(alias.gov) === matchedGov)) {
      const aliasPool = alias.gov
        ? ETA_ADDRESS_ENTRIES.filter((e) => e.governorate === alias.gov)
        : pool;
      const hit = aliasPool.find((e) => e.normCity.includes(alias.cityContains));
      if (hit) {
        const siblings = sortPreferred(
          aliasPool.filter((e) => e.coreCity === hit.coreCity || e.normCity.includes(cand))
        );
        return {
          matched: true,
          governorate: hit.governorate,
          city: hit.city,
          exact: false,
          reason: "alias",
          alternatives: siblings.slice(0, 8).map((e) => ({ governorate: e.governorate, city: e.city })),
        };
      }
    }
  }

  // 5) Substring match inside the governorate pool (e.g. "الابراهيمية باب شرق" -> "قسم باب شرقى")
  const parenRaw = extractParenText(cInput);
  const tokenChecks = [...cityCandidates];
  if (parenRaw) tokenChecks.push(normalizeArabic(parenRaw));
  for (const cand of tokenChecks) {
    const containsMatches = sortPreferred(
      pool.filter((e) => {
        const eNoPrefix = e.normCity.replace(/^(قسم|مركز|مدينه)\s+/, "").trim();
        return e.normCity.includes(cand) || (eNoPrefix.length >= 4 && cand.includes(eNoPrefix));
      })
    );
    if (containsMatches.length > 0) {
      return {
        matched: true,
        governorate: containsMatches[0].governorate,
        city: containsMatches[0].city,
        exact: false,
        reason: "contains",
        alternatives: containsMatches.slice(0, 8).map((e) => ({ governorate: e.governorate, city: e.city })),
      };
    }
  }

  // 6) Fallback: if governorate was wrong/blank, try full Egypt list
  if (matchedGov) {
    const globalHit = resolveEtaAddress("", cInput);
    if (globalHit.matched) return globalHit;
  }

  return {
    matched: false,
    governorate: matchedGov || gInput,
    city: cInput,
    exact: false,
    reason: "unmatched",
    alternatives: [],
  };
}

export function searchEtaAddresses(queryText: string, govFilter?: string | null, limit = 12) {
  const normQ = normalizeArabic(queryText);
  const g = resolveEtaGovernorate(govFilter);
  const base = g ? ETA_ADDRESS_ENTRIES.filter((e) => e.governorate === g) : ETA_ADDRESS_ENTRIES;
  if (!normQ) return sortPreferred(base).slice(0, limit);

  const alias = COMMON_ALIASES[normQ];
  const scored: Array<{ entry: EtaAddressEntry; score: number }> = [];
  for (const e of base) {
    let score = 0;
    if (e.normCity === normQ) score = 100;
    else if (alias && e.governorate === alias.gov && e.normCity.includes(alias.cityContains)) score = 95;
    else if (e.coreCity === normQ) score = 90 - KIND_RANK[e.kind];
    else if (e.normCity.includes(normQ)) score = 70 - KIND_RANK[e.kind];
    else if (e.normGov.includes(normQ)) score = 40 - KIND_RANK[e.kind];
    if (score > 0) scored.push({ entry: e, score });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => ({ governorate: s.entry.governorate, city: s.entry.city, kind: s.entry.kind }));
}
