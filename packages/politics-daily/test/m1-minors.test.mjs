/** Năm lỗi Minor của PR #12 (Tester, 69409cc): F2 tệp cục bộ thiếu, F3 lộ traceback, F4 cue lệch, F5 nhãn thẻ, F6 từ ghép hàng hải. Mỗi lỗi có ca đỏ trên 69409cc. */
import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MEDIA_LABEL, textCardLayer } from "../src/media/cards.mjs";
import { planSceneOverlays } from "../src/video/overlay-generic.mjs";
import { chunkSubtitlePhrases } from "../src/video/subtitle-phrase.mjs";

const tmp = () => mkdtemp(path.join(os.tmpdir(), "s2v-m1m-"));
// ---------- F5 ----------
test("F5: cảnh card trong kịch bản có nhãn ĐỒ HỌA MINH HỌA ở mọi lớp, không có dòng ghi công ảnh", () => {
  const scene = { id: "s4", type: "card", narration: "x", card: { kind: "title", title: "Tiêu đề" }, tts_sec: 6, meta: { audio_start: 0, segments: [{ id: "s4#0", text: "Câu một của thẻ.", duration: 3 }, { id: "s4#1", text: "Câu hai của thẻ.", duration: 3 }] } };
  const p = planSceneOverlays({ scenes: [scene] });
  assert.deepEqual(p.errors, []);
  assert.ok(p.scenes[0].layers.length >= 2);
  for (const l of p.scenes[0].layers) { assert.ok(l.svg.includes(MEDIA_LABEL.graphic), "thiếu nhãn"); assert.doesNotMatch(l.svg, /Ảnh:|Đồ họa: /); }
});

test("F5: textCardLayer không truyền label thì đầu ra y như D9 (không có nhãn)", () => {
  const a = textCardLayer({ title: "Tiêu đề", subtitle: "Phụ đề" }), b = textCardLayer({ title: "Tiêu đề", subtitle: "Phụ đề", label: undefined });
  assert.equal(a.svg, b.svg);
  assert.ok(!a.svg.includes(MEDIA_LABEL.graphic));
  const c = textCardLayer({ title: "Tiêu đề", subtitle: "Phụ đề", label: MEDIA_LABEL.graphic });
  assert.ok(c.svg.includes(MEDIA_LABEL.graphic));
  assert.equal(c.boxes.length, a.boxes.length + 1);
});

// ---------- F6 ----------
test("F6: thương thuyền và từ ghép hàng hải/quân sự không bị tách ở mọi bề rộng", () => {
  const compounds = ["thương thuyền", "chiến thuyền", "hàng hải", "hải phận", "tuần dương", "khu trục", "phong tỏa", "thủy lôi", "thuyền trưởng", "tàu buôn", "lục quân", "bộ binh", "chiến thuật", "quá cảnh"];
  let checked = 0;
  for (const c of compounds) {
    const text = `Hai bên bàn về vấn đề ${c} trước khi đưa ra quyết định cuối cùng của cuộc họp kéo dài suốt cả đêm.`;
    for (let maxW = 600; maxW <= 1759; maxW += 29) {
      const pieces = chunkSubtitlePhrases(text, maxW);
      for (let i = 0; i + 1 < pieces.length; i++) {
        const [a, b] = c.split(" ");
        assert.ok(!(pieces[i].endsWith(` ${a}`) && pieces[i + 1].startsWith(b)), `"${c}" bị tách ở maxW=${maxW}: ${pieces[i]} | ${pieces[i + 1]}`);
      }
      checked++;
    }
  }
  assert.ok(checked > 500);
});
