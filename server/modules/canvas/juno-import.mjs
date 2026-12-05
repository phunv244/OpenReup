/**
 * Kịch bản JSON của Juno → tài liệu cảnh openreup.scenes/1 cho script_to_video (M1) + danh sách câu cho node Đọc lời.
 * Trường `image.is_archival: true` đánh dấu ảnh tư liệu → nhãn "ẢNH TƯ LIỆU" trên hình; không có thì không gắn nhãn.
 * Hàm thuần: không đọc/ghi đĩa, không gọi mạng. Bảng chuyển đổi: doi-chieu-json-juno-m1-canvas.md.
 */
import { CanvasError, MAX_SCENES, SCRIPT_TOTAL_MAX, scriptTextOf, sentencesOf } from "./doc-builder.mjs";
export { SCRIPT_TOTAL_MAX };
// Quy tắc của bước dựng (M1) dùng lại nguyên hàm/hằng của politics-daily — chỉ các module thuần (không Remotion), không viết quy tắc thứ hai.
import { genericLayer, MARGIN_X, MEDIA_LABEL, W } from "../../../packages/politics-daily/src/media/cards.mjs";
import { textWidth } from "../../../packages/politics-daily/src/media/text-metrics.mjs";
import { creditTextOf } from "../../../packages/politics-daily/src/video/overlay-generic.mjs";
import { CAPTION_MAX } from "../../../packages/politics-daily/src/video/scene-schema.mjs";
import { applyPronunciations, checkRate, JUNO_TIMING, resolveTiming } from "../../../packages/politics-daily/src/script-video/timing.mjs";
import { checkSpeechFields } from "../../../packages/politics-daily/src/script-video/input.mjs";

/** Giới hạn nhịp cho kịch bản Juno: cảnh ước 20–40 s, mặc định M1 (20 s) sẽ báo E_PACING sau khi đã tốn TTS. */
export const JUNO_PACING = Object.freeze({ min_sec: 3, max_sec: 45 });

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v.trim() !== "";

/** Giới hạn rẻ, kiểm TRƯỚC mọi bước tốn thời gian (đo độ rộng chữ, regex): chặn đầu vào phình to trong tệp < 1 MB. */
export const JUNO_LIMITS = Object.freeze({ title: 200, field: 500, text: 5000, author: 200, pronunciations: 100, pron_key: 60, pron_value: 120 });
/** Host ảnh được M1 cho phép (khớp packages/politics-daily/config/media.json allowedHosts): kiểm lúc nạp để khỏi chờ TTS rồi mới E_SOURCE_BLOCKED. */
const IMAGE_HOSTS = Object.freeze(["commons.wikimedia.org", "upload.wikimedia.org", "thumb.wikimedia.org"]);
function imageUrlProblem(u) {
  let url;
  try { url = new URL(u.trim()); } catch { return "không phải URL hợp lệ"; }
  if (url.protocol !== "https:") return "phải là URL https";
  if (!IMAGE_HOSTS.includes(url.hostname.toLowerCase())) return `host "${url.hostname}" không được phép (chỉ ${IMAGE_HOSTS.join(", ")})`;
  return null;
}

/** Nhãn theo `image.kind` của Juno v2.2. */
export const KIND_LABEL = Object.freeze({ event: "ẢNH SỰ KIỆN", archive: "ẢNH TƯ LIỆU" });

/**
 * Đưa tên trường Juno v2.2 về tên PR #18 (hàm thuần, không sửa đầu vào). Cả hai bộ tên đều được nhận; tên PR #18 thắng khi có cả hai.
 *  image.kind "event"|"archive" → image.label (+ is_archival nếu chưa khai) · image.caption → image.credit_text · scenes[].narration_tts → tts_text
 *  pronunciation_guide [{text, say_as}] → pronunciations (gộp; trùng khoá thì `pronunciations` thắng). Trường lạ giữ nguyên (normalizeJuno sẽ bỏ).
 * Dữ liệu sai kiểu không bị ném ở đây: để nguyên cho collectProblems báo lỗi có vị trí.
 */
