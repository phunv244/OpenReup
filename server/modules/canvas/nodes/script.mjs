/** Node 1 · Kịch bản: kiểm chữ, tách đoạn/câu, ghi input/sentences.json. */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { CanvasError, parseScript, sentencesOf } from "../doc-builder.mjs";
import { fromJunoScript } from "../juno-import.mjs";
import { readSource } from "../repo.mjs";

export default {
  id: "script", label: "Kịch bản", kind: "sync",
  run({ dir, script, project }) {
    const source = readSource(project.id);
    if (source) { // dự án nạp từ JSON Juno: câu lấy từ narration của từng cảnh (khoá cache TTS là văn bản)
      const { doc, sentences } = fromJunoScript(source);
      writeFileSync(path.join(dir, "input", "sentences.json"), JSON.stringify(sentences, null, 2));
      return { detail: { source: "juno", title: doc.title, paragraphs: doc.scenes.length, sentences: sentences.length, chars: doc.scenes.reduce((n, s) => n + s.narration.length, 0) } };
    }
    const { title, paragraphs } = parseScript(script);
    if (!paragraphs.length) throw new CanvasError("E_SCRIPT_EMPTY", "Kịch bản trống: dán chữ hoặc chọn tệp .txt.");
    const sentences = sentencesOf(paragraphs);
    writeFileSync(path.join(dir, "input", "sentences.json"), JSON.stringify(sentences, null, 2));
    return { detail: { title, paragraphs: paragraphs.length, sentences: sentences.length, chars: paragraphs.join("").length } };
  },
};
