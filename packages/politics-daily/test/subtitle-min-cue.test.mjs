import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { FPS, borrowShortCues, sceneCues } from "../src/video/overlay-plan.mjs";
import { chunkSubtitlePhrases } from "../src/video/subtitle-phrase.mjs";
import { spokenWeights } from "../src/video/spoken-weights.mjs";

const data = JSON.parse(fs.readFileSync(new URL("./fixtures/v25-segments.json", import.meta.url), "utf8"));
const frames = (c) => Math.round((c.to - c.from) * FPS);

test("T1: v2.5 với minCueSec=1 không còn khối nào dưới 30 khung (bản cũ có 2 khối 27 và 29 khung)", () => {
  for (const s of data.scenes) for (const c of sceneCues(s, chunkSubtitlePhrases, { minCueSec: 1, log: [] })) assert.ok(frames(c) >= 30, `${s.id} "${c.text}" ${frames(c)} khung`);
});

test("T1: không bật minCueSec (đường D9/mặc định) thì hành vi cũ: vẫn còn khối ngắn, chia theo ký tự", () => {
  const short = data.scenes.flatMap((s) => sceneCues(s, chunkSubtitlePhrases)).filter((c) => frames(c) < 30);
  assert.ok(short.length >= 2, "đường mặc định không được đổi");
});

test("T1: chữ các khối ghép lại đúng chữ câu, mốc liền nhau, tổng bằng thời lượng câu", () => {
  const text = "Ngày 21/11 có 1.200 người chết trong đợt không kích kéo dài suốt đêm qua tại thành phố.";
  const cues = sceneCues({ meta: { segments: [{ text, duration: 9, gap: 0 }] } }, chunkSubtitlePhrases, { minCueSec: 1, log: [] });
  assert.equal(cues.map((c) => c.text).join(" "), text);
  cues.forEach((c, i) => i && assert.ok(Math.abs(c.from - cues[i - 1].to) < 1e-6));
  assert.ok(Math.abs(cues.at(-1).to - 9) < 1e-6);
});

test("F4: câu có số, mốc ngắt lệch ≤ 0,5 s so với mốc tính tay theo âm tiết lời đọc", () => {
  const text = "Ngày 21/11 có 1.200 người chết trong đợt không kích kéo dài suốt đêm qua tại thành phố.";
  const say = "Ngày hai mươi mốt tháng mười một có một nghìn hai trăm người chết trong đợt không kích kéo dài suốt đêm qua tại thành phố.";
  const [a, b] = [14, 8], total = 26; // 14 + 8 + 4 âm tiết đọc
  const cues = sceneCues({ meta: { segments: [{ text, say, duration: 9, gap: 0 }] } }, chunkSubtitlePhrases, { minCueSec: 1, log: [] });
  assert.equal(cues[0].text, "Ngày 21/11 có 1.200 người chết");
  assert.ok(Math.abs(cues[0].to - (9 * a) / total) <= 0.5, `mốc 1: ${cues[0].to}`);
  assert.ok(Math.abs(cues[1].to - (9 * (a + b)) / total) <= 0.5, `mốc 2: ${cues[1].to}`);
});

test("spokenWeights: đếm âm tiết lời đọc, gom âm tiết đọc thêm về mảnh trước", () => {
  assert.deepEqual(spokenWeights(["Ngày 21/11 có", "1.200 người chết."], "Ngày hai mươi mốt tháng mười một có một nghìn hai trăm người chết."), [8, 6]);
  assert.equal(spokenWeights(["Ukrenergo báo", "mất điện."], "U-cờ-ren-néc-gô báo mất điện.")[0], 6);
  assert.deepEqual(spokenWeights(["một hai", "ba"]), [2, 1]); // không có say: số từ hiển thị
  assert.ok(spokenWeights(["a", "b"], "x").every((w) => w > 0));
});

test("borrowShortCues: mượn ≤ 0,3 s từ phần dư của khối kề cùng câu, không đụng khối câu khác", () => {
  const cues = [{ from: 0, to: 0.8, text: "a", seg: 0 }, { from: 0.8, to: 3, text: "b", seg: 0 }, { from: 3, to: 3.5, text: "c", seg: 1 }];
  const out = borrowShortCues(cues, 1);
  assert.ok(Math.abs(out[0].to - 1) < 1e-9 && Math.abs(out[1].from - 1) < 1e-9);
  assert.deepEqual(out[2], cues[2], "khối khác câu không được mượn");
  const far = borrowShortCues([{ from: 0, to: 0.4, text: "a", seg: 0 }, { from: 0.4, to: 3, text: "b", seg: 0 }], 1);
  assert.ok(Math.abs(far[0].to - 0.7) < 1e-9, "chỉ mượn tối đa 0,3 s");
});
