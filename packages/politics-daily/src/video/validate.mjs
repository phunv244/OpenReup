/**
 * Kiểm danh sách cảnh "openreup.scenes/1". Không import adapter/, script/, news/ (xem test/video-scenes.test.mjs, test "ranh giới import").
 * Lỗi trả về { code, scene_id, at, message }; B1-05 (nhịp 5–8 s) là lỗi chỉ khi có thời lượng TTS thật (`actualDurations`).
 */
import { realpathSync } from "node:fs";
import path from "node:path";
import { ASPECTS, CAPTION_MAX, CARD_KINDS, ERR, KINDS, MOTIONS, OVERLAY_TYPES, PACING, PACING_EXEMPT_CARDS, SCENES_SCHEMA, SCENE_TYPES, needsAuthor, sceneSeconds, validSec } from "./scene-schema.mjs";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const NFC = (v) => String(v).normalize("NFC");
const blank = (v) => !String(v ?? "").trim();

/** @returns {{ kind: "url", host: string }|{ kind: "path" }} */
function classify(ref) {
  try { const u = new URL(ref); if (/^https?:$/.test(u.protocol)) return { kind: "url", host: u.hostname.toLowerCase() }; } catch { /* không phải URL */ }
  return { kind: "path" };
}

/** realpath của tệp, kể cả tệp chưa tồn tại (resolve tổ tiên gần nhất còn tồn tại rồi nối phần còn lại). */
function real(p) {
  const abs = path.resolve(p), rest = [];
  for (let cur = abs; ; cur = path.dirname(cur)) {
    try { return path.join(realpathSync(cur), ...rest.reverse()); } catch { if (path.dirname(cur) === cur) return abs; rest.push(path.basename(cur)); }
  }
}
const inDir = (file, dir) => { const rel = path.relative(real(dir), real(file)); return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel); };

/**
 * @param {import("./scene-schema.mjs").SceneDoc} doc
 * @param {{ actualDurations?: boolean, allowedHosts?: string[], bannedHosts?: string|RegExp, allowedDirs?: string[], pacing?: {minSec:number,maxSec:number}, exemptCardKinds?: string[] }} [opts]
 *   `allowedHosts`/`bannedHosts` lấy từ cấu hình media (config/media.json); `allowedDirs`: thư mục tệp cục bộ được dùng.
 */