export function canonicalJuno(json) {
  if (!isPlainObject(json)) return json;
  const out = { ...json };
  if (Array.isArray(json.scenes)) {
    out.scenes = json.scenes.map((s) => {
      if (!isPlainObject(s)) return s;
      const n = { ...s };
      if (n.tts_text == null && n.narration_tts != null) n.tts_text = n.narration_tts;
      if (isPlainObject(s.image)) {
        const im = { ...s.image };
        if (im.label == null && Object.hasOwn(KIND_LABEL, im.kind)) im.label = KIND_LABEL[im.kind];
        if (im.is_archival == null && Object.hasOwn(KIND_LABEL, im.kind)) im.is_archival = im.kind === "archive";
        if (im.credit_text == null && im.caption != null) im.credit_text = im.caption;
        n.image = im;
      }
      return n;
    });
  }
  if (json.pronunciation_guide != null) {
    const g = json.pronunciation_guide;
    if (Array.isArray(g)) {
      const fromGuide = {};
      for (const e of g) if (isPlainObject(e) && typeof e.text === "string" && typeof e.say_as === "string" && e.text.trim()) fromGuide[e.text.trim()] = e.say_as.trim();
      if (isPlainObject(json.pronunciations) || json.pronunciations == null) out.pronunciations = { ...fromGuide, ...(json.pronunciations ?? {}) };
    }
  }
  return out;
}

/** Bản đã chuẩn hoá để lưu input/source.json: chỉ các trường adapter dùng, chuỗi đã trim (bỏ trường lạ). */
export function normalizeJuno(input) {
  const json = canonicalJuno(input);
  const t = (v) => (typeof v === "string" ? v.trim() : v);
  const pick = (o, ks) => Object.fromEntries(ks.filter((k) => o[k] !== undefined).map((k) => [k, t(o[k])]));
  return {
    ...pick(json, ["title", "date", "timing", "pronunciations"]),
    scenes: json.scenes.map((s) => ({ ...pick(s, ["narration", "on_screen_text", "topic", "visual_note", "duration_sec", "tts_text"]), image: pick(s.image, ["file_url", "page_url", "license", "license_url", "author", "is_archival", "label", "credit_text"]) })),
  };
}

/** Bỏ phần trong ngoặc đơn của tên tác giả để dòng ghi công trên hình không vượt bề rộng; tên đầy đủ giữ ở meta.author_full.
 *  Duyệt tuyến tính (không regex lùi): "(" không có ")" sau nó thì giữ nguyên; khoảng trắng đứng trước ngoặc bị bỏ cùng. */
export const shortAuthor = (author) => {
  const parts = [];
  let i = 0;
  while (i < author.length) {
    const open = author.indexOf("(", i);
    const close = open < 0 ? -1 : author.indexOf(")", open + 1);
    if (close < 0) { parts.push(author.slice(i)); break; }
    parts.push(author.slice(i, open).trimEnd());
    i = close + 1;
  }
  return parts.join("").replace(/\s+/g, " ").trim() || author.trim();
};

