/**
 * script_to_video: chuẩn hoá + kiểm đầu vào → { doc, opts }. Thuần (chỉ đọc doc_path nếu có), lỗi ném ScriptVideoError(code).
 * Lược đồ cảnh giữ nguyên openreup.scenes/1; kind chỉ history|video; M1 chỉ 16:9.
 */
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { SCENES_SCHEMA } from "../video/scene-schema.mjs";
import { hasTags, taggedSentences } from "../speech-tags.mjs";
import { applyPronunciations, resolveTiming } from "./timing.mjs";

export class ScriptVideoError extends Error {
  constructor(code, message, details = []) { super(message); this.name = "ScriptVideoError"; this.code = code; this.details = details; }
}
/** Mã lỗi có trong CODE_MODE.md. */
export const DOCUMENTED_CODES = Object.freeze(new Set(["E_ARG", "E_DOC", "E_SOURCE_BLOCKED", "E_CREDIT_MISSING", "E_MEDIA", "E_FILE", "E_PLAN", "E_MAP", "E_RANGE", "E_RUN", "E_MAP_TITLE_LONG", "E_MAP_TITLE_GAP", "E_GEO_SHA", "E_GEO_VNM", "E_GEO_PATH", "E_VOICE_NOT_FOUND", "E_TTS_ENGINE", "E_TTS_OFFLINE", "E_TTS_EMPTY", "E_TTS_RUN"]));
/** Tải trọng `@@ERROR` của CLI: mã không có tài liệu (ENOENT, EACCES, ERR_*…) được gói thành E_RUN; mã gốc nằm ở details[0].original_code. */
export function errorPayload(e) {
  const known = DOCUMENTED_CODES.has(e?.code), details = Array.isArray(e?.details) ? e.details : [];
  return { code: known ? e.code : "E_RUN", message: e?.message ?? String(e), details: (known ? details : [{ original_code: e?.code ?? null, original_name: e?.name ?? null }, ...details]).slice(0, 10) };
}
export const DEFAULTS = Object.freeze({ voice: "vi-VN-NamMinhNeural", rate: "+0%", pacing: Object.freeze({ minSec: 3, maxSec: 20 }), concurrency: 1, kind: "history" });
const KINDS_OK = ["history", "video"];
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const RATE_MIN = -50, RATE_MAX = 100; // % so với tốc độ đọc mặc định; ngoài khoảng này giọng méo hoặc edge-tts từ chối ở pha TTS

/** realpath của đường dẫn có thể chưa tồn tại: phân giải tổ tiên gần nhất đã có rồi nối phần còn lại (như validate.mjs). */
async function realpathLoose(p) {
  let cur = path.resolve(p), rest = "";
  for (;;) {
    try { return path.join(await realpath(cur), rest); } catch (e) {
      if (e.code !== "ENOENT" && e.code !== "ENOTDIR") throw e;
      const up = path.dirname(cur);
      if (up === cur) return path.resolve(p);
      rest = path.join(path.basename(cur), rest); cur = up;
    }
  }
}
const EDGE_VOICE = /^[A-Za-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z0-9]+Neural$/;
const VIENEU_PRESET = /^vieneu:(?=[\p{L}\p{N}])[\p{L}\p{N} _-]{1,40}(?<=[\p{L}\p{N}_-])$/u;
const VIENEU_CLONE = /^vieneu-clone:[a-z0-9_-]{1,40}$/;
/** Giọng VieNeu (preset hoặc clone); còn lại là edge-tts. */
export const isVieneu = (voice) => /^vieneu(-clone)?:/.test(voice);
const VOICE_FORMS = "xx-XX-<Tên>Neural (edge-tts), vieneu:<preset> hoặc vieneu-clone:<slug a-z 0-9 _ ->";

const nfc = (v) => (typeof v === "string" ? v.normalize("NFC") : v);

