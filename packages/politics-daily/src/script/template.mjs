/**
 * Kịch bản dự phòng bằng template từ các trường của brief (không gọi LLM), cùng bộ chọn hình theo nội dung.
 * Dùng khi agy lỗi/hết hạn mức, hoặc cho intro/headlines/outro.
 */
import { MAX_SCENES_PER_VISUAL, SCENE_MAX_S, SCENE_MIN_S, estimateSeconds, graphicVisual, words } from "./format.mjs";
import { splitClauses, splitSentences } from "./subtitle.mjs";
import { findCopied } from "./validate.mjs";

const MOTION_CYCLE = ["zoom_in", "pan_l", "zoom_out", "pan_r"];
const STOP = new Set(["của", "và", "các", "những", "một", "trong", "với", "cho", "được", "bị", "tại", "từ", "này", "đó", "khi", "đã", "sẽ", "như", "cũng", "nhiều", "hình", "ảnh", "cảnh"]);
const toks = (s) => new Set(String(s).normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !STOP.has(w)));

export const partyShortName = (name) => String(name).replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+/g, " ").trim();
const ensureStop = (t) => (/[.!?…]["”')]?$/.test(t) ? t : `${t}.`);

/** Tách văn bản thành các đoạn nói ≤ maxWords từ: theo câu, câu dài thì gộp các mệnh đề; mệnh đề quá dài thì chia theo từ. */
export function splitForSpeech(text, maxWords = 18) {
  const out = [];
  for (const sentence of splitSentences(text)) {
    if (words(sentence).length <= maxWords) { out.push(sentence); continue; }
    let cur = "";
    const push = (c) => { if (c) out.push(c); };
    for (const clause of splitClauses(sentence)) {
      const joined = cur ? `${cur} ${clause}` : clause;
      if (words(joined).length <= maxWords) { cur = joined; continue; }
      push(cur);
      if (words(clause).length <= maxWords) cur = clause;
      else { const w = words(clause); let i = 0; for (; i + maxWords < w.length; i += maxWords) push(w.slice(i, i + maxWords).join(" ")); cur = w.slice(i).join(" "); }
    }
    push(cur);
  }
  return out;
}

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
  const mk = (section, text, source_ids, overlay = { type: "none" }) => ({ section, topic_id: tid, text, source_ids, overlay });
  const items = [mk("title", ensureStop(`Tin số ${rank}: ${topic.shortTitle}`), [], { type: "lower_third", lines: [topic.title] })];
  const body = splitForSpeech(topic.summary);
  if (format === "short") return [...items, ...body.slice(0, 2).map((t) => mk("body", t, factIds))];
  items.push(...body.map((t) => mk("body", t, factIds)));
  items.push(...splitForSpeech(topic.background).map((t) => mk("background", t, baseIds)));
  for (const p of topic.parties) {
    const name = partyShortName(p.name);
    splitForSpeech(`Phía ${name}: ${p.position}`).forEach((t) => items.push(mk("parties", t, p.source_ids, { type: "lower_third", party: name, lines: [name] })));
  }
  if (topic.significance) items.push(...splitForSpeech(topic.significance).map((t) => mk("analysis", t, baseIds)));
  for (const w of topic.watchNext ?? []) splitForSpeech(`Cần theo dõi: ${w}`).forEach((t) => items.push(mk("watch_next", t, [])));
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
 * Câu template trích gần nguyên văn từ brief có thể trùng chuỗi 8 từ với tiêu đề nguồn (luật dup8). Tách câu đó tại một từ ở giữa
 * chuỗi trùng thành hai đoạn nói liền nhau (cùng cảnh, không ngắt giọng): mỗi đoạn không còn chứa trọn chuỗi 8 từ.
 * @param {any[]} items  câu của topicItems()
 * @param {Set<string>} corpusSet  ngramSet(corpus)
 */
export function breakCopied(items, corpusSet) {
  const hits = (t) => findCopied(t, corpusSet).length;
  const split = (text) => {
    if (!hits(text)) return [text];
    const w = text.split(/\s+/);
    const order = Array.from({ length: w.length - 1 }, (_, i) => i + 1).sort((a, b) => Math.abs(a - w.length / 2) - Math.abs(b - w.length / 2));
    for (const c of order) {
      const l = w.slice(0, c).join(" "), r = w.slice(c).join(" ");
      if (hits(l) + hits(r) < hits(text)) return [...split(l), ...split(r)];
    }
    return [text];
  };
  return items.flatMap((it) => split(it.text).map((text) => ({ ...it, text })));
}