/** Gom mọi trường thiếu/sai kiểu thành một lỗi E_JUNO_FIELD, mỗi chi tiết có vị trí (vd. "scenes[2].image.file_url"). */
function collectProblems(json) {
  const bad = [];
  const need = (ok, where, why) => { if (!ok) bad.push(`${where}: ${why}`); };
  if (json === null || typeof json !== "object" || Array.isArray(json)) return ["(gốc): phải là đối tượng JSON"];
  need(isText(json.title), "title", "thiếu hoặc không phải chuỗi");
  need(!isText(json.title) || json.title.length <= JUNO_LIMITS.title, "title", `dài ${String(json.title).length} ký tự, tối đa ${JUNO_LIMITS.title}`);
  need(json.date == null || (typeof json.date === "string" && DATE_RE.test(json.date)), "date", "phải dạng YYYY-MM-DD");
  if (!Array.isArray(json.scenes) || !json.scenes.length) { bad.push("scenes: thiếu hoặc rỗng"); return bad; }
  json.scenes.forEach((s, i) => {
    const at = `scenes[${i}]`;
    if (s === null || typeof s !== "object") return bad.push(`${at}: phải là đối tượng`);
    need(isText(s.narration), `${at}.narration`, "thiếu hoặc rỗng");
    need(!isText(s.narration) || s.narration.length <= JUNO_LIMITS.text, `${at}.narration`, `dài ${String(s.narration).length} ký tự, tối đa ${JUNO_LIMITS.text}`);
    need(!isText(s.on_screen_text) || s.on_screen_text.length <= JUNO_LIMITS.field, `${at}.on_screen_text`, `dài ${String(s.on_screen_text).length} ký tự, tối đa ${JUNO_LIMITS.field}`);
    need(isText(s.on_screen_text), `${at}.on_screen_text`, "thiếu hoặc rỗng");
    need(s.duration_sec == null || (Number.isFinite(s.duration_sec) && s.duration_sec >= 0 && s.duration_sec <= JUNO_PACING.max_sec), `${at}.duration_sec`, `phải là số từ 0 đến ${JUNO_PACING.max_sec}`);
    const im = s.image;
    if (im === null || typeof im !== "object") return bad.push(`${at}.image: thiếu`);
    for (const k of ["file_url", "page_url", "license", "author", "license_url"]) need(!isText(im[k]) || im[k].length <= JUNO_LIMITS.field, `${at}.image.${k}`, `dài ${String(im[k]).length} ký tự, tối đa ${JUNO_LIMITS.field}`);
    for (const k of ["file_url", "page_url", "license", "author"]) need(isText(im[k]), `${at}.image.${k}`, "thiếu hoặc rỗng");
    if (isText(im.file_url)) { const why = imageUrlProblem(im.file_url); need(!why, `${at}.image.file_url`, why); }
    need(im.license_url == null || isText(im.license_url), `${at}.image.license_url`, "phải là chuỗi hoặc null");
    need(im.label == null || (isText(im.label) && im.label.trim().length <= LABEL_MAX), `${at}.image.label`, `phải là chuỗi 1–${LABEL_MAX} ký tự`);
    need(im.credit_text == null || (isText(im.credit_text) && im.credit_text.length <= JUNO_LIMITS.field), `${at}.image.credit_text`, `phải là chuỗi tối đa ${JUNO_LIMITS.field} ký tự`);
    need(s.tts_text == null || (isText(s.tts_text) && s.tts_text.length <= JUNO_LIMITS.text), `${at}.tts_text`, `phải là chuỗi tối đa ${JUNO_LIMITS.text} ký tự`);
    need(im.is_archival == null || typeof im.is_archival === "boolean", `${at}.image.is_archival`, "phải là true/false");
  });
  if (json.pronunciation_guide != null) {
    const g = json.pronunciation_guide;
    if (!Array.isArray(g)) bad.push("pronunciation_guide: phải là mảng [{ text, say_as }]");
    else g.slice(0, JUNO_LIMITS.pronunciations + 1).forEach((e, i) => need(isPlainObject(e) && isText(e.text) && typeof e.say_as === "string" && e.say_as.trim() !== "", `pronunciation_guide[${i}]`, "phải là { text, say_as } với cả hai là chuỗi không rỗng"));
  }
  need(json.timing == null || isPlainObject(json.timing), "timing", "phải là đối tượng");
  if (isPlainObject(json.timing) && json.timing.speech_rate != null) { const e = checkRate(json.timing.speech_rate); need(!e, "timing.speech_rate", e); }
  if (json.pronunciations != null) {
    const p = json.pronunciations;
    if (!isPlainObject(p)) bad.push("pronunciations: phải là đối tượng { từ: cách đọc }");
    else {
      const keys = Object.keys(p);
      need(keys.length <= JUNO_LIMITS.pronunciations, "pronunciations", `${keys.length} khoá, tối đa ${JUNO_LIMITS.pronunciations}`);
      for (const k of keys.slice(0, JUNO_LIMITS.pronunciations)) {
        need(k.length <= JUNO_LIMITS.pron_key, `pronunciations["${k.slice(0, 20)}"]`, `khoá dài ${k.length} ký tự, tối đa ${JUNO_LIMITS.pron_key}`);
        need(typeof p[k] === "string" && p[k].length <= JUNO_LIMITS.pron_value, `pronunciations["${k.slice(0, 20)}"]`, `cách đọc phải là chuỗi tối đa ${JUNO_LIMITS.pron_value} ký tự`);
      }
    }
  }
  return bad;
}

const MAX_DETAILS = 200;
const nfcLen = (t) => t.normalize("NFC").length;
/** Cắt sơ bộ theo số ký tự trước khi đo chữ (fitAuthor + wrapLines tốn CPU với tác giả rất dài). */
const capAuthor = (a) => ([...a].length > JUNO_LIMITS.author ? `${[...a].slice(0, JUNO_LIMITS.author).join("").trimEnd()}…` : a);
/** Lỗi lớp phủ của bước dựng cho một cảnh ảnh (dòng ghi công + tiêu đề cảnh) — chính hàm genericLayer sẽ chạy lúc render. */
const layerErrors = (credit, caption, archival) => genericLayer({ creditText: creditTextOf({ type: "image", credit }), label: credit.label || (archival ? MEDIA_LABEL.image : null), caption }).errors;