/** Ngày hôm nay theo giờ Việt Nam, YYYY-MM-DD. */
export const todayVN = (now = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(now);

/** Số câu như narrate.mjs (tách theo . ! ? …, tag cảm xúc không tính là câu). */
const sentenceCount = (t) => taggedSentences(t).length;

/** Kiểm trường lời đọc riêng + nhịp: scenes[i].tts_text (chuỗi, cùng số câu với narration), doc.pronunciations ({từ: cách đọc}), doc.timing. Trả danh sách lỗi có vị trí. */
export function checkSpeechFields(doc) {
  const errs = [];
  doc.scenes.forEach((s, i) => {
    if (!isObj(s)) return;
    for (const field of ["narration", "tts_text"]) if (hasTags(s[field]) && !sentenceCount(s[field])) errs.push(`scenes[${i}].${field}: chỉ có tag cảm xúc, không có chữ để đọc`);
    if (s.tts_text == null) return;
    if (typeof s.tts_text !== "string" || !s.tts_text.trim()) return errs.push(`scenes[${i}].tts_text: phải là chuỗi không rỗng`);
    if (sentenceCount(s.tts_text) !== sentenceCount(s.narration ?? "")) errs.push(`scenes[${i}].tts_text: ${sentenceCount(s.tts_text)} câu ≠ ${sentenceCount(s.narration ?? "")} câu của narration (mỗi câu đọc phải ứng với một câu phụ đề)`);
  });
  if (doc.pronunciations != null && (!isObj(doc.pronunciations) || !Object.values(doc.pronunciations).every((v) => typeof v === "string" && v.trim()))) errs.push("pronunciations: phải là đối tượng { từ: cách đọc } với cách đọc là chuỗi không rỗng");
  if (doc.timing != null) errs.push(...resolveTiming(doc.timing).errors);
  if (!errs.length && isObj(doc.pronunciations)) doc.scenes.forEach((s, i) => { if (isObj(s) && s.tts_text == null && typeof s.narration === "string" && sentenceCount(applyPronunciations(s.narration, doc.pronunciations)) !== sentenceCount(s.narration)) errs.push(`pronunciations: cách đọc làm đổi số câu ở scenes[${i}].narration (không dùng dấu . ! ? … trong cách đọc)`); });
  return errs;
}

/** @param {object} raw  { doc | doc_path, aspect?, voice?, rate?, pacing?: {min_sec,max_sec}, concurrency?, job_id? } */
export async function normalizeInput(raw, { allowedDirs = [], now = new Date() } = {}) {
  const bad = (code, msg, details) => { throw new ScriptVideoError(code, msg, details); };
  if (!isObj(raw)) bad("E_ARG", "đầu vào phải là object");
  if ((raw.doc == null) === (raw.doc_path == null)) bad("E_ARG", "cần đúng một trong doc hoặc doc_path");
  let doc = raw.doc;
  if (raw.doc_path != null) {
    const p = await realpathLoose(String(raw.doc_path)); // realpath: symlink trỏ ra ngoài vùng cho phép bị chặn (nhất quán với validate.mjs)
    const roots = await Promise.all(allowedDirs.map((d) => realpathLoose(d)));
    if (!/\.json$/i.test(p) || !roots.some((d) => { const r = path.relative(d, p); return r && !r.startsWith("..") && !path.isAbsolute(r); })) bad("E_ARG", "doc_path phải là tệp .json trong thư mục cho phép");
    let text;
    try { text = await readFile(p, "utf8"); } catch (e) { bad("E_ARG", `không đọc được doc_path (${e.code ?? "lỗi đọc"})`); }
    try { doc = JSON.parse(text); } catch { bad("E_ARG", "doc_path không phải JSON hợp lệ"); } // không đưa thông điệp của JSON.parse: nó trích nội dung tệp
  }
  if (!isObj(doc) || !Array.isArray(doc.scenes) || !doc.scenes.length) bad("E_DOC", "doc phải có scenes không rỗng");
  const aspect = raw.aspect ?? doc.aspect ?? "16:9";
  if (aspect !== "16:9") bad("E_ARG", `aspect "${aspect}" chưa hỗ trợ (M1 chỉ 16:9; 9:16 ở M2)`);
  const kind = doc.kind ?? DEFAULTS.kind;
  if (!KINDS_OK.includes(kind)) bad("E_ARG", `kind phải thuộc ${KINDS_OK.join("|")}, nhận "${kind}"`);
  const voice = nfc(raw.voice ?? doc.voice ?? DEFAULTS.voice);
  if (typeof voice !== "string" || !(EDGE_VOICE.test(voice) || VIENEU_PRESET.test(voice) || VIENEU_CLONE.test(voice))) bad("E_ARG", `voice không hợp lệ "${voice}"; dạng hợp lệ: ${VOICE_FORMS}`);
  const rate = raw.rate ?? DEFAULTS.rate;
  if (typeof rate !== "string" || !/^[+-]\d{1,3}%$/.test(rate)) bad("E_ARG", `rate phải dạng +10% hoặc -5%, nhận "${rate}"`);
  if (Number.parseInt(rate, 10) < RATE_MIN || Number.parseInt(rate, 10) > RATE_MAX) bad("E_ARG", `rate phải trong ${RATE_MIN}%…+${RATE_MAX}%, nhận "${rate}"`);
  const p = raw.pacing ?? {}, minSec = p.min_sec ?? DEFAULTS.pacing.minSec, maxSec = p.max_sec ?? DEFAULTS.pacing.maxSec;
  if (![minSec, maxSec].every((x) => typeof x === "number" && Number.isFinite(x) && x > 0) || minSec >= maxSec) bad("E_ARG", `pacing cần 0 < min_sec < max_sec, nhận ${minSec}/${maxSec}`);
  const concurrency = raw.concurrency ?? DEFAULTS.concurrency;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) bad("E_ARG", `concurrency phải là số nguyên 1–4, nhận ${concurrency}`);
  const jobId = raw.job_id ?? `s2v-${now.toISOString().replace(/\D/g, "").slice(0, 14)}`;
  if (typeof jobId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(jobId)) bad("E_ARG", `job_id không hợp lệ "${jobId}" (A-Z a-z 0-9 _ -, ≤ 64)`);

  const scenes = doc.scenes.map((s) => (isObj(s) ? { ...s, narration: nfc(s.narration), caption: nfc(s.caption) ?? s.caption, ...(typeof s.tts_text === "string" ? { tts_text: nfc(s.tts_text) } : {}) } : s));
  const extra = checkSpeechFields({ ...doc, scenes });
  if (extra.length) bad("E_DOC", `tài liệu cảnh lỗi: ${extra.slice(0, 5).join("; ")}`, extra.map((message) => ({ code: "E_FIELD", message })));
  const timing = doc.timing != null ? resolveTiming(doc.timing).timing : undefined;
  return {
    doc: { ...doc, ...(timing ? { timing } : {}), schema: doc.schema ?? SCENES_SCHEMA, aspect, kind, voice, date: doc.date ?? todayVN(now), scenes },
    opts: { voice, rate, pacing: { minSec, maxSec }, concurrency, jobId, ...(raw.cache_tags === true ? { cacheTags: true } : {}) },
  };
}
