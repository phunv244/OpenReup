/**
 * Kịch bản JSON của Juno → tài liệu cảnh openreup.scenes/1 cho script_to_video (M1) + danh sách câu cho node Đọc lời.
 * Hàm thuần: không đọc/ghi đĩa, không gọi mạng. Bảng chuyển đổi: doi-chieu-json-juno-m1-canvas.md.
 */
import { CanvasError, MAX_SCENES, sentencesOf } from "./doc-builder.mjs";

/** Giới hạn nhịp cho kịch bản Juno: cảnh ước 20–22 s, mặc định M1 (20 s) sẽ báo E_PACING sau khi đã tốn TTS. */
export const JUNO_PACING = Object.freeze({ min_sec: 3, max_sec: 30 });

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isText = (v) => typeof v === "string" && v.trim() !== "";

/** Bỏ phần trong ngoặc đơn của tên tác giả để dòng ghi công trên hình không vượt bề rộng; tên đầy đủ giữ ở meta.author_full. */
export const shortAuthor = (author) => author.replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim() || author.trim();

/** Gom mọi trường thiếu/sai kiểu thành một lỗi E_JUNO_FIELD, mỗi chi tiết có vị trí (vd. "scenes[2].image.file_url"). */
function collectProblems(json) {
  const bad = [];
  const need = (ok, where, why) => { if (!ok) bad.push(`${where}: ${why}`); };
  if (json === null || typeof json !== "object" || Array.isArray(json)) return ["(gốc): phải là đối tượng JSON"];
  need(isText(json.title), "title", "thiếu hoặc không phải chuỗi");
  need(json.date == null || (typeof json.date === "string" && DATE_RE.test(json.date)), "date", "phải dạng YYYY-MM-DD");
  if (!Array.isArray(json.scenes) || !json.scenes.length) { bad.push("scenes: thiếu hoặc rỗng"); return bad; }
  json.scenes.forEach((s, i) => {
    const at = `scenes[${i}]`;
    if (s === null || typeof s !== "object") return bad.push(`${at}: phải là đối tượng`);
    need(isText(s.narration), `${at}.narration`, "thiếu hoặc rỗng");
    need(isText(s.on_screen_text), `${at}.on_screen_text`, "thiếu hoặc rỗng");
    need(s.duration_sec == null || Number.isFinite(s.duration_sec), `${at}.duration_sec`, "phải là số");
    const im = s.image;
    if (im === null || typeof im !== "object") return bad.push(`${at}.image: thiếu`);
    for (const k of ["file_url", "page_url", "license", "author"]) need(isText(im[k]), `${at}.image.${k}`, "thiếu hoặc rỗng");
    need(im.license_url == null || isText(im.license_url), `${at}.image.license_url`, "phải là chuỗi hoặc null");
  });
  return bad;
}

/**
 * @param {object|string} input JSON kịch bản Juno (đối tượng hoặc chuỗi JSON)
 * @returns {{ doc: object, sentences: {id: string, text: string}[] }}
 * @throws {CanvasError} E_JUNO_JSON (không đọc được JSON) | E_JUNO_FIELD (thiếu/sai trường, có details) | E_SCRIPT_LONG
 */
export function fromJunoScript(input) {
  let json = input;
  if (typeof input === "string") {
    try { json = JSON.parse(input); } catch { throw new CanvasError("E_JUNO_JSON", "Tệp không phải JSON hợp lệ.", 400); }
  }
  const problems = collectProblems(json);
  if (problems.length) throw new CanvasError("E_JUNO_FIELD", `Kịch bản Juno thiếu hoặc sai ${problems.length} trường (đầu tiên: ${problems[0]}).`, 400, problems.slice(0, 20));
  if (json.scenes.length > MAX_SCENES) throw new CanvasError("E_SCRIPT_LONG", `Kịch bản quá dài cho bản chạy thử (${json.scenes.length} cảnh, tối đa ${MAX_SCENES}).`, 400);

  const scenes = json.scenes.map((s, i) => {
    const im = s.image;
    const credit = { license: im.license.trim(), ...(isText(im.license_url) ? { license_url: im.license_url.trim() } : {}), author: shortAuthor(im.author), source_page: im.page_url.trim() };
    return {
      id: `s${String(i + 1).padStart(2, "0")}`, type: "image",
      narration: s.narration.trim(), caption: s.on_screen_text.trim(),
      image: im.file_url.trim(), duration_sec: null, credit,
      meta: { ...(s.topic != null ? { topic: s.topic } : {}), ...(s.visual_note != null ? { visual_note: s.visual_note } : {}), juno_duration_sec: s.duration_sec ?? null, author_full: im.author.trim() },
    };
  });
  const doc = { kind: "video", ...(json.date ? { date: json.date } : {}), title: json.title.trim(), scenes };
  return { doc, sentences: sentencesOf(scenes.map((s) => s.narration)) };
}
