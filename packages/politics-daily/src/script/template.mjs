/**
 * Kịch bản dự phòng bằng template từ các trường của brief (không gọi LLM), cùng bộ chọn hình theo nội dung.
 * Dùng khi agy lỗi/hết hạn mức, hoặc cho intro/headlines/outro.
 */
import { MAX_SCENES_PER_VISUAL, SCENE_MAX_S, SCENE_MIN_S, estimateSeconds, graphicVisual, words } from "./format.mjs";
import { splitClauses, splitSentences } from "./subtitle.mjs";
import { scanCopied, speakersOf } from "./validate.mjs";

const MOTION_CYCLE = ["zoom_in", "pan_l", "zoom_out", "pan_r"];
const STOP = new Set(["của", "và", "các", "những", "một", "trong", "với", "cho", "được", "bị", "tại", "từ", "này", "đó", "khi", "đã", "sẽ", "như", "cũng", "nhiều", "hình", "ảnh", "cảnh"]);
const toks = (s) => new Set(String(s).normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !STOP.has(w)));

export const partyShortName = (name) => String(name).replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+/g, " ").trim();
const ensureStop = (t) => (/[.!?…]["”')]?$/.test(t) ? t : `${t}.`);

// Từ nối/giới từ: cắt ngay TRƯỚC những từ này thì không chẻ đôi từ ghép (tiếng Việt tính theo âm tiết: "hư | hại", "kinh | tế").
const BREAK_BEFORE = new Set(["và", "của", "ở", "tại", "với", "để", "cho", "trong", "từ", "khi", "nhưng", "nên", "sau", "trước", "giữa", "về", "theo", "bởi", "do", "nếu", "mà", "đã", "sẽ", "đang", "bị", "được", "cùng", "hoặc", "trên", "dưới", "sang", "vào", "ra"]);
const MIN_PIECE = 4;

/** Chia một mệnh đề quá dài thành các đoạn đều nhau ≤ maxWords, ưu tiên cắt trước từ nối (lệch tối đa 5 từ so với điểm chia đều). */
export function splitWords(w, maxWords) {
  const n = w.length, k = Math.ceil(n / maxWords);
  const cuts = [0];
  for (let j = 1; j < k; j++) {
    const prev = cuts.at(-1);
    const lo = Math.max(prev + MIN_PIECE, n - (k - j) * maxWords), hi = Math.min(prev + maxWords, n - (k - j) * MIN_PIECE);
    const target = Math.min(hi, Math.max(lo, Math.round((n * j) / k)));
    let best = target;
    for (let d = 0; d <= 5; d++) {
      const c = [target - d, target + d].find((x) => x >= lo && x <= hi && BREAK_BEFORE.has(w[x].toLowerCase()) && !BREAK_BEFORE.has(w[x - 1].toLowerCase()));
      if (c !== undefined) { best = c; break; }
    }
    cuts.push(best);
  }
  cuts.push(n);
  return cuts.slice(0, -1).map((a, i) => w.slice(a, cuts[i + 1]).join(" "));
}

/** Tách văn bản thành các câu, mỗi câu là danh sách đoạn nói ≤ maxWords từ (câu dài thì gộp các mệnh đề; mệnh đề quá dài thì chia theo từ). */
export function speechUnits(text, maxWords = 18) {
  return splitSentences(text).map((sentence) => {
    if (words(sentence).length <= maxWords) return [sentence];
    const out = [];
    let cur = "";
    const push = (c) => { if (c) out.push(c); };
    for (const clause of splitClauses(sentence)) {
      const joined = cur ? `${cur} ${clause}` : clause;
      if (words(joined).length <= maxWords) { cur = joined; continue; }
      push(cur);
      if (words(clause).length <= maxWords) cur = clause;
      else { const parts = splitWords(words(clause), maxWords); parts.slice(0, -1).forEach((x) => push(x)); cur = parts.at(-1); }
    }
    push(cur);
    return out;
  });
}

/** Như speechUnits nhưng trả phẳng các đoạn nói. */
export const splitForSpeech = (text, maxWords = 18) => speechUnits(text, maxWords).flat();

const dateWords = (iso) => { const [y, m, d] = iso.split("-").map(Number); return `ngày ${d} tháng ${m} năm ${y}`; };

/** Câu mở đầu bản tin; không gắn với tin nào. */
export function introItems(brief, format) {
  const n = brief.topics.length;
  const text = format === "long"
    ? `Xin chào. Đây là bản tin chính trị thế giới ${dateWords(brief.date)}. Hôm nay có ${n} tin đáng chú ý, được tổng hợp và kiểm chéo từ nhiều nguồn độc lập.`
    : `Bản tin chính trị thế giới ${dateWords(brief.date)}: ${n} tin đáng chú ý.`;
  return splitSentences(text).map((t) => ({ section: "intro", topic_id: null, text: t, source_ids: [], overlay: { type: "none" } }));
}

/** Phần điểm tin (chỉ bản long): mỗi tin một câu, lớp chữ liệt kê tiêu đề. */
export function headlineItems(brief) {
  const lines = brief.topics.map((t, i) => `${i + 1}. ${t.shortTitle}`);
  return brief.topics.map((t, i) => ({ section: "headlines", topic_id: null, text: ensureStop(`Tin số ${i + 1}: ${t.shortTitle}`), source_ids: [], overlay: { type: "headlines", lines } }));
}

export const outroItems = (format) => splitSentences(format === "long"
  ? "Đó là các tin chính trị thế giới hôm nay. Thông tin có thể được cập nhật khi các nguồn có thêm xác nhận. Cảm ơn bạn đã theo dõi, hẹn gặp lại ở bản tin tiếp theo."
  : "Đó là các tin chính trị thế giới hôm nay. Hẹn gặp lại.").map((t) => ({ section: "outro", topic_id: null, text: t, source_ids: [], overlay: { type: "none" } }));

const uniq = (a) => [...new Set(a)];

/** Các câu (chưa gắn hình) của một tin theo template. */
export function topicItems(topic, rank, format) {
  const tid = topic.id;
  const factIds = uniq(topic.facts.flatMap((f) => f.source_ids)).slice(0, 3);
  const baseIds = topic.sources.slice(0, 2).map((s) => s.id);
  // `unit`: mã câu gốc; các đoạn nói của cùng một câu cùng `unit` để dropCopied bỏ nguyên câu.
  let unitNo = 0;
  const mk = (section, text, source_ids, overlay = { type: "none" }, unit = `u${unitNo++}`) => ({ section, topic_id: tid, text, source_ids, overlay, unit });
  const add = (section, text, ids, overlay, max) => speechUnits(text, max).flatMap((chunks) => { const u = `u${unitNo++}`; return chunks.map((t) => mk(section, t, ids, overlay, u)); });
  const items = [mk("title", ensureStop(`Tin số ${rank}: ${topic.shortTitle}`), [], { type: "lower_third", lines: [topic.title] })];
  if (format === "short") {
    const body = speechUnits(topic.summary).flatMap((chunks) => { const u = `u${unitNo++}`; return chunks.map((t) => mk("body", t, factIds, undefined, u)); });
    return [...items, ...body.slice(0, 2)];
  }
  items.push(...add("body", topic.summary, factIds));
  items.push(...add("background", topic.background, baseIds));
  for (const p of topic.parties) {
    const name = partyShortName(p.name);
    items.push(...add("parties", `Phía ${name}: ${p.position}`, p.source_ids, { type: "lower_third", party: name, lines: [name] }));
  }
  if (topic.significance) items.push(...add("analysis", topic.significance, baseIds));
  for (const w of topic.watchNext ?? []) items.push(...add("watch_next", `Cần theo dõi: ${w}`, []));
  return items;
}

/**
 * Chia các câu của một tin thành cảnh 5–8 s (quy hoạch động, giảm tổng độ lệch) rồi chọn hình cho từng cảnh theo nội dung:
 * trùng từ giữa `depicts` và lời, đúng loại hình theo phần (sự kiện/bối cảnh/nhân vật), ưu tiên hình ít dùng, mỗi hình ≤ 2 cảnh.
 * Thiếu hình hợp lệ thì dùng đồ họa tự tạo của tin.
 * @returns {{ items: any[], graphics: any[] }}  items đã có `visual`.
 */
export function assignVisuals(items, visuals, { graphicId = "g-topic", durations } = {}) {
  const d = items.map((it, i) => durations?.[i] ?? estimateSeconds(it.text));
  const n = items.length;
  const cost = (s) => (s < SCENE_MIN_S ? (SCENE_MIN_S - s) * 2 : s > SCENE_MAX_S ? (s - SCENE_MAX_S) * 3 : 0);
  const dp = Array(n + 1).fill(Infinity), cut = Array(n + 1).fill(0);
  dp[0] = 0;
  for (let i = 1; i <= n; i++) {
    let sum = 0;
    for (let j = i; j >= 1; j--) {
      sum += d[j - 1];
      if (sum > SCENE_MAX_S * 2 && j < i) break;
      const c = dp[j - 1] + cost(sum) + 0.01;
      if (c < dp[i]) { dp[i] = c; cut[i] = j - 1; }
    }
  }
  const groups = [];
  for (let i = n; i > 0; i = cut[i]) groups.unshift([cut[i], i]);

  const usage = new Map();
  const graphics = [];
  let prev = null;
  const wantMatch = { title: ["event", "place"], body: ["event"], background: ["context", "place"], parties: ["person"], analysis: ["context", "place"], watch_next: ["context", "place"] };
  groups.forEach(([a, b], gi) => {
    const slice = items.slice(a, b);
    const text = toks(slice.map((x) => x.text).join(" "));
    const section = slice[0].section;
    const party = slice.find((x) => x.overlay?.party)?.overlay.party;
    let best = null, bestScore = -Infinity;
    for (const v of visuals) {
      if ((usage.get(v.id) ?? 0) >= MAX_SCENES_PER_VISUAL || v.id === prev) continue;
      const dep = toks(`${v.depicts ?? ""}`);
      let score = [...dep].filter((w) => text.has(w)).length;
      if ((wantMatch[section] ?? []).includes(v.match)) score += 1;
      if (party && [...toks(party)].some((w) => dep.has(w))) score += 3;
      score -= (usage.get(v.id) ?? 0) * 0.5;
      if (score > bestScore) { best = v; bestScore = score; }
    }
    // Không có hình hợp lệ: mỗi cảnh một đồ họa riêng (thẻ bản đồ/số liệu/trích dẫn khác nhau) để không gộp thành một cảnh dài.
    const ref = best ? best.id : `${graphicId}-${gi + 1}`;
    if (!best) graphics.push(graphicVisual(ref, `Đồ họa nền cảnh ${gi + 1} của ${graphicId}`)); else usage.set(best.id, (usage.get(best.id) ?? 0) + 1);
    prev = ref;
    for (const it of slice) it.visual = { ref, motion: MOTION_CYCLE[gi % MOTION_CYCLE.length], focus: [0.5, 0.4] };
  });
  return { items, graphics };
}

/**
 * Luật dup8 cho template: lời đọc nối liền của cả tin không được chứa chuỗi 8 từ trùng tiêu đề nguồn (trừ trích dẫn trực tiếp
 * hợp lệ, xem scanCopied). Câu nào chứa chuỗi trùng thì BỎ NGUYÊN câu (không cắt, không đổi chữ) và ghi vào `dropped`.
 * @param {any[]} items  câu của topicItems() (có `unit`)
 * @param {Set<string>} corpusSet  ngramSet(corpus)
 * @param {any} topic
 * @returns {{ items: any[], dropped: {topic_id: string, section: string, text: string, gram: string}[] }}
 */
export function dropCopied(items, corpusSet, topic) {
  let cur = items;
  const dropped = [];
  for (;;) {
    const { hits } = scanCopied(cur.map((x) => x.text), corpusSet, { speakers: speakersOf(topic) });
    const hit = hits.find((h) => cur[h.segs[0]].section !== "title");
    if (!hit) break;
    const units = new Set(hit.segs.map((i) => cur[i].unit));
    const gone = cur.filter((x) => units.has(x.unit));
    dropped.push({ topic_id: topic.id, section: gone[0].section, text: gone.map((x) => x.text).join(" "), gram: hit.gram });
    cur = cur.filter((x) => !units.has(x.unit));
  }
  return { items: cur.map(({ unit, ...rest }) => rest), dropped };
}
