/**
 * Ghép script.json v2 cho cả bản tin: intro/headlines/outro bằng template, từng tin bằng agy (song song, tối đa `concurrency`)
 * hoặc template. Chưa có thời lượng TTS thật: `segments[].duration` được gán sau khi TTS xong rồi kiểm lại với `actualDurations`.
 */
import {
  FORMATS, SCRIPT_SCHEMA, buildSourcesLine, graphicVisual, toScriptVisual,
} from "./format.mjs";
import { writeTopic, DEFAULT_MODEL } from "./agy.mjs";
import { splitSubtitle } from "./subtitle.mjs";
import { assignVisuals, dropCopied, dropCopiedShort, headlineItems, introItems, outroItems, topicItems } from "./template.mjs";
import { briefCorpus, ngramSet, validateScript } from "./validate.mjs";

const pad = (n) => String(n).padStart(2, "0");

/** Chạy `fn` cho từng phần tử với tối đa `limit` việc song song, giữ nguyên thứ tự kết quả. */
async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); }
  }));
  return out;
}

/**
 * @param {{ brief: any, format?: "long"|"short", visualsByTopic?: Record<string, any[]>, agy?: null | { model?: string, timeoutMs?: number, concurrency?: number, bin?: string, binArgs?: string[], cacheDir?: string, run?: Function },
 *   templateReason?: string, rawCorpus?: string[], lowerThird?: boolean }} o
 *   `lowerThird: false` = không có lớp phủ lower_third (mặc định true, giữ hành vi cũ).
 *   `agy: null` = không gọi agy (toàn bộ template, lý do `templateReason`).
 */
/** Tắt lớp phủ lower_third: giữ `party` (validator cần tên bên), bỏ `lines`. */
const withoutLowerThird = (s) => (s.overlay?.type === "lower_third" ? { ...s, overlay: { type: "none", ...(s.overlay.party ? { party: s.overlay.party } : {}) } } : s);

