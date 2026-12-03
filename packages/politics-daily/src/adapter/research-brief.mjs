/**
 * Adapter đọc bản tin chính trị của Research (03-reports/politics-daily/<date>.json):
 * kiểm schema (fail-closed, xem validate.mjs), chỉ chấp nhận verification.status = approved, ghi sha256, map sang dạng nội bộ.
 * Schema v1.1: topic.visual_assets[] (hình/clip đã đối chiếu giấy phép) được map sang mô hình visuals nội bộ.
 * Trường tùy chọn topic.visuals[] (đề xuất cũ của TechLead, không có trong schema) vẫn được tách ra, kiểm riêng và gộp.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { validateSchema } from "./validate.mjs";

export class BriefError extends Error {
  /** @param {"not_found"|"invalid_json"|"not_approved"|"schema"|"date_mismatch"|"refs"|"visuals"} code */
  constructor(code, message, details = []) {
    super(message);
    this.name = "BriefError";
    this.code = code;
    this.details = details;
  }
}

const VISUAL_KINDS = ["image", "video"];
const VISUAL_MATCHES = ["event", "person", "place", "context", "illustration"];
const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";
// Nguồn hình bị cấm theo quy định dự án (ảnh agency / ảnh trong bài báo).
const BANNED_HOSTS = /(^|\.)(reuters\.com|reutersmedia\.net|apnews\.com|ap\.org|apimages\.com|afp\.com|afpforum\.com|gettyimages\.[a-z.]+|getty\.edu|ttxvn\.vn|vnanet\.vn)$/i;
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ""; } };
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** Kiểm một phần tử topic.visuals[] (đề xuất mục 3.1 của TechLead). Trả danh sách lỗi dạng chuỗi. */
export function validateVisual(v, at) {
  const errs = [];
  if (v === null || typeof v !== "object" || Array.isArray(v)) return [`${at}: phải là object`];
  for (const k of ["id", "file_url", "source_page", "license", "author", "depicts"]) if (!nonEmpty(v[k])) errs.push(`${at}.${k}: thiếu hoặc rỗng`);
  if (!VISUAL_KINDS.includes(v.kind)) errs.push(`${at}.kind: phải thuộc ${VISUAL_KINDS.join("|")}`);
  if (!VISUAL_MATCHES.includes(v.match)) errs.push(`${at}.match: phải thuộc ${VISUAL_MATCHES.join("|")}`);
  for (const k of ["file_url", "source_page"]) {
    try { if (!/^https?:$/.test(new URL(v[k]).protocol)) throw new Error(); } catch { if (nonEmpty(v[k])) errs.push(`${at}.${k}: không phải URL http(s)`); }
  }
  for (const k of ["file_url", "source_page"]) if (nonEmpty(v[k]) && BANNED_HOSTS.test(hostOf(v[k]))) errs.push(`${at}.${k}: nguồn bị cấm (${hostOf(v[k])})`);
  if (v.fact_refs !== undefined && !(Array.isArray(v.fact_refs) && v.fact_refs.every((r) => nonEmpty(r) || Number.isInteger(r)))) errs.push(`${at}.fact_refs: phải là mảng chuỗi hoặc số nguyên`);
  if (v.taken_at !== undefined && !(nonEmpty(v.taken_at) && !Number.isNaN(Date.parse(v.taken_at)))) errs.push(`${at}.taken_at: không phải ngày hợp lệ`);
  if (v.trim !== undefined) {
    if (v.kind !== "video") errs.push(`${at}.trim: chỉ dùng cho kind=video`);
    else if (!(isNum(v.trim?.start) && isNum(v.trim?.end) && v.trim.start >= 0 && v.trim.end > v.trim.start)) errs.push(`${at}.trim: cần {start>=0, end>start} (giây)`);
  }
  return errs;
}

/** Loại visual_assets (schema Research) → { kind, match } của mô hình visuals nội bộ. */
const ASSET_KIND = { photo: "image", portrait: "image", map: "image", satellite: "image", diagram: "image", video: "video" };
const assetMatch = (a) => (a.kind === "portrait" ? "person" : a.kind === "map" || a.kind === "satellite" ? "place" : a.kind === "diagram" || a.is_archival ? "context" : "event");

