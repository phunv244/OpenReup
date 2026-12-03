/**
 * Định dạng kịch bản v2 ("openreup.politics-script/2"): hằng số, kiểu dữ liệu (JSDoc) và các hàm thuần dùng chung.
 * Mỗi câu (segment) gắn đúng 1 hình; "cảnh" là các câu liền nhau dùng chung một hình.
 *
 * @typedef {{ ref: string, motion: "zoom_in"|"zoom_out"|"pan_l"|"pan_r"|"still", focus?: [number, number], alt?: string[] }} SegmentVisual
 * @typedef {{ type: "none"|"lower_third"|"quote"|"fact"|"map"|"headlines", party?: string, lines?: string[] }} SegmentOverlay
 * @typedef {{ id: string, topic_id: string|null, section: string, text: string, source_ids: string[], visual: SegmentVisual,
 *   overlay: SegmentOverlay, subtitle_chunks: string[], duration?: number, quote?: boolean }} Segment
 * @typedef {{ id: string, kind: "image"|"video"|"graphic", file: string|null, match: string, author: string, license: string,
 *   credit_text: string, source_page: string|null, illustration: boolean, depicts?: string }} ScriptVisual
 */

export const SCRIPT_SCHEMA = "openreup.politics-script/2";
export const SECTIONS = ["intro", "headlines", "title", "body", "background", "analysis", "parties", "watch_next", "outro"];
/** Thứ tự các phần trong một tin (long), theo thiết kế mục 3.2 quy tắc 5. */
export const TOPIC_SECTION_ORDER = ["title", "body", "background", "parties", "analysis", "watch_next"];
/** Phần nêu sự kiện/nhận định nên có nguồn (source_ids không rỗng). */
export const SOURCED_SECTIONS = ["body", "background", "parties", "analysis"];
export const MOTIONS = ["zoom_in", "zoom_out", "pan_l", "pan_r", "still"];
export const OVERLAY_TYPES = ["none", "lower_third", "quote", "fact", "map", "headlines"];

export const SCENE_MIN_S = 5;
export const SCENE_MAX_S = 8;
export const MAX_SCENES_PER_VISUAL = 2;
export const NGRAM = 8;

/** Cấu hình theo format: khoảng thời lượng tổng (giây) và giới hạn phụ đề (ký tự/dòng, số dòng). */
export const FORMATS = {
  long: { minSec: 8 * 60, maxSec: 15 * 60, subtitleMaxChars: 42, subtitleMaxLines: 2, targetWordsPerTopic: [260, 340], wordBudgetPerTopic: 220 },
  short: { minSec: 60, maxSec: 120, subtitleMaxChars: 28, subtitleMaxLines: 2, targetWordsPerTopic: [45, 70] },
};

/** Tốc độ đọc ước tính (từ/giây) của giọng vi-VN ở rate +10%; chỉ dùng khi chưa có thời lượng TTS thật. */
export const WORDS_PER_SEC = 2.7;

export const words = (text) => String(text).trim().split(/\s+/).filter(Boolean);
export const estimateSeconds = (text) => Math.round((words(text).length / WORDS_PER_SEC) * 10) / 10;
/** Thời lượng của câu: số đo thật (`duration`) nếu có, không thì ước tính. */
export const segmentSeconds = (seg) => (typeof seg.duration === "number" && seg.duration > 0 ? seg.duration : estimateSeconds(seg.text));

/** "2026-12-03T11:15:00+07:00" → "11:15 03/12" (giờ Việt Nam). */
export function formatUpdatedVN(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`updated_at không hợp lệ: ${iso}`);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute} ${p.day}/${p.month}`;
}

/** Tên đầu báo duy nhất (giữ thứ tự), tối đa `max`. */
export const outletNames = (sources, max = 4) => [...new Set(sources.map((s) => s.outlet))].slice(0, max);

/** Dòng nguồn trên hình: "BBC News · Reuters · cập nhật 11:15 03/12 (giờ VN)". Giờ lấy từ `topic.updatedAt`. */
export function buildSourcesLine(topic) {
  return `${outletNames(topic.sources).join(" · ")} · cập nhật ${formatUpdatedVN(topic.updatedAt)} (giờ VN)`;
}

/** Dòng ghi công trên hình: tác giả + giấy phép, KHÔNG có URL (URL nằm trong credits.json). */
export function buildCreditText(v) {
  const label = v.kind === "video" ? "Video" : v.kind === "graphic" ? "Đồ họa" : "Ảnh";
  const base = `${label}: ${String(v.author).trim()} · ${String(v.license).trim()}`;
  return v.match === "illustration" ? `Ảnh minh họa · ${base.replace(/^Ảnh: /, "")}` : base;
}

/** Hình trong script từ phần tử `topic.visuals[]` của brief (chưa tải: file = null). */
const AUTHOR_ALIASES = { "kremlin.ru": "Kremlin.ru", "mfa.gov.ua": "Bộ Ngoại giao Ukraine", "president.gov.ua": "Văn phòng Tổng thống Ukraine", "council.gov.ru": "Hội đồng Liên bang Nga" };
/** Tác giả để HIỂN THỊ trên hình: nếu Commons ghi tác giả là một URL thì đổi thành tên, URL thật nằm ở credits.json. */
export function displayAuthor(author) {
  const a = String(author ?? "").trim();
  if (!/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+\/?$/i.test(a)) return a;
  let host = "";
  try { host = new URL(/^https?:/i.test(a) ? a : `https://${a}`).hostname.replace(/^www\./, ""); } catch { return a.replace(/^https?:\/\//i, "").replace(/[/.]/g, " ").trim(); }
  return AUTHOR_ALIASES[host] ?? host; // domain lạ giữ nguyên, không bịa tên
}

/** Tác giả + dòng ghi công đúng như hiển thị trên hình; truyền vào resolveAssets({ present }) để credits.json khớp thẻ trên hình. */
export function presentCredit(c) {
  const author = displayAuthor(c.author_raw ?? c.author);
  return { author, credit_text: buildCreditText({ kind: c.kind, match: c.match, author, license: c.license }) };
}

export const toScriptVisual = (v) => ({
  id: v.id, kind: v.kind, file: null, match: v.match, author: displayAuthor(v.author), author_raw: v.author, license: v.license,
  credit_text: buildCreditText({ ...v, author: displayAuthor(v.author) }), source_page: v.source_page, illustration: v.match === "illustration", depicts: v.depicts,
});

/** Hình đồ họa tự tạo (không cần giấy phép ngoài), dùng cho intro/headlines/outro hoặc khi chủ đề thiếu hình. */
export const graphicVisual = (id, depicts) => ({
  id, kind: "graphic", file: null, match: "context", author: "OpenReup", license: "Đồ họa tự tạo",
  credit_text: "Đồ họa: OpenReup", source_page: null, illustration: false, depicts,
});