/** Dòng nguồn ghi trên màn hình, lấy từ `visual_note` ("… Ghi trên màn hình: Nguồn: X.") khi JSON không có `image.credit_text`; ghép thêm giấy phép. */
export function onScreenSourceOf(s) {
  const m = /Ghi trên màn hình:\s*(.+?)\s*\.?\s*$/su.exec(typeof s.visual_note === "string" ? s.visual_note : "");
  return m && m[1].length <= 200 ? `${m[1].replace(/\s+/g, " ")}${isText(s.image?.license) ? ` · ${s.image.license.trim()}` : ""}` : null;
}

/** Nhãn trên ảnh: `image.label` (viết hoa, tối đa 30 ký tự) → suy từ tiền tố `visual_note` ("Ảnh sự kiện…" → "ẢNH SỰ KIỆN") → mặc định "ẢNH TƯ LIỆU". */
const LABEL_MAX = 30;
export function labelOf(s) {
  const im = s.image ?? {};
  if (isText(im.label)) return im.label.trim().toLocaleUpperCase("vi");
  const m = /^\s*(ảnh\s+(?:sự kiện|tư liệu|minh họa|minh hoạ|hiện trường))(?![\p{L}\p{N}])/iu.exec(typeof s.visual_note === "string" ? s.visual_note : "");
  return m ? m[1].replace(/\s+/g, " ").toLocaleUpperCase("vi") : null;
}
const creditRawPx = (credit) => 18 + textWidth(creditTextOf({ type: "image", credit }) ?? "", 48, 400) + 18;
const creditPx = (credit) => Math.round(creditRawPx(credit));
const CREDIT_MAX_PX = W - 2 * MARGIN_X; // 1728: đúng maxW của creditLine
/** Đúng điều kiện E_CREDIT_LONG của creditLine (18 + cw + 18 > maxW), nhưng chỉ đo chữ: không dựng cả lớp phủ (clearRatio ~vài chục ms mỗi lần). */
const creditTooLong = (credit) => creditRawPx(credit) > CREDIT_MAX_PX;

/** Rút gọn tên tác giả (cắt + "…") đến khi dòng ghi công vừa; null nếu cắt hết vẫn không vừa (giấy phép quá dài). */
function fitAuthor(credit) {
  const tooLong = (a) => creditTooLong({ ...credit, author: a });
  const full = credit.author;
  let lo = 0, hi = [...full].length - 1, best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, cand = `${[...full].slice(0, mid).join("").trimEnd()}…`;
    if (tooLong(cand)) hi = mid - 1; else { best = cand; lo = mid + 1; }
  }
  return best;
}

/**
 * Kiểm đầu vào theo quy tắc bước dựng, gom TẤT CẢ cảnh lỗi. Ghi công quá rộng thì tự rút gọn tác giả (kèm cảnh báo), không thì báo lỗi.
 * @returns {{ problems: string[], warnings: string[], credits: (object|null)[] }}
 */