/** visual_assets[i] → visual nội bộ. `depicts` lấy từ caption_vi; giữ nguyên các trường ghi công/giấy phép để hiển thị. */
export function mapVisualAsset(a) {
  const v = {
    id: a.id, kind: ASSET_KIND[a.kind], file_url: a.file_url, source_page: a.source_page, license: a.license, author: a.author,
    depicts: a.caption_vi, match: assetMatch(a), asset_kind: a.kind, match_note: a.match, license_url: a.license_url ?? null,
    attribution_line: a.attribution_line ?? null, is_archival: a.is_archival, checked_at: a.checked_at, origin: "visual_assets",
  };
  // taken_at trong schema là chuỗi tự do (vd. "08:29, 18 May 2021"): chỉ chuyển thành taken_at khi parse được, còn lại giữ nguyên chữ.
  if (nonEmpty(a.taken_at)) { if (/^\d{4}-\d{2}(-\d{2})?/.test(a.taken_at) && !Number.isNaN(Date.parse(a.taken_at))) v.taken_at = a.taken_at; else v.taken_at_text = a.taken_at; }
  if (nonEmpty(a.preview_url)) v.preview_url = a.preview_url;
  if (Number.isInteger(a.width)) v.width = a.width;
  if (Number.isInteger(a.height)) v.height = a.height;
  return v;
}

const mapTopic = (t, visuals) => ({
  id: t.id, rank: t.rank, title: t.title, shortTitle: t.short_title ?? t.title, region: t.region, trackedTheme: t.tracked_theme ?? null,
  summary: t.summary, background: t.background, parties: t.parties, facts: t.facts, significance: t.significance, watchNext: t.watch_next,
  hotness: t.hotness, visualKeywords: t.visual_keywords, sources: t.sources, updatedAt: t.updated_at, visuals,
  // Từ v1.1; với v1.0 là rỗng/null.
  narration: t.narration ?? null, readTimeMinutes: t.read_time_minutes ?? null, quotes: t.quotes ?? [], analysis: t.analysis ?? [], mapSuggestions: t.map_suggestions ?? [],
});

/**
 * Đọc, kiểm và map bản tin. Ném BriefError với `code` rõ ràng; không bao giờ trả bản chưa approved.
 * @param {{ file?: string, date?: string, briefDir?: string, schemaPath: string }} opts  `file` hoặc (`briefDir` + `date`).
 */
