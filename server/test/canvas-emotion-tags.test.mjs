/** Canvas: câu gửi node "Đọc lời" còn tag cảm xúc và tách đúng như bước dựng (khoá cache khớp). */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { setupApp } from "./helpers.mjs";

const { cleanup } = await setupApp();
after(cleanup);

const { sentencesOf } = await import("../modules/canvas/doc-builder.mjs");
const { taggedSentences } = await import("../../packages/politics-daily/src/speech-tags.mjs");

test("sentencesOf: câu chỉ có tag ghép vào câu trước, giống narrate.mjs", () => {
  const p = "Xong rồi. [thở dài] [CƯỜI] Đi thôi.";
  assert.deepEqual(sentencesOf([p]).map((s) => s.text), taggedSentences(p).map((c) => c.say));
  assert.deepEqual(sentencesOf(["Xong. [thở dài]"]), [{ id: "s01#0", text: "Xong. [thở dài]" }]);
});
