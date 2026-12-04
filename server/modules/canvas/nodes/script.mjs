/** Node 1 · Kịch bản: kiểm chữ, tách đoạn/câu, ghi input/sentences.json. */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { CanvasError, parseScript, sentencesOf } from "../doc-builder.mjs";

export default {
  id: "script", label: "Kịch bản", kind: "sync",
  run({ dir, script }) {
    const { title, paragraphs } = parseScript(script);
    if (!paragraphs.length) throw new CanvasError("E_SCRIPT_EMPTY", "Kịch bản trống: dán chữ hoặc chọn tệp .txt.");
    const sentences = sentencesOf(paragraphs);
    writeFileSync(path.join(dir, "input", "sentences.json"), JSON.stringify(sentences, null, 2));
    return { detail: { title, paragraphs: paragraphs.length, sentences: sentences.length, chars: paragraphs.join("").length } };
  },
};