function checkBuildRules(json, viaCaption = []) {
  const problems = [], warnings = [], credits = [];
  json.scenes.forEach((s, i) => {
    const at = `scenes[${i}]`;
    if (s === null || typeof s !== "object") return credits.push(null);
    const im = s.image;
    if (!im || [s.on_screen_text, im.license, im.author, im.page_url, im.license_url].some((v) => typeof v === "string" && v.length > JUNO_LIMITS.field)) return credits.push(null); // đã báo ở collectProblems
    const caption = isText(s.on_screen_text) ? s.on_screen_text.trim() : null;
    const capLong = Boolean(caption) && nfcLen(caption) > CAPTION_MAX;
    if (capLong) problems.push(`${at}.on_screen_text: tiêu đề cảnh ${nfcLen(caption)} ký tự, tối đa ${CAPTION_MAX}`);
    if (!im || ![im.license, im.author, im.page_url].every(isText)) return credits.push(null);
    if (im.kind != null && !Object.hasOwn(KIND_LABEL, im.kind)) warnings.push(`${at}.image.kind: giá trị lạ ${JSON.stringify(String(im.kind).slice(0, 40))} (chỉ nhận ${Object.keys(KIND_LABEL).join("|")}): bỏ qua kind, nhãn lấy từ image.label hoặc visual_note, không có thì mặc định`);
    const label = labelOf(s);
    const creditText = isText(im.credit_text) ? im.credit_text.trim() : onScreenSourceOf(s);
    const credit = { ...(label ? { label } : {}), ...(creditText ? { credit_text: creditText } : {}), license: im.license.trim(), ...(isText(im.license_url) ? { license_url: im.license_url.trim() } : {}), author: capAuthor(shortAuthor(im.author)), source_page: im.page_url.trim() };
    const archival = im.is_archival === true, errs = layerErrors(credit, caption, archival);
    if (errs.some((e) => e.code === "E_CREDIT_LONG") && creditText) {
      // Dòng ghi công lấy nguyên văn từ credit_text/caption/visual_note: rút tên tác giả không giúp được, báo đúng trường phải sửa.
      const field = isText(im.credit_text) ? (viaCaption[i] ? "image.caption" : "image.credit_text") : "visual_note (\"Ghi trên màn hình: …\")";
      problems.push(`${at}.${field}: dòng ghi công rộng ${creditPx(credit)} px > ${CREDIT_MAX_PX} px: rút ngắn nội dung này`);
    } else if (errs.some((e) => e.code === "E_CREDIT_LONG")) {
      const before = creditPx(credit), fitted = fitAuthor(credit);
      if (fitted) { credit.author = fitted; warnings.push(`${at}.image.author: ghi công rộng ${before} px > ${CREDIT_MAX_PX} px, đã rút gọn thành "${fitted}"`); }
      else problems.push(`${at}.image.license: ghi công rộng ${before} px > ${CREDIT_MAX_PX} px dù đã bỏ tên tác giả`);
    }
    for (const e of errs) if (e.code !== "E_CREDIT_LONG" && !(capLong && e.code === "E_CAPTION_LONG")) problems.push(`${at}: ${e.code} ${e.message ?? ""}`.trim());
    credits.push(credit);
  });
  return { problems, warnings, credits };
}

const INCOMPLETE_RE = /end of JSON input|Unterminated string/;
const lineCol = (text, pos) => { const pre = text.slice(0, pos); return { line: pre.split("\n").length, col: pos - pre.lastIndexOf("\n") }; };
/**
 * Vị trí lỗi của JSON.parse. V8 không phải lúc nào cũng nêu vị trí ("Unexpected end of JSON input" khi tệp cụt, "Unexpected token 'x'…" khi có ký tự lạ),
 * nên khi thiếu thì dò: tiền tố ngắn nhất không còn là "chưa kết thúc" chính là nơi có ký tự lạ (chia đôi, ~20 lần parse).
 * `truncated`: lỗi nằm ở cuối tệp (hết đầu vào) chứ không phải ký tự sai ở giữa.
 * @returns {{ pos: number, truncated: boolean }}
 */
export function jsonErrorPos(text, ex) {
  const msg = String(ex?.message ?? "");
  if (INCOMPLETE_RE.test(msg)) return { pos: text.length, truncated: true };
  const m = /position (\d+)/.exec(msg);
  if (m) { const pos = Math.min(Number(m[1]), text.length); return { pos, truncated: pos >= text.trimEnd().length }; } // lỗi ở cuối tệp (chỉ còn khoảng trắng) = tệp cụt
  let lo = 1, hi = text.length; // hi luôn là tiền tố đã lỗi thật (toàn bộ văn bản)
  // Tiền tố "chưa kết thúc" = V8 kêu hết đầu vào, hoặc báo lỗi đúng ở cuối tiền tố (còn thiếu ký tự tiếp theo).
  const bad = (n) => { try { JSON.parse(text.slice(0, n)); return false; } catch (e) { const em = String(e?.message), q = /position (\d+)/.exec(em); return !INCOMPLETE_RE.test(em) && !(q && Number(q[1]) >= n); } };
  while (lo < hi) { const mid = (lo + hi) >> 1; if (bad(mid)) hi = mid; else lo = mid + 1; }
  return { pos: Math.max(0, lo - 1), truncated: false };
}
/** Thông báo tiếng Việt cho JSON hỏng, luôn kèm dòng/cột (tệp cụt: nơi hết tệp). */
export function describeJsonError(text, ex) {
  if (!String(text).trim()) return "Tệp JSON trống. Hãy chọn tệp kịch bản Juno."; // cùng câu với giao diện (juno-import.js)
  const { pos, truncated } = jsonErrorPos(text, ex), { line, col } = lineCol(text, pos);
  if (truncated) return `Tệp JSON bị cụt: hết tệp ở dòng ${line}, cột ${col} mà còn thiếu dấu đóng ngoặc hoặc dấu nháy kép.`;
  return `Tệp không phải JSON hợp lệ. Lỗi ở dòng ${line}, cột ${col}.`;
}

