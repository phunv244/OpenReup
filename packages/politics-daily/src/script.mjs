/** Kịch bản dạng template (script_mode=template) + kiểm chuỗi trùng nguồn. */

const words = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);

/** Trả về chuỗi `n` từ liên tiếp trùng với một tin nguồn (title/description), hoặc null. */
export function findVerbatimOverlap(text, sourceTexts, n = 8) {
  const w = words(text);
  const grams = new Set();
  for (const s of sourceTexts) { const sw = words(s); for (let i = 0; i + n <= sw.length; i++) grams.add(sw.slice(i, i + n).join(" ")); }
  for (let i = 0; i + n <= w.length; i++) { const g = w.slice(i, i + n).join(" "); if (grams.has(g)) return g; }
  return null;
}

export function buildScript(config, matched, { mode = "template", modeReason = "" } = {}) {
  const sourceTexts = matched.flatMap((m) => m.items.flatMap((i) => [i.title, i.description]));
  const sentences = [];
  const push = (kind, topicId, shot, text) => {
    const dup = findVerbatimOverlap(text, sourceTexts);
    if (dup) throw new Error(`Câu trùng ${dup.split(" ").length} từ liên tiếp với nguồn: "${dup}"`);
    sentences.push({ id: sentences.length, kind, topicId, shot, text });
  };
  config.intro.text.forEach((t) => push("intro", null, config.intro.shot, t));
  for (const t of config.topics) for (const s of t.sentences) push("topic", t.id, s.shot, s.text);
  config.outro.text.forEach((t) => push("outro", null, config.outro.shot, t));
  return { date: config.date, script_mode: mode, script_mode_reason: modeReason, disclaimer: config.disclaimer, sentences };
}

export function scriptToMarkdown(script, config) {
  const lines = [`# Bản tin chính trị thế giới ${config.date}`, "", `> ${config.disclaimer}`, `> script_mode: ${script.script_mode}${script.script_mode_reason ? ` (${script.script_mode_reason})` : ""}`, ""];
  let cur = "";
  for (const s of script.sentences) {
    const head = s.kind === "topic" ? config.topics.find((t) => t.id === s.topicId).title : s.kind === "intro" ? "Mở đầu" : "Kết";
    if (head !== cur) { lines.push(`## ${head}`, ""); cur = head; }
    lines.push(`- [${s.shot}] ${s.text}`);
  }
  return lines.join("\n") + "\n";
}
