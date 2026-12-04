/**
 * Bộ kiểm kịch bản v2. Trả { errors, warnings }, mỗi mục { code, at, message }.
 * - `errors` chặn dựng. Các luật về thời lượng (cảnh 5–8 s, tổng thời lượng) chỉ là lỗi khi có thời lượng TTS thật
 *   (`opts.actualDurations = true`); còn dùng số ước tính thì chỉ là cảnh báo vì sai số ước tính lớn.
 * - Kiểm tham chiếu với brief khi truyền `opts.brief` (topics đã map bởi adapter).
 */
import {
  FORMATS, MAX_SCENES_PER_VISUAL, MOTIONS, NGRAM, OVERLAY_TYPES, SCENE_MAX_S, SCENE_MIN_S, SCRIPT_SCHEMA, SECTIONS,
  SOURCED_SECTIONS, TOPIC_SECTION_ORDER, buildSourcesLine, segmentSeconds,
} from "./format.mjs";
import { findBannedTerm } from "../adapter/research-brief.mjs";
import { validateChunks } from "./subtitle.mjs";

// ---------- trùng chuỗi N từ ----------
const tokenize = (text) => String(text).normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);

/** Tập các chuỗi n từ liên tiếp (đã chuẩn hóa chữ thường, bỏ dấu câu) của nhiều văn bản. */
export function ngramSet(texts, n = NGRAM) {
  const set = new Set();
  for (const t of texts) { const w = tokenize(t); for (let i = 0; i + n <= w.length; i++) set.add(w.slice(i, i + n).join(" ")); }
  return set;
}

/** Các chuỗi n từ của `text` trùng với `corpusSet`. Dùng ngramSet(corpus) tính trước cho nhiều câu. */
export function findCopied(text, corpusSet, n = NGRAM) {
  const w = tokenize(text);
  const hits = [];
  for (let i = 0; i + n <= w.length; i++) { const g = w.slice(i, i + n).join(" "); if (corpusSet.has(g)) hits.push(g); }
  return hits;
}

export const QUOTE_MAX_WORDS = 15;

/** Từ thông dụng/địa danh không đủ để nhận ra người nói (vd. "Bộ Quốc phòng Nga" → "nga", "Tập Cận Bình" → "bình" ≈ "Bình Nhưỡng"). */
const COMMON_NAME_WORDS = new Set(["nga", "mỹ", "anh", "pháp", "đức", "ý", "úc", "bình", "tập", "trung", "quốc", "nam", "bắc", "đông", "tây",
  "lê", "hoàng", "hà", "an", "minh", "long", "thanh", "hải", "hòa", "hợp", "ukraine", "iran", "israel", "nato", "kyiv", "moskva", "liên"]);
const ORG_NAME = /^(bộ|trụ sở|cơ quan|ủy ban|hội đồng|chính phủ|quốc hội|phủ|tòa|đảng|quân đội|lực lượng|ngân hàng|liên|tổ chức|nato|kapo|cụm|bộ tư lệnh)(\s|$)/iu;
/** Tên có dấu tiếng Việt (vd. "Tập Cận Bình"): chỉ nhận họ tên đầy đủ hoặc cặp từ liền nhau, không nhận một từ lẻ. */
const VN_SCRIPT = /[ạảãàáâậầấẩẫăắằặẳẵéèẻẽẹêếềểễệíìỉĩịóòỏõọôốồổỗộơớờởỡợúùủũụưứừửữựýỳỷỹỵđ]/iu;

/** Các cách gọi người nói: họ tên đầy đủ; tên Latin thì thêm từng từ ≥2 ký tự không thông dụng; tên tiếng Việt thì thêm cặp từ liền. Tổ chức → rỗng. */
function speakerAliases(q) {
  const name = String(q.speaker ?? ""), role = String(q.role ?? "");
  if (!name.trim() || ORG_NAME.test(name.trim()) || /^cơ quan/iu.test(role.trim())) return [];
  const t = tokenize(name);
  if (t.length === 0) return [];
  const out = [t];
  if (VN_SCRIPT.test(name)) { if (t.length > 2) for (let i = 0; i + 2 <= t.length; i++) out.push(t.slice(i, i + 2)); }
  else for (const w of t) if (w.length >= 2 && !COMMON_NAME_WORDS.has(w)) out.push([w]);
  return out;
}

