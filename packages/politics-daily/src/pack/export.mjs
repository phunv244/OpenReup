#!/usr/bin/env node
// Dùng: node src/pack/export.mjs [--topic T1|T1,T2|all] [--dir <thư mục fixture>] [--out <thư mục>]
// Từ fixture ghi: <T>.json (schema Juno), <T>.voice.txt (lời đọc), <T>.credits.txt (dòng ghi công ảnh).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_OUT } from "./build.mjs";
import { toJunoTopic, validateJuno } from "./juno.mjs";
import { hiddenTerms, imageCredit, imageHasHidden, renderFact, speakableFacts } from "./rules.mjs";

/** Lời đọc: tiêu đề, tóm tắt, dữ kiện được phép đọc (qua renderFact), phát ngôn kèm bên. CẦN KIỂM không bao giờ ra. */
export function voiceScript(t) {
  const facts = speakableFacts(t).map(renderFact);
  const quotes = t.quotes.map((q) => `${q.speaker} (${q.party}${q.reported_by ? `, qua ${q.reported_by}` : ""}): "${q.text}"`);
  return [t.title, "", "TÓM TẮT", ...t.summary, "", "DỮ KIỆN", ...facts.map((f) => `- ${f}`), "", "PHÁT NGÔN", ...quotes.map((q) => `- ${q}`), ""].join("\n");
}

/** Dòng ghi công hiện trên màn hình. Ảnh bị loại không có dòng. CC BY-SA luôn kèm giấy phép + tác giả (nằm trong attribution_text). */
export function creditLines(t) {
  const terms = hiddenTerms(t);
  return t.images.filter((i) => !i.excluded && !imageHasHidden(i, terms)).map((i) => {
    const line = imageCredit(i);
    const cap = i.is_archive ? `${i.caption}\n   ` : "";
    return `${i.id}: ${cap}${line}${/SA/.test(i.license) ? "  [CC BY-SA: giữ cùng giấy phép nếu chỉnh sửa]" : ""}`;
  });
}

export function exportTopic(id, { dir = DEFAULT_OUT, out = dir } = {}) {
  const internal = JSON.parse(readFileSync(join(dir, `${id}.audit.json`), "utf8"));
  const juno = toJunoTopic(internal);
  const errs = validateJuno(juno);
  if (errs.length) throw new Error(`${id} sai schema Juno:\n- ${errs.join("\n- ")}`);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${id}.json`), `${JSON.stringify(juno, null, 2)}\n`);
  writeFileSync(join(out, `${id}.voice.txt`), voiceScript(internal));
  writeFileSync(join(out, `${id}.credits.txt`), `${creditLines(internal).join("\n")}\n`);
  return { juno, voice: voiceScript(internal), credits: creditLines(internal) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  try {
    const sel = arg("--topic") ?? "T1";
    const ids = sel === "all" ? ["T1", "T2", "T3", "T4"] : sel.split(",");
    for (const id of ids) {
      const r = exportTopic(id, { dir: arg("--dir"), out: arg("--out") });
      console.log(`${r.juno.topic_id}: facts=${r.juno.facts.length} (schema Juno hợp lệ), ảnh ghi công=${r.credits.length}`);
    }
  } catch (e) { console.error(e.message); process.exit(1); }
}