export async function buildScript({ brief, format = "long", visualsByTopic = {}, agy = null, templateReason = "agy tắt theo cấu hình", rawCorpus = [], lowerThird = true }) {
  const fmt = FORMATS[format];
  if (!fmt) throw new Error(`format không hợp lệ: ${format}`);
  const corpus = briefCorpus(brief, rawCorpus);
  const corpusSet = ngramSet(corpus);
  const topicsOut = [];
  const calls = [];
  const segments = [];
  const visuals = new Map();
  const addVisual = (v) => { if (visuals.has(v.id) && visuals.get(v.id) !== v && visuals.get(v.id).source_page !== v.source_page) throw new Error(`id hình trùng giữa các tin: ${v.id}`); visuals.set(v.id, v); };

  const intro = introItems(brief, format);
  assignVisuals(intro, [], { graphicId: "g-intro" }).graphics.forEach(addVisual);
  const headlines = format === "long" ? headlineItems(brief) : [];
  if (headlines.length) assignVisuals(headlines, [], { graphicId: "g-headlines" }).graphics.forEach(addVisual);

  const results = await mapLimit(brief.topics, agy?.concurrency ?? 2, async (topic, i) => {
    const pool = (visualsByTopic[topic.id] ?? topic.visuals ?? []).map(toScriptVisual);
    if (agy) return { topic, pool, ...(await writeTopic(topic, { ...agy, visuals: pool, format, rank: i + 1, corpus, briefSha: brief.sha256, date: brief.date, bannedTerms: brief.exclude?.bannedTerms ?? [], lowerThird })) };
    const kept = (format === "short" ? dropCopiedShort(topicItems(topic, i + 1, format), corpusSet, topic) : dropCopied(topicItems(topic, i + 1, format), corpusSet, topic, { budget: fmt.wordBudgetPerTopic }));
    const fb = assignVisuals(kept.items, pool, { graphicId: `g-${topic.id}` });
    return { topic, pool, segments: fb.items, graphics: fb.graphics, mode: "template", reason: templateReason, call: null, dropped: kept.dropped, budget: kept.budgetDropped ? { dropped: kept.budgetDropped, before: kept.wordsBefore, after: kept.wordsAfter } : null, thin: !!kept.thin, cut: !!kept.cut, unsafe: !!kept.unsafe, extended: !!kept.extended };
  });

  const topicSegs = [];
  const wordBudget = [];
  const dup8Dropped = [], shortThin = [], shortCut = [], shortUnsafe = [], shortExtended = [];
  results.forEach((r, i) => {
    const { topic } = r;
    r.pool.forEach(addVisual);
    r.graphics.forEach(addVisual);
    if (r.call) calls.push(r.call);
    dup8Dropped.push(...(r.dropped ?? []));
    if (r.budget) wordBudget.push({ topic_id: topic.id, script_mode: r.mode, budget: fmt.wordBudgetPerTopic, words_before: r.budget.before, words_after: r.budget.after, dropped: r.budget.dropped.map(({ section, words, text }) => ({ section, words, text })) });
    if (r.thin) shortThin.push(topic.id);
    if (r.cut) shortCut.push(topic.id);
    if (r.unsafe) shortUnsafe.push(topic.id);
    if (r.extended) shortExtended.push(topic.id);
    topicsOut.push({ id: topic.id, script_mode: r.mode, reason: r.reason, card: { title: topic.shortTitle, sources_line: buildSourcesLine(topic) } });
    (lowerThird ? r.segments : r.segments.map(withoutLowerThird)).forEach((s, j) => topicSegs.push({ ...s, id: `t${i + 1}-s${pad(j + 1)}` }));
  });
  // Các tin xếp liền nhau; intro/headlines trước, outro cuối.
  const outro = outroItems(format);
  assignVisuals(outro, [], { graphicId: "g-outro" }).graphics.forEach(addVisual);
  const globals = (items, prefix) => items.map((s, j) => ({ ...s, id: `${prefix}-s${pad(j + 1)}` }));
  for (const s of [...globals(intro, "intro"), ...globals(headlines, "hl"), ...topicSegs, ...globals(outro, "outro")]) {
    segments.push({ ...s, subtitle_chunks: splitSubtitle(s.text, { maxChars: fmt.subtitleMaxChars, maxLines: fmt.subtitleMaxLines }) });
  }

  const modes = new Set(topicsOut.map((t) => t.script_mode));
  const script_mode = modes.size === 1 ? [...modes][0] : "mixed";
  const reasons = topicsOut.filter((t) => t.script_mode === "template").map((t) => `${t.id}: ${t.reason}`);
  const used = new Set(segments.flatMap((s) => [s.visual.ref, ...(s.visual.alt ?? [])]));
  const script = {
    schema: SCRIPT_SCHEMA, date: brief.date, format,
    brief: { path: brief.briefPath, sha256: brief.sha256, status: brief.status, approved_at: brief.approvedAt },
    script_mode, script_mode_reason: script_mode === "llm" ? "" : reasons.join("; ") || templateReason,
    agy: agy ? { model: agy.model ?? DEFAULT_MODEL, calls } : null,
    topics: topicsOut, segments, visuals: [...visuals.values()].filter((v) => used.has(v.id)),
  };
  const { errors, warnings, quoteExempt } = validateScript(script, { brief, format, corpus, lowerThird, extendedTopics: shortExtended, unsafeTopics: shortUnsafe });
  for (const d of dup8Dropped) warnings.push({ code: "dup8_dropped", at: d.topic_id, message: `bỏ câu [${d.section}] trùng tiêu đề nguồn ("${d.gram}"): ${d.text}` });
  for (const id of shortThin) warnings.push({ code: "short_thin", at: id, message: "bản short: sau khi bỏ câu trùng nguồn, không còn câu body nào" });
  for (const id of shortCut) warnings.push({ code: "short_cut", at: id, message: "bản short: mọi câu tóm tắt dài hơn 2 đoạn nói, đã cắt câu đầu còn 2 đoạn và kết bằng dấu chấm" });
  for (const id of shortUnsafe) errors.push({ code: "short_unsafe_cut", at: id, message: "bản short: câu dẫn quá dài và phần bị cắt mở bằng từ điều kiện/giới hạn (nếu, trừ khi, nhưng…); không tự cắt, cần biên tập câu này" });
  for (const id of shortExtended) warnings.push({ code: "short_extended", at: id, message: "bản short: giữ câu dẫn tới 3 đoạn để không tách mệnh đề điều kiện/giới hạn" });
  return { script, errors, warnings, report: { word_budget: wordBudget, dup8_dropped: dup8Dropped, quote_exempt: quoteExempt } };
}

/** script.md: bản đọc nhanh cho người duyệt. */
export function scriptToMarkdown(script) {
  const L = [`# Kịch bản ${script.date} (${script.format}) — ${script.script_mode}`, ""];
  if (script.script_mode_reason) L.push(`> Lý do dùng template: ${script.script_mode_reason}`, "");
  let cur = Symbol();
  for (const s of script.segments) {
    const key = s.topic_id ?? s.section;
    if (key !== cur) { cur = key; const t = script.topics.find((x) => x.id === s.topic_id); L.push(`## ${t ? t.card.title : s.section}`, t ? `_${t.card.sources_line}_` : "", ""); }
    L.push(`- \`${s.id}\` [${s.section}] ${s.text}  ← ${s.visual.ref} (${s.visual.motion})`);
  }
  return L.join("\n") + "\n";
}