const hasSeq = (hay, needle) => { for (let i = 0; i + needle.length <= hay.length; i++) if (needle.every((w, k) => hay[i + k] === w)) return true; return false; };

/**
 * Quét lời đọc NỐI LIỀN của một nhóm câu (cả tin) tìm chuỗi n từ trùng `corpusSet`; không xét riêng từng câu nên chuỗi
 * bị ngắt giữa hai câu vẫn bị bắt. Trích dẫn trực tiếp chỉ được miễn khi cả ba điều kiện cùng đúng:
 *  1. đoạn trong ngoặc kép ≤ QUOTE_MAX_WORDS từ và nằm NGUYÊN VĂN (sau chuẩn hóa, liền mạch) trong `text_vi` của một mục `quotes`;
 *  2. người nói của chính mục đó (họ tên đầy đủ, hoặc tên riêng không thông dụng; tổ chức không tính) xuất hiện trong 12 từ liền trước/sau;
 *  3. phần lớn chuỗi trùng (≥ n−3 từ) nằm trong ngoặc.
 * @param {string[]} texts  lời đọc từng câu theo thứ tự
 * @param {Set<string>} corpusSet
 * @param {{ quotes?: {speaker: string, role?: string, text_vi: string}[], n?: number }} [opts]
 * @returns {{ hits: {gram: string, segs: number[]}[], exempt: {quote: string, words: number, speaker: string, segs: number[]}[] }}
 */