/**
 * @param {object|string} input JSON kịch bản Juno (đối tượng hoặc chuỗi JSON)
 * @returns {{ doc: object, sentences: {id: string, text: string}[], warnings: string[] }}
 * @throws {CanvasError} E_JUNO_JSON (không đọc được JSON) | E_JUNO_FIELD (thiếu/sai trường, có details) | E_SCRIPT_LONG
 */
export function fromJunoScript(input) {
  let json = input;
  if (typeof input === "string") {
    try { json = JSON.parse(input); } catch (ex) { throw new CanvasError("E_JUNO_JSON", describeJsonError(input, ex), 400); }
  }
  // Cảnh nào lấy credit_text từ `image.caption` (bí danh v2.2): để lỗi/cảnh báo gọi đúng tên trường người dùng đã viết.
  const viaCaption = Array.isArray(json?.scenes) ? json.scenes.map((s) => isPlainObject(s?.image) && s.image.credit_text == null && s.image.caption != null) : [];
  json = canonicalJuno(json); // tên trường Juno v2.2 → tên PR #18
  // Giới hạn rẻ trước mọi kiểm tốn thời gian.
  if (Array.isArray(json?.scenes) && json.scenes.length > MAX_SCENES) throw new CanvasError("E_SCRIPT_LONG", `Kịch bản quá dài cho bản chạy thử (${json.scenes.length} cảnh, tối đa ${MAX_SCENES}).`, 400);
  if (Array.isArray(json?.scenes)) {
    // Đúng độ dài input/script.txt mà importJuno sẽ ghi (cùng scriptTextOf, đã trim): sát trần thì không lọt bước nạp rồi 413 ở bước ghi.
    const total = scriptTextOf(typeof json.title === "string" ? json.title.trim() : "", json.scenes.filter((s) => typeof s?.narration === "string").map((s) => s.narration.trim())).length;
    if (total > SCRIPT_TOTAL_MAX) throw new CanvasError("E_SCRIPT_LONG", `Kịch bản quá dài (${total} ký tự, tối đa ${SCRIPT_TOTAL_MAX}).`, 400);
  }
  const problems = collectProblems(json);
  const rules = Array.isArray(json?.scenes) && json.scenes.length ? checkBuildRules(json, viaCaption) : { problems: [], warnings: [], credits: [] };
  const speech = problems.length ? [] : checkSpeechFields({ pronunciations: json.pronunciations, timing: json.timing && (({ speech_rate, ...t }) => t)(json.timing), scenes: json.scenes });
  const all = [...problems, ...rules.problems, ...speech];
  if (all.length) throw new CanvasError("E_JUNO_FIELD", `Kịch bản Juno không qua kiểm đầu vào: ${all.length} lỗi (đầu tiên: ${all[0]}).`, 400, all.slice(0, MAX_DETAILS));

  const scenes = json.scenes.map((s, i) => {
    const im = s.image;
    const credit = rules.credits[i];
    return {
      id: `s${String(i + 1).padStart(2, "0")}`, type: "image",
      narration: s.narration.trim(), caption: s.on_screen_text.trim(),
      image: im.file_url.trim(), duration_sec: null, credit, ...(im.is_archival === true ? { archival: true } : {}),
      ...(isText(s.tts_text) ? { tts_text: s.tts_text.trim() } : {}),
      meta: { ...(s.topic != null ? { topic: s.topic } : {}), ...(s.visual_note != null ? { visual_note: s.visual_note } : {}), juno_duration_sec: s.duration_sec ?? null, ...(Number.isFinite(s.duration_sec) ? { target_sec: s.duration_sec } : {}), author_full: im.author.trim() },
    };
  });
  const { speech_rate: _rate, ...jt } = json.timing ?? {};
  const timing = resolveTiming(jt, JUNO_TIMING).timing;
  const doc = { kind: "video", ...(json.date ? { date: json.date } : {}), title: json.title.trim(), timing, ...(json.pronunciations ? { pronunciations: json.pronunciations } : {}), scenes };
  // Câu gửi TTS = lời đọc (tts_text hoặc narration đã thay cách đọc): khoá cache khớp narrate.mjs.
  const spoken = scenes.map((s) => s.tts_text ?? applyPronunciations(s.narration, json.pronunciations));
  return { doc, sentences: sentencesOf(spoken), warnings: rules.warnings, speechRate: json.timing?.speech_rate ?? null };
}