export async function loadApprovedBrief({ file, date, briefDir, schemaPath }) {
  const briefPath = file ?? (briefDir && date ? path.join(briefDir, `${date}.json`) : null);
  if (!briefPath) throw new Error("loadApprovedBrief cần `file` hoặc cả `briefDir` và `date`");

  let raw;
  try { raw = await readFile(briefPath); }
  catch (e) { throw new BriefError("not_found", `Chưa có bản tin Research: ${briefPath} (${e.code ?? e.message})`); }
  let brief;
  try { brief = JSON.parse(raw.toString("utf8")); }
  catch (e) { throw new BriefError("invalid_json", `Bản tin ${briefPath} không phải JSON hợp lệ: ${e.message}`); }

  // Trạng thái duyệt kiểm TRƯỚC schema để bản nháp dở dang báo đúng nguyên nhân.
  const status = brief?.verification?.status;
  if (status !== "approved") throw new BriefError("not_approved", `Bản tin ${briefPath} chưa approved (verification.status = ${JSON.stringify(status ?? null)}); chỉ dựng video từ bản approved.`);
  if (!nonEmpty(brief.verification.approved_at)) throw new BriefError("not_approved", `Bản tin ${briefPath} có status=approved nhưng thiếu verification.approved_at.`);

  let schema;
  try { schema = JSON.parse(await readFile(schemaPath, "utf8")); }
  catch (e) { throw new BriefError("schema", `Không đọc được schema ${schemaPath}: ${e.message}`); }

  // visuals[] chưa có trong schema (additionalProperties:false): tách ra, kiểm riêng.
  const visualsByTopic = new Map();
  const visualErrs = [];
  const stripped = { ...brief, topics: Array.isArray(brief.topics) ? brief.topics.map((t, i) => {
    if (t && typeof t === "object" && "visuals" in t) {
      const { visuals, ...rest } = t;
      if (!Array.isArray(visuals)) visualErrs.push(`$.topics[${i}].visuals: phải là mảng`);
      else {
        visuals.forEach((v, j) => visualErrs.push(...validateVisual(v, `$.topics[${i}].visuals[${j}]`)));
        visualsByTopic.set(i, visuals);
      }
      return rest;
    }
    return t;
  }) : brief.topics };

  const schemaErrs = validateSchema(stripped, schema);
  if (schemaErrs.length) throw new BriefError("schema", `Bản tin ${briefPath} sai schema (${schemaErrs.length} lỗi): ${schemaErrs.slice(0, 5).map((e) => `${e.path} ${e.message}`).join("; ")}`, schemaErrs);
  // visual_assets (v1.1) đã qua schema; map sang visuals nội bộ rồi kiểm chung với visuals[] cũ.
  brief.topics.forEach((t, i) => {
    const assets = (t.visual_assets ?? []).map(mapVisualAsset);
    assets.forEach((v, j) => visualErrs.push(...validateVisual(v, `$.topics[${i}].visual_assets[${j}]`)));
    const merged = [...(visualsByTopic.get(i) ?? []), ...assets];
    // Chỉ id có giá trị mới tham gia kiểm trùng; id thiếu/rỗng đã bị validateVisual báo riêng.
    const seen = new Set();
    merged.forEach((v) => {
      if (!nonEmpty(v?.id)) return;
      if (seen.has(v.id)) visualErrs.push(`$.topics[${i}]: id hình trùng "${v.id}"`);
      seen.add(v.id);
    });
    visualsByTopic.set(i, merged);
  });
  if (visualErrs.length) throw new BriefError("visuals", `topic.visuals[] sai (${visualErrs.length} lỗi): ${visualErrs.slice(0, 5).join("; ")}`, visualErrs);
  if (date && brief.date !== date) throw new BriefError("date_mismatch", `Bản tin ${briefPath} có date=${brief.date}, cần ${date}`);

  // Tham chiếu chéo: mọi source_ids phải có trong sources của chính chủ đề; ≥2 đầu báo khác nhau.
  const refErrs = [];
  brief.topics.forEach((t, i) => {
    const ids = new Set(t.sources.map((s) => s.id));
    if (ids.size !== t.sources.length) refErrs.push(`$.topics[${i}].sources: id nguồn bị trùng`);
    if (new Set(t.sources.map((s) => s.outlet)).size < 2) refErrs.push(`$.topics[${i}] (${t.id}): cần ≥2 đầu báo khác nhau`);
    for (const [list, name] of [[t.facts, "facts"], [t.parties, "parties"], [t.quotes ?? [], "quotes"], [t.analysis ?? [], "analysis"]]) {
      list.forEach((x, j) => x.source_ids.filter((id) => !ids.has(id)).forEach((id) => refErrs.push(`$.topics[${i}].${name}[${j}].source_ids: "${id}" không có trong sources`)));
    }
  });
  if (new Set(brief.topics.map((t) => t.id)).size !== brief.topics.length) refErrs.push("$.topics: id chủ đề bị trùng");
  if (refErrs.length) throw new BriefError("refs", `Tham chiếu nguồn sai (${refErrs.length} lỗi): ${refErrs.slice(0, 5).join("; ")}`, refErrs);

  return {
    date: brief.date,
    briefPath,
    sha256: createHash("sha256").update(raw).digest("hex"),
    status,
    approvedAt: brief.verification.approved_at,
    generatedAt: brief.generated_at,
    dataCutoff: brief.data_cutoff,
    editionNote: brief.edition_note ?? "",
    disclaimer: brief.disclaimer ?? "",
    topics: brief.topics.map((t, i) => mapTopic(t, visualsByTopic.get(i) ?? [])).sort((a, b) => a.rank - b.rank),
  };
}