export function scanCopied(texts, corpusSet, { quotes: briefQuotes = [], n = NGRAM } = {}) {
  const tok = [], quotes = [];
  let open = null;
  texts.forEach((text, seg) => {
    for (const m of String(text).normalize("NFC").toLowerCase().matchAll(/[\p{L}\p{N}]+|[“”"]/gu)) {
      const t = m[0];
      if (t === "“" || (t === '"' && !open)) open = { from: tok.length };
      else if (t === "”" || t === '"') { if (open) { quotes.push({ ...open, to: tok.length }); open = null; } }
      else tok.push({ w: t, seg, q: -1 });
    }
  });
  const known = briefQuotes.map((bq) => ({ speaker: bq.speaker, words: tokenize(bq.text_vi ?? ""), aliases: speakerAliases(bq) })).filter((k) => k.aliases.length);
  quotes.forEach((q, qi) => {
    for (let i = q.from; i < q.to; i++) tok[i].q = qi;
    q.words = q.to - q.from;
    const inside = tok.slice(q.from, q.to).map((x) => x.w);
    const near = [...tok.slice(Math.max(0, q.from - 12), q.from), ...tok.slice(q.to, q.to + 12)].map((x) => x.w);
    const owner = q.words > 0 && q.words <= QUOTE_MAX_WORDS ? known.find((k) => hasSeq(k.words, inside) && k.aliases.some((a) => hasSeq(near, a))) : null;
    q.speaker = owner?.speaker ?? "";
    q.ok = !!owner;
  });
  const hits = [], exemptQ = new Map();
  for (let i = 0; i + n <= tok.length; i++) {
    const gram = tok.slice(i, i + n).map((x) => x.w).join(" ");
    if (!corpusSet.has(gram)) continue;
    const span = tok.slice(i, i + n);
    const inQuote = span.filter((x) => x.q >= 0 && quotes[x.q].ok);
    const segs = [...new Set(span.map((x) => x.seg))];
    if (inQuote.length >= n - 3) { const qi = inQuote[0].q; exemptQ.set(qi, [...new Set([...(exemptQ.get(qi) ?? []), ...segs])]); }
    else hits.push({ gram, segs });
  }
  const exempt = [...exemptQ].map(([qi, segs]) => ({ quote: tok.slice(quotes[qi].from, quotes[qi].to).map((x) => x.w).join(" "), words: quotes[qi].words, speaker: quotes[qi].speaker, segs }));
  return { hits, exempt };
}

/** Các trích dẫn của tin trong brief (speaker, role, text_vi), dùng cho scanCopied. */
export const quotesOf = (topic) => (topic?.quotes ?? []).filter((q) => q?.speaker && q?.text_vi);

/** Văn bản nguồn để so trùng: tiêu đề mọi nguồn trong brief (+ văn bản thô nếu có). */
export const briefCorpus = (brief, extra = []) => [...brief.topics.flatMap((t) => t.sources.map((s) => s.title)), ...extra];

// ---------- cảnh ----------
/**
 * Gom các câu liền nhau cùng tin + cùng hình thành cảnh. Trả [{ topic_id, ref, segIds, start, end, dur }].
 * @param {import("./format.mjs").Segment[]} segments
 */
export function buildScenes(segments) {
  const scenes = [];
  let t = 0;
  for (const s of segments) {
    const d = segmentSeconds(s);
    const last = scenes.at(-1);
    const same = last && last.topic_id === s.topic_id && last.ref === s.visual?.ref && (s.topic_id !== null || last.section === s.section);
    if (same) {
      last.segIds.push(s.id); last.end = t + d; last.dur = last.end - last.start;
    } else scenes.push({ topic_id: s.topic_id, section: s.section, ref: s.visual?.ref, segIds: [s.id], start: t, end: t + d, dur: d });
    t += d;
  }
  return scenes;
}

export const totalSeconds = (segments) => segments.reduce((a, s) => a + segmentSeconds(s), 0);

const partyKey = (name) => String(name).replace(/\(.*?\)/g, " ").replace(/\s+/g, " ").normalize("NFC").toLowerCase().trim();
const samePartyName = (a, b) => { const x = partyKey(a), y = partyKey(b); return !!x && !!y && (x.includes(y) || y.includes(x)); };
const URL_RE = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|org|net|vn|gov|wikimedia)\b/i;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * @param {any} script  script.json v2
 * @param {{ brief?: { topics: any[] }, corpus?: string[], actualDurations?: boolean, format?: "long"|"short", partial?: boolean }} [opts]
 *   `partial`: kịch bản của một tin (chưa có intro/headlines/outro, chưa kiểm tổng thời lượng).
 */
export function validateScript(script, opts = {}) {
  const errors = [], warnings = [];
  const err = (code, at, message) => errors.push({ code, at, message });
  const warn = (code, at, message) => warnings.push({ code, at, message });
  const timing = (code, at, message) => (opts.actualDurations ? err : warn)(code, at, message);

  if (!isObj(script)) { err("shape", "$", "script phải là object"); return { errors, warnings }; }
  if (script.schema !== SCRIPT_SCHEMA) err("schema", "$.schema", `phải là "${SCRIPT_SCHEMA}"`);
  const format = opts.format ?? script.format;
  const fmt = FORMATS[format];
  if (!fmt) { err("format", "$.format", `phải là ${Object.keys(FORMATS).join("|")}`); return { errors, warnings }; }
  if (!["llm", "template", "mixed"].includes(script.script_mode)) err("script_mode", "$.script_mode", 'phải là "llm", "template" hoặc "mixed"');
  if (script.script_mode !== "llm" && !String(script.script_mode_reason ?? "").trim()) err("script_mode", "$.script_mode_reason", "dùng template/mixed thì phải ghi lý do");
  if (!Array.isArray(script.topics) || !Array.isArray(script.segments) || !Array.isArray(script.visuals)) { err("shape", "$", "thiếu topics[]/segments[]/visuals[]"); return { errors, warnings }; }

  // Chuỗi bị loại trừ (cấu hình `exclude.bannedTerms`): không được xuất hiện ở bất kỳ chữ nào người xem đọc/thấy.
  const banned = opts.bannedTerms ?? opts.brief?.exclude?.bannedTerms ?? [];
  if (banned.length) {
    const check = (text, at) => { const hit = findBannedTerm(text, banned); if (hit) err("banned", at, `chứa chuỗi bị loại trừ "${hit}"`); };
    (script.segments ?? []).forEach((sg, i) => {
      const at = `$.segments[${i}]`;
      check(sg?.text ?? "", `${at}.text`);
      (sg?.subtitle_chunks ?? []).forEach((c, j) => check(c, `${at}.subtitle_chunks[${j}]`));
      (sg?.overlay?.lines ?? []).forEach((c, j) => check(c, `${at}.overlay.lines[${j}]`));
      check(sg?.overlay?.party ?? "", `${at}.overlay.party`);
    });
    (script.topics ?? []).forEach((t, i) => { check(t?.card?.title ?? "", `$.topics[${i}].card.title`); check(t?.card?.sources_line ?? "", `$.topics[${i}].card.sources_line`); });
    (script.visuals ?? []).forEach((v, i) => check(`${v?.id} ${v?.depicts ?? ""} ${v?.credit_text ?? ""}`, `$.visuals[${i}]`));
  }

  const briefTopics = new Map((opts.brief?.topics ?? []).map((t) => [t.id, t]));
  const topicIds = new Set(script.topics.map((t) => t.id));
  script.topics.forEach((t, i) => {
    const at = `$.topics[${i}]`;
    if (!["llm", "template"].includes(t.script_mode)) err("script_mode", `${at}.script_mode`, 'phải là "llm" hoặc "template"');
    if (t.script_mode === "template" && !String(t.reason ?? "").trim()) err("script_mode", `${at}.reason`, "tin dùng template phải ghi lý do");
    const bt = briefTopics.get(t.id);
    if (opts.brief && !bt) err("topic_ref", at, `tin "${t.id}" không có trong brief`);
    if (!String(t.card?.title ?? "").trim()) err("card", `${at}.card.title`, "thiếu tiêu đề thẻ");
    const line = String(t.card?.sources_line ?? "");
    if (!/ · cập nhật \d{2}:\d{2} \d{2}\/\d{2} \(giờ VN\)$/.test(line)) err("card", `${at}.card.sources_line`, 'phải có dạng "<đầu báo> · … · cập nhật HH:mm dd/MM (giờ VN)"');
    else if (bt && line !== buildSourcesLine(bt)) err("card", `${at}.card.sources_line`, `không khớp updated_at/nguồn của brief (cần "${buildSourcesLine(bt)}")`);
  });

  // đường agy: tin có fact disputed trong brief thì lời đọc phải nêu chỗ còn tranh cãi (template đã tự chèn nguyên văn)
  for (const t of script.topics) {
    const bt = briefTopics.get(t.id);
    if (t.script_mode !== "llm" || !bt) continue;
    const idx = disputedIndex({ topics: [bt] }).get(bt.id);
    if (!idx) continue;
    const spoken = script.segments.filter((s) => isObj(s) && s.topic_id === t.id && typeof s.text === "string");
    if (!spoken.some((s) => DISPUTED_CAVEAT.test(s.text) || (idx.includes(normText(s.text)) && normText(s.text)))) {
      err("disputed_missing", `topic:${t.id}`, "tin có fact disputed trong brief nhưng kịch bản agy không có câu nào nêu chỗ còn tranh cãi/chưa kiểm chứng");
    }
  }

  // hình
  const visuals = new Map();
  script.visuals.forEach((v, i) => {
    const at = `$.visuals[${i}]`;
    if (visuals.has(v.id)) err("visual", `${at}.id`, `trùng id "${v.id}"`);
    visuals.set(v.id, v);
    if (!["image", "video", "graphic"].includes(v.kind)) err("visual", `${at}.kind`, "phải là image|video|graphic");
    const credit = String(v.credit_text ?? "");
    if (!credit.trim()) err("credit", `${at}.credit_text`, "thiếu ghi công");
    else {
      if (URL_RE.test(credit)) err("credit", `${at}.credit_text`, "ghi công không được chứa URL (URL để trong credits.json)");
      if (v.kind !== "graphic" && !credit.includes(String(v.author ?? "\0"))) err("credit", `${at}.credit_text`, `thiếu tên tác giả "${v.author}"`);
      if (v.kind !== "graphic" && !credit.includes(String(v.license ?? "\0"))) err("credit", `${at}.credit_text`, `thiếu giấy phép "${v.license}"`);
      if (v.illustration && !credit.includes("Ảnh minh họa")) err("credit", `${at}.credit_text`, 'hình minh họa phải ghi "Ảnh minh họa"');
    }
    if (v.kind !== "graphic" && !String(v.source_page ?? "").trim()) err("credit", `${at}.source_page`, "thiếu source_page (để ghi vào credits.json)");
  });

  // câu
  const ids = new Set();
  const corpus = opts.corpus ? ngramSet(opts.corpus) : null;
  script.segments.forEach((s, i) => {
    const at = `$.segments[${i}]${s?.id ? `(${s.id})` : ""}`;
    if (!isObj(s)) return err("shape", at, "phải là object");
    if (!s.id || ids.has(s.id)) err("segment", `${at}.id`, "thiếu hoặc trùng id");
    ids.add(s.id);
    if (!SECTIONS.includes(s.section)) err("section", `${at}.section`, `phải thuộc ${SECTIONS.join("|")}`);
    if (!String(s.text ?? "").trim()) err("segment", `${at}.text`, "câu rỗng");
    const perTopic = !["intro", "headlines", "outro"].includes(s.section);
    if (perTopic && !topicIds.has(s.topic_id)) err("topic_ref", `${at}.topic_id`, `tin "${s.topic_id}" không có trong topics[]`);
    if (!perTopic && s.topic_id !== null) err("topic_ref", `${at}.topic_id`, "intro/headlines/outro có topic_id = null");

    // mỗi câu đúng 1 hình, hình phải tồn tại
    if (!isObj(s.visual) || typeof s.visual.ref !== "string") err("visual_ref", `${at}.visual.ref`, "mỗi câu phải có đúng 1 visual.ref (chuỗi)");
    else {
      if (!visuals.has(s.visual.ref)) err("visual_ref", `${at}.visual.ref`, `hình "${s.visual.ref}" không có trong visuals[]`);
      if (!MOTIONS.includes(s.visual.motion)) err("motion", `${at}.visual.motion`, `phải thuộc ${MOTIONS.join("|")}`);
      const f = s.visual.focus;
      if (f !== undefined && !(Array.isArray(f) && f.length === 2 && f.every((x) => typeof x === "number" && x >= 0 && x <= 1))) err("motion", `${at}.visual.focus`, "focus phải là [x,y] trong 0..1");
      if (s.visual.alt !== undefined && !(Array.isArray(s.visual.alt) && s.visual.alt.every((r) => visuals.has(r)))) err("visual_ref", `${at}.visual.alt`, "alt chứa hình không tồn tại");
    }
    // lớp chữ
    if (!isObj(s.overlay) || !OVERLAY_TYPES.includes(s.overlay.type)) err("overlay", `${at}.overlay.type`, `phải thuộc ${OVERLAY_TYPES.join("|")}`);
    else if (s.overlay.lines !== undefined && !(Array.isArray(s.overlay.lines) && s.overlay.lines.every((l) => typeof l === "string" && l.trim()))) err("overlay", `${at}.overlay.lines`, "lines phải là mảng chuỗi không rỗng");
    if (opts.lowerThird === false && s.overlay?.type === "lower_third") err("overlay", `${at}.overlay.type`, "lower_third đã tắt theo cấu hình");
    if (s.section === "parties" && !String(s.overlay?.party ?? "").trim()) err("parties", `${at}.overlay.party`, "câu thuộc parties phải có overlay.party");
    // nguồn
    const bt = briefTopics.get(s.topic_id);
    if (!Array.isArray(s.source_ids)) err("sources", `${at}.source_ids`, "phải là mảng");
    else {
      if (SOURCED_SECTIONS.includes(s.section) && s.source_ids.length === 0) err("sources", `${at}.source_ids`, `phần "${s.section}" phải có ít nhất 1 nguồn`);
      if (bt) { const have = new Set(bt.sources.map((x) => x.id)); s.source_ids.filter((x) => !have.has(x)).forEach((x) => err("sources", `${at}.source_ids`, `nguồn "${x}" không có trong tin ${bt.id}`)); }
    }
    // phụ đề
    if (typeof s.text === "string") validateChunks(s.text, s.subtitle_chunks, { maxChars: fmt.subtitleMaxChars, maxLines: fmt.subtitleMaxLines }).forEach((m) => err("subtitle", `${at}.subtitle_chunks`, m));
  });

  // trùng chuỗi 8 từ với tiêu đề nguồn: kiểm trên lời đọc nối liền của cả tin (hoặc cả phần intro/headlines/outro)
  const quoteExempt = [];
  if (corpus) {
    const groups = new Map();
    for (const s of script.segments) if (isObj(s) && typeof s.text === "string") { const k = s.topic_id ?? s.section; (groups.get(k) ?? groups.set(k, []).get(k)).push(s); }
    // chữ trên lớp phủ (overlay.lines + overlay.party) là chữ người xem đọc: quét các dòng như một chuỗi nối liền (chuỗi 8 từ có thể vắt qua dòng)
    script.segments.forEach((sg, i) => {
      if (!isObj(sg) || !isObj(sg.overlay)) return;
      const parts = [...(Array.isArray(sg.overlay.lines) ? sg.overlay.lines.map((l, j) => ({ text: String(l), at: `$.segments[${i}].overlay.lines[${j}]` })) : []), ...(sg.overlay.party ? [{ text: String(sg.overlay.party), at: `$.segments[${i}].overlay.party` }] : [])];
      if (!parts.length) return;
      const { hits } = scanCopied(parts.map((x) => x.text), corpus);
      // một lỗi cho mỗi lớp phủ (liệt kê các chuỗi trùng), không lặp theo từng chuỗi
      if (hits.length) err("dup8", parts[hits[0].segs[0]].at, `chữ trên hình trùng chuỗi ${NGRAM} từ với tiêu đề nguồn: ${hits.map((h) => `"${h.gram}"`).join("; ")}`);
    });
    for (const [key, segs] of groups) {
      const { hits, exempt } = scanCopied(segs.map((s) => s.text), corpus, { quotes: quotesOf(briefTopics.get(key)) });
      hits.forEach((h) => err("dup8", `${segs[h.segs[0]].id}`, `trùng chuỗi ${NGRAM} từ với tiêu đề nguồn: "${h.gram}"`));
      exempt.forEach((x) => quoteExempt.push({ topic: key, segs: x.segs.map((i) => segs[i].id), quote: x.quote, words: x.words, speaker: x.speaker }));
    }
  }

  // thứ tự phần + parties
  checkOrder(script.segments, format, err, !!opts.partial, new Set(opts.extendedTopics ?? []), new Set(opts.unsafeTopics ?? []), disputedIndex(opts.brief));
  for (const [tid, bt] of briefTopics) {
    if (!topicIds.has(tid)) continue;
    const spoken = script.segments.filter((s) => s.topic_id === tid && s.section === "parties").map((s) => s.overlay?.party ?? "");
    if (format === "long" && bt.parties.length >= 2) bt.parties.filter((p) => !spoken.some((x) => samePartyName(x, p.name))).forEach((p) => err("parties", `topic:${tid}`, `thiếu bên "${p.name}" trong phần parties`));
  }

  // cảnh: nhịp 5–8 s, mỗi hình tối đa 2 cảnh/tin
  const scenes = buildScenes(script.segments);
  const seenTopicScene = new Map();
  scenes.forEach((sc, i) => {
    const prev = scenes[i - 1];
    if (sc.dur > SCENE_MAX_S + 0.05) timing("scene_long", `scene@${sc.segIds[0]}`, `cảnh ${sc.dur.toFixed(1)} s > ${SCENE_MAX_S} s: tách ở ranh giới subtitle_chunks và dùng visual.alt`);
    if (sc.dur < SCENE_MIN_S - 0.05 && prev && prev.topic_id === sc.topic_id && sc.topic_id !== null) {
      // Chỉ là lỗi khi thật sự gộp được vào cảnh trước mà không vượt 8 s; nếu không thì chỉ cảnh báo.
      if (prev.dur + sc.dur <= SCENE_MAX_S) timing("scene_short", `scene@${sc.segIds[0]}`, `cảnh ${sc.dur.toFixed(1)} s < ${SCENE_MIN_S} s: giữ hình của câu trước (gộp được: ${(prev.dur + sc.dur).toFixed(1)} s)`);
      else warn("scene_short", `scene@${sc.segIds[0]}`, `cảnh ${sc.dur.toFixed(1)} s < ${SCENE_MIN_S} s nhưng gộp với cảnh trước sẽ vượt ${SCENE_MAX_S} s`);
    }
    const v = visuals.get(sc.ref);
    if (sc.topic_id !== null && v && v.kind !== "graphic") {
      const k = `${sc.topic_id}|${sc.ref}`;
      const n = (seenTopicScene.get(k) ?? 0) + 1;
      seenTopicScene.set(k, n);
      if (n === MAX_SCENES_PER_VISUAL + 1) err("visual_reuse", `scene@${sc.segIds[0]}`, `hình "${sc.ref}" dùng quá ${MAX_SCENES_PER_VISUAL} cảnh trong tin ${sc.topic_id}`);
    }
  });

  // tổng thời lượng theo format
  const total = totalSeconds(script.segments);
  if (!opts.partial && (total < fmt.minSec || total > fmt.maxSec)) timing("duration", "$", `tổng ${total.toFixed(0)} s ngoài khoảng ${fmt.minSec}–${fmt.maxSec} s của format ${format}`);

  return { errors, warnings, quoteExempt };
}

/** Dấu hiệu một câu nêu chỗ còn tranh cãi (ai nói/chưa kiểm chứng/khác nhau giữa các nguồn). */
const DISPUTED_CAVEAT = /(?<![\p{L}\p{N}])(chưa (?:được )?(?:kiểm chứng|xác nhận)|không xác nhận|cáo buộc|phủ nhận|bác bỏ|tranh cãi|trái ngược|mâu thuẫn|khác nhau giữa|theo tuyên bố)(?![\p{L}\p{N}])/iu;
const normText = (t) => String(t ?? "").toLowerCase().replace(/\s+/g, " ").replace(/[\s.!?…"”')\]]+$/u, "").trim();
/** topic_id → chuỗi chuẩn hóa của mọi fact disputed trong brief (text + figures); dùng để tự tính lại cờ disputed của segment. */
function disputedIndex(brief) {
  return new Map((brief?.topics ?? []).map((t) => [t.id, (t.facts ?? []).filter((f) => f.status === "disputed").map((f) => normText(`${f.text ?? ""} ${f.figures ?? ""}`)).join(" | ")]));
}

/** Cờ `disputed` do segment tự gắn không được tin: chỉ miễn khi lời của segment nằm nguyên văn trong fact disputed của brief. */
const isDisputedSeg = (s, idx) => { const h = idx.get(s.topic_id); const t = normText(s.text); return !!(s.disputed && h && t && h.includes(t)); };

function checkOrder(segments, format, err, partial, extended = new Set(), unsafe = new Set(), disputed = new Map()) {
  const order = (s) => TOPIC_SECTION_ORDER.indexOf(s);
  const seq = segments.map((s) => s.section);
  const first = seq.findIndex((x) => x !== "intro" && x !== "headlines");
  if (seq.includes("intro") && seq.indexOf("intro") !== 0) err("order", "$.segments", "intro phải đứng đầu");
  if (format === "long" && !partial && !seq.includes("headlines")) err("order", "$.segments", "bản long phải có phần headlines liệt kê các tin");
  if (seq.includes("outro") && seq.lastIndexOf("outro") !== seq.length - 1) err("order", "$.segments", "outro phải đứng cuối");
  if (seq.slice(0, first).some((x) => x === "outro") || seq.some((x, i) => (x === "intro" || x === "headlines") && i > first && first >= 0)) err("order", "$.segments", "intro/headlines phải đứng trước các tin");
  let cur = null, last = -1;
  for (const s of segments) {
    if (s.topic_id === null) continue;
    if (s.topic_id !== cur) { cur = s.topic_id; last = -1; if (s.section !== "title") err("order", `${s.id}`, `tin ${cur} phải mở đầu bằng title`); }
    const o = order(s.section);
    if (o < 0) { err("order", s.id, `phần "${s.section}" không thuộc một tin`); continue; }
    if (o < last) err("order", s.id, `phần "${s.section}" sai thứ tự (title → body → background → parties → analysis → watch_next)`);
    last = Math.max(last, o);
    if (format === "short" && !["title", "body"].includes(s.section)) err("order", s.id, "bản short chỉ gồm title và body");
  }
  if (format === "short") {
    const perTopic = new Map();
    for (const s of segments) if (s.section === "body" && !isDisputedSeg(s, disputed)) perTopic.set(s.topic_id, (perTopic.get(s.topic_id) ?? 0) + 1);
    for (const [t, n] of perTopic) {
      if (unsafe.has(t)) continue; // đã báo short_unsafe_cut; không báo thêm lỗi order trùng
      if (n > 3) err("order", `topic:${t}`, "bản short mỗi tin tối đa 3 đoạn body (2, hoặc 3 khi phải giữ mệnh đề điều kiện/giới hạn của câu dẫn)");
      else if (n === 3 && !extended.has(t)) err("order", `topic:${t}`, "bản short: 3 đoạn body chỉ cho tin short_extended (giữ mệnh đề điều kiện/giới hạn); còn lại tối đa 2");
    }
  }
  const reopened = new Set();
  let prev = null;
  for (const s of segments) { if (s.topic_id !== null && s.topic_id !== prev) { if (reopened.has(s.topic_id)) err("order", s.id, `tin ${s.topic_id} xuất hiện rời rạc`); reopened.add(s.topic_id); } if (s.topic_id !== null) prev = s.topic_id; }
}
