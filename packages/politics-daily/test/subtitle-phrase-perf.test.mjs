import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { chunkSubtitlePhrases } from "../src/video/subtitle-phrase.mjs";
import { chunkSubtitlePhrasesLegacy } from "./fixtures/chunk-legacy.mjs";

const sentences = JSON.parse(fs.readFileSync(new URL("./fixtures/v25-sentences.json", import.meta.url), "utf8")).map((x) => x.text);
const longText = (chars) => {
  const s = sentences.map((t) => t.replace(/[.]$/, ",")).join(" ");
  const cut = [...s].slice(0, chars).join("");
  const rest = [...s].slice(chars).join("").match(/^\S*/)[0]; // kéo dài đến hết từ đang dở: không bao giờ ngắn hơn `chars`
  return (cut + rest).replace(/[,.]$/, "") + ".";
};

test("N4: câu ~900 ký tự ngắt dưới 1 giây (bản cũ 35 giây)", () => {
  const text = longText(903);
  assert.ok([...text].length >= 900, `câu thật phải ≥ 900 ký tự, có ${[...text].length}`);
  chunkSubtitlePhrases(sentences[2]); // khởi động bộ đo chữ, không tính vào thời gian
  let ms = Infinity, out; // lấy min của 3 lần đo: một lần chạy gặp tải máy không làm test rớt oan
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    out = chunkSubtitlePhrases(text);
    ms = Math.min(ms, performance.now() - t0);
  }
  assert.equal(out.join(" "), text);
  assert.ok(ms < 1000, `mất ${Math.round(ms)} ms`);
});

test("N4: kết quả giống hệt bản cũ trên từng câu của fixture", () => {
  for (const s of sentences) assert.deepEqual(chunkSubtitlePhrases(s), chunkSubtitlePhrasesLegacy(s), s);
});

test("N4: kết quả giống hệt bản cũ trên câu ghép dài 150–300 ký tự và nhiều độ rộng khung", () => {
  for (const chars of [150, 220, 300]) {
    const text = longText(chars);
    for (const maxW of [1000, 1556]) assert.deepEqual(chunkSubtitlePhrases(text, maxW), chunkSubtitlePhrasesLegacy(text, maxW), `${chars} ký tự, maxW=${maxW}`);
  }
});

test("N4: các câu mẫu trong test ngắt nghĩa giống bản cũ", () => {
  const src = fs.readFileSync(new URL("./subtitle-phrase-meaning.test.mjs", import.meta.url), "utf8");
  const found = [...src.matchAll(/"([^"\n]{40,})"/g)].map((m) => m[1]);
  assert.ok(found.length >= 3);
  for (const s of found) assert.deepEqual(chunkSubtitlePhrases(s), chunkSubtitlePhrasesLegacy(s), s);
});
