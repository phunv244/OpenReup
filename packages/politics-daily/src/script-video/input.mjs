/**
 * script_to_video: chuẩn hoá + kiểm đầu vào → { doc, opts }. Thuần (chỉ đọc doc_path nếu có), lỗi ném ScriptVideoError(code).
 * Lược đồ cảnh giữ nguyên openreup.scenes/1; kind chỉ history|video; M1 chỉ 16:9.
 */
import { readFile, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SCENES_SCHEMA } from "../video/scene-schema.mjs";

export class ScriptVideoError extends Error {
  constructor(code, message, details = []) { super(message); this.name = "ScriptVideoError"; this.code = code; this.details = details; }
}
/** Mã lỗi có trong CODE_MODE.md. */
export const DOCUMENTED_CODES = Object.freeze(new Set(["E_ARG", "E_DOC", "E_SOURCE_BLOCKED", "E_CREDIT_MISSING", "E_MEDIA", "E_FILE", "E_PLAN", "E_MAP", "E_RANGE", "E_RUN", "E_MAP_TITLE_LONG", "E_MAP_TITLE_GAP", "E_GEO_SHA", "E_GEO_VNM", "E_GEO_PATH"]));
/** Thông điệp lỗi gửi ra ngoài: bỏ traceback Python, thay thư mục home bằng "~" (chỉ khi là đoạn đường dẫn trọn vẹn), giới hạn 1500 ký tự. */
export function scrubMessage(msg) {
  const home = os.homedir();
  const clean = String(msg).replace(/Traceback \(most recent call last\):[\s\S]*/, "");
  const re = home.length > 1 ? new RegExp(`${home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[/\\s"'\`:,;)\\]}]|$)`, "g") : null;
  return (re ? clean.replace(re, "~") : clean).trim().slice(0, 1500);
}
/** Áp scrubMessage cho mọi chuỗi trong `details` (đệ quy), để traceback/home không lọt qua đường details. */
const scrubDeep = (v) => (typeof v === "string" ? scrubMessage(v) : Array.isArray(v) ? v.map(scrubDeep) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrubDeep(x)])) : v);
/** Tải trọng `@@ERROR` của CLI: mã không có tài liệu (ENOENT, EACCES, ERR_*…) được gói thành E_RUN; mã gốc nằm ở details[0].original_code. */
export function errorPayload(e) {
  const known = DOCUMENTED_CODES.has(e?.code), details = Array.isArray(e?.details) ? e.details : [];
  return { code: known ? e.code : "E_RUN", message: scrubMessage(e?.message ?? String(e)), details: scrubDeep((known ? details : [{ original_code: e?.code ?? null, original_name: e?.name ?? null }, ...details]).slice(0, 10)) };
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
const nfc = (v) => (typeof v === "string" ? v.normalize("NFC") : v);

/** Ngày hôm nay theo giờ Việt Nam, YYYY-MM-DD. */
export const todayVN = (now = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(now);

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
  const voice = raw.voice ?? doc.voice ?? DEFAULTS.voice;
  if (typeof voice !== "string" || !/^[A-Za-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z0-9]+Neural$/.test(voice)) bad("E_ARG", `voice không hợp lệ "${voice}"`);
  const rate = raw.rate ?? DEFAULTS.rate;
  if (typeof rate !== "string" || !/^[+-]\d{1,3}%$/.test(rate)) bad("E_ARG", `rate phải dạng +10% hoặc -5%, nhận "${rate}"`);
  if (Number.parseInt(rate, 10) < RATE_MIN || Number.parseInt(rate, 10) > RATE_MAX) bad("E_ARG", `rate phải trong ${RATE_MIN}%…+${RATE_MAX}%, nhận "${rate}"`);
  const p = raw.pacing ?? {}, minSec = p.min_sec ?? DEFAULTS.pacing.minSec, maxSec = p.max_sec ?? DEFAULTS.pacing.maxSec;
  if (![minSec, maxSec].every((x) => typeof x === "number" && Number.isFinite(x) && x > 0) || minSec >= maxSec) bad("E_ARG", `pacing cần 0 < min_sec < max_sec, nhận ${minSec}/${maxSec}`);
  const concurrency = raw.concurrency ?? DEFAULTS.concurrency;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) bad("E_ARG", `concurrency phải là số nguyên 1–4, nhận ${concurrency}`);
  const jobId = raw.job_id ?? `s2v-${now.toISOString().replace(/\D/g, "").slice(0, 14)}`;
  if (typeof jobId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(jobId)) bad("E_ARG", `job_id không hợp lệ "${jobId}" (A-Z a-z 0-9 _ -, ≤ 64)`);

  const scenes = doc.scenes.map((s) => (isObj(s) ? { ...s, narration: nfc(s.narration), caption: nfc(s.caption) ?? s.caption } : s));
  return {
    doc: { ...doc, schema: doc.schema ?? SCENES_SCHEMA, aspect, kind, voice, date: doc.date ?? todayVN(now), scenes },
    opts: { voice, rate, pacing: { minSec, maxSec }, concurrency, jobId },
  };
}