export function validateScenes(doc, opts = {}) {
  const errors = [], warnings = [];
  const pace = { ...PACING, ...opts.pacing };
  const exempt = new Set((opts.exemptCardKinds ?? PACING_EXEMPT_CARDS).filter((k) => PACING_EXEMPT_CARDS.includes(k)));
  const allowedHosts = opts.allowedHosts ?? ["commons.wikimedia.org", "upload.wikimedia.org", "thumb.wikimedia.org"];
  const banned = opts.bannedHosts ? new RegExp(opts.bannedHosts, "i") : null;
  const allowedDirs = opts.allowedDirs ?? [];
  const err = (code, scene_id, at, message) => errors.push({ code, scene_id, at, message });
  const warn = (code, scene_id, at, message) => warnings.push({ code, scene_id, at, message });

  if (!isObj(doc)) { err(ERR.SHAPE, null, "$", "tài liệu phải là object"); return { errors, warnings }; }
  if (doc.schema !== SCENES_SCHEMA) err(ERR.SCHEMA, null, "$.schema", `phải là "${SCENES_SCHEMA}"`);
  if (!ASPECTS.includes(doc.aspect)) err(ERR.FIELD, null, "$.aspect", `phải thuộc ${ASPECTS.join("|")}`);
  if (!KINDS.includes(doc.kind)) err(ERR.FIELD, null, "$.kind", `phải thuộc ${KINDS.join("|")}`);
  if (blank(doc.voice)) err(ERR.FIELD, null, "$.voice", "thiếu giọng đọc");
  if (doc.sample_label != null && blank(doc.sample_label)) err(ERR.FIELD, null, "$.sample_label", "nếu đặt thì không được rỗng");
  if (!Array.isArray(doc.scenes) || doc.scenes.length === 0) { err(ERR.SHAPE, null, "$.scenes", "scenes phải là mảng không rỗng"); return { errors, warnings }; }

  const ids = new Set();
  doc.scenes.forEach((s, i) => {
    const at = `$.scenes[${i}]`;
    if (!isObj(s)) return err(ERR.SHAPE, null, at, "cảnh phải là object");
    const id = typeof s.id === "string" ? s.id : null;
    if (!id || ids.has(id)) err(ERR.SCENE_ID, id, `${at}.id`, "thiếu hoặc trùng id");
    if (id) ids.add(id);
    if (!SCENE_TYPES.includes(s.type)) err(ERR.FIELD, id, `${at}.type`, `phải thuộc ${SCENE_TYPES.join("|")}`);
    if (blank(s.narration)) err(ERR.NARRATION, id, `${at}.narration`, "thiếu lời đọc");

    // nguồn hình + ghi công
    if (s.type === "image" || s.type === "video") {
      if (blank(s.image)) err(ERR.FIELD, id, `${at}.image`, `cảnh ${s.type} cần trường image`);
      else {
        const c = classify(s.image);
        if (c.kind === "url" && (banned?.test(c.host) || !allowedHosts.includes(c.host))) err(ERR.SOURCE_BLOCKED, id, `${at}.image`, `nguồn "${c.host}" không được phép`);
        if (c.kind === "path" && !allowedDirs.some((d) => inDir(s.image, d))) err(ERR.SOURCE_BLOCKED, id, `${at}.image`, "tệp cục bộ nằm ngoài thư mục cho phép");
        const credit = isObj(s.credit) ? s.credit : {};
        if (blank(credit.license)) err(ERR.CREDIT_MISSING, id, `${at}.credit.license`, c.kind === "path" ? 'tệp cục bộ phải có credit.license ("tự tạo" nếu tự làm)' : "thiếu giấy phép");
        else if (needsAuthor(credit.license) && blank(credit.author)) err(ERR.CREDIT_MISSING, id, `${at}.credit.author`, `giấy phép "${credit.license}" yêu cầu ghi tác giả`);
        if (c.kind === "url" && blank(credit.source_page)) err(ERR.CREDIT_MISSING, id, `${at}.credit.source_page`, "thiếu source_page");
      }
      if (s.file != null && !allowedDirs.some((d) => inDir(s.file, d))) err(ERR.SOURCE_BLOCKED, id, `${at}.file`, "tệp đã tải nằm ngoài thư mục cho phép");
    } else if (s.type === "map") {
      // cùng luật như image/video cho tệp cục bộ: map.file trong thư mục cho phép, có credit.license
      if (!isObj(s.map)) err(ERR.FIELD, id, `${at}.map`, "cảnh map cần trường map");
      else {
        if (typeof s.map.file !== "string" || blank(s.map.file)) err(ERR.FIELD, id, `${at}.map.file`, "cảnh map cần map.file (đường dẫn PNG)");
        else if (classify(s.map.file).kind === "url" || !allowedDirs.some((d) => inDir(s.map.file, d))) err(ERR.SOURCE_BLOCKED, id, `${at}.map.file`, "tệp bản đồ nằm ngoài thư mục cho phép");
        if (!isObj(s.credit) || blank(s.credit.license)) err(ERR.CREDIT_MISSING, id, `${at}.credit.license`, "bản đồ phải có credit.license");
      }
    }
    else if (s.type === "card" && !isObj(s.card)) err(ERR.FIELD, id, `${at}.card`, "cảnh card cần trường card");
    else if (s.type === "card" && !CARD_KINDS.includes(s.card.kind)) err(ERR.FIELD, id, `${at}.card.kind`, `phải thuộc ${CARD_KINDS.join("|")}`);

    if (s.caption != null && NFC(s.caption).length > CAPTION_MAX) err(ERR.CAPTION_LONG, id, `${at}.caption`, `caption ${NFC(s.caption).length} ký tự > ${CAPTION_MAX}`);
    if (s.archival !== undefined && typeof s.archival !== "boolean") err(ERR.FIELD, id, `${at}.archival`, "archival phải là true/false");
    if (s.motion !== undefined && !MOTIONS.includes(s.motion)) err(ERR.FIELD, id, `${at}.motion`, `phải thuộc ${MOTIONS.join("|")}`);
    if (s.focus !== undefined && !(Array.isArray(s.focus) && s.focus.length === 2 && s.focus.every((x) => typeof x === "number" && x >= 0 && x <= 1))) err(ERR.FIELD, id, `${at}.focus`, "focus phải là [x,y] trong 0..1");
    if (s.overlay !== undefined && !(isObj(s.overlay) && OVERLAY_TYPES.includes(s.overlay.type))) err(ERR.FIELD, id, `${at}.overlay.type`, `phải thuộc ${OVERLAY_TYPES.join("|")}`);

    // thời lượng: đặt tay phải ≥ TTS thật; nhịp 5–8 s (B1-05)
    if (s.duration_sec != null && !validSec(s.duration_sec)) return err(ERR.FIELD, id, `${at}.duration_sec`, "phải là số hữu hạn dương hoặc null");
    const exemptCard = s.type === "card" && exempt.has(s.card?.kind); // thẻ miễn nhịp: tts_sec hỏng vẫn là E_FIELD
    if (s.tts_sec != null && !validSec(s.tts_sec) && (!opts.actualDurations || exemptCard)) return err(ERR.FIELD, id, `${at}.tts_sec`, "phải là số hữu hạn dương hoặc null");
    if (validSec(s.duration_sec) && validSec(s.tts_sec) && s.duration_sec < s.tts_sec - 0.001) err(ERR.DURATION_SHORT, id, `${at}.duration_sec`, `${s.duration_sec} s < thời lượng TTS ${s.tts_sec.toFixed(2)} s`);
    if (exemptCard) return;
    // TTS thật: không dung sai, 5,0 ≤ giây ≤ 8,0; thiếu tts_sec hợp lệ là lỗi dù có duration_sec đặt tay
    const exact = Boolean(opts.actualDurations), tol = exact ? 0 : pace.tolerance;
    const outside = (d) => d > pace.maxSec + tol || d < pace.minSec - tol;
    if (exact && !validSec(s.tts_sec)) return err(ERR.PACING, id, `${at}.tts_sec`, "chưa có thời lượng TTS thật để kiểm nhịp");
    for (const d of exact ? [s.tts_sec, s.duration_sec].filter(validSec) : [sceneSeconds(s)].filter((x) => x != null)) {
      if (!outside(d)) continue;
      const msg = `cảnh ${d.toFixed(2)} s ngoài nhịp ${pace.minSec}–${pace.maxSec} s`;
      if (exact) err(ERR.PACING, id, `${at}.duration_sec`, msg); else warn(ERR.PACING, id, `${at}.duration_sec`, `${msg} (ước tính, chưa có TTS thật)`);
      break;
    }
  });
  return { errors, warnings };
}
