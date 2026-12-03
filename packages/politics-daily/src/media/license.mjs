/** Kiểm giấy phép hình từ metadata Wikimedia Commons. Chỉ nhận PD/CC0/CC BY/CC BY-SA; từ chối NC/ND/fair use. */

const strip = (s) => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim();

const REJECT = /\b(NC|ND)\b|non-?commercial|no ?deriv|fair use|non-free|all rights reserved|copyrighted free use/i;
const ACCEPT = /^(CC0|Public domain|PD[- ]|CC BY(-SA)?\b|Attribution)/i;

/** @returns {{ok:boolean, reason?:string, license?:string, licenseUrl?:string, author?:string, requiresAttribution?:boolean}} */
export function checkLicense(extmetadata = {}) {
  const short = strip(extmetadata.LicenseShortName?.value);
  const url = strip(extmetadata.LicenseUrl?.value);
  const author = strip(extmetadata.Artist?.value);
  if (!short) return { ok: false, reason: "no-license" };
  if (REJECT.test(short) || REJECT.test(strip(extmetadata.UsageTerms?.value))) return { ok: false, reason: `rejected:${short}` };
  if (!ACCEPT.test(short)) return { ok: false, reason: `unsupported:${short}` };
  if (/^CC BY/i.test(short) && !/^CC BY(-SA)? [0-9]/i.test(short)) return { ok: false, reason: `unsupported:${short}` };
  const fallbackUrl = /^CC0/i.test(short) ? "https://creativecommons.org/publicdomain/zero/1.0/" : /^(Public domain|PD)/i.test(short) ? "https://creativecommons.org/publicdomain/mark/1.0/" : "";
  const requiresAttribution = /^CC BY/i.test(short);
  return { ok: true, license: short, licenseUrl: url || fallbackUrl, author: author || "Unknown", requiresAttribution };
}

export { strip as stripHtml };
