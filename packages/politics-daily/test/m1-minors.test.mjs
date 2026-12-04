/** Năm lỗi Minor của PR #12 (Tester, 69409cc): F2 tệp cục bộ thiếu, F3 lộ traceback, F4 cue lệch, F5 nhãn thẻ, F6 từ ghép hàng hải. Mỗi lỗi có ca đỏ trên 69409cc. */
import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chunkSubtitlePhrases } from "../src/video/subtitle-phrase.mjs";

const tmp = () => mkdtemp(path.join(os.tmpdir(), "s2v-m1m-"));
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
