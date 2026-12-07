import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { FPS, borrowShortCues, sceneCues } from "../src/video/overlay-plan.mjs";
import { chunkSubtitlePhrases } from "../src/video/subtitle-phrase.mjs";
import { planSceneOverlays } from "../src/video/overlay-generic.mjs";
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

// ───── T7 + Minor 1: khe 29/30 khung ─────


const mkDoc = (durs, min = 1) => {
  const segments = durs.map((duration, i) => ({ id: `s#${i}`, text: i ? "Tin thứ năm." : "Tin thứ tư.", duration }));
  return { timing: { subtitle_min_sec: min }, scenes: [{ id: "s", type: "image", file: "/x.jpg", narration: "x", caption: "Tiêu đề", credit: { author: "A", license: "CC0" }, tts_sec: durs.reduce((a, b) => a + b, 0), meta: { audio_start: 0, segments } }] };
};

test("T7: mốc cue là khung nguyên và mọi khối ≥ 30 khung khi cảnh đủ chỗ (quét thời lượng quanh ngưỡng)", () => {
  for (let d = 1.0; d < 1.12; d += 0.0137) for (let o = 0; o < 0.1; o += 0.0211) {
    const cues = sceneCues({ tts_sec: o + d + 3, meta: { segments: [{ text: "Một hai ba bốn.", duration: o + 0.0001 }, { text: "Tin thứ tư.", duration: d }, { text: "Đoạn dài hơn một chút để còn chỗ cho khối sau.", duration: 3 }] } }, chunkSubtitlePhrases, { minCueSec: 1, log: [] });
    for (const c of cues) {
      assert.ok(Math.abs(c.from * FPS - Math.round(c.from * FPS)) < 1e-6 && Math.abs(c.to * FPS - Math.round(c.to * FPS)) < 1e-6, `mốc lẻ khung ${c.from}-${c.to}`);
      if (c.text === "Tin thứ tư.") assert.ok(frames(c) >= 30, `${frames(c)} khung (d=${d}, o=${o})`);
    }
  }
});

test("T7: subtitle_short lấy số khung từ lớp phụ đề thật; số cảnh báo = số lớp < 30 khung, khung báo khớp khung dựng (chênh 0)", () => {
  for (let d = 0.9; d < 1.2; d += 0.0137) {
    const plan = planSceneOverlays(mkDoc([d, 1.5])), layers = plan.scenes[0].layers.map((l) => l.to - l.from);
    const shortFrames = layers.filter((n) => n < 30), warned = plan.warnings.filter((w) => w.code === "subtitle_short").map((w) => +/chỉ (\d+) khung/.exec(w.message)[1]);
    assert.deepEqual(warned, shortFrames, `d=${d}: lớp ${layers}`);
  }
  const clipped = planSceneOverlays({ ...mkDoc([1.2, 1.2]), scenes: [{ ...mkDoc([1.2, 1.2]).scenes[0] }, { ...mkDoc([2]).scenes[0], id: "t", meta: { audio_start: 2.0, segments: [{ id: "t#0", text: "Tin thứ tư.", duration: 2 }] }, tts_sec: 2 }] });
  const lens = clipped.scenes[0].layers.map((l) => l.to - l.from);
  assert.deepEqual(clipped.warnings.filter((w) => w.scene_id === "s").map((w) => +/chỉ (\d+) khung/.exec(w.message)[1]), lens.filter((n) => n < 30), "cảnh bị cắt theo cảnh kế");
});

test("T7: D9 (không truyền minCueSec) không đổi: mốc không làm tròn khung, không gộp/kéo", () => {
  const cues = sceneCues({ tts_sec: 9, meta: { segments: [{ text: "Tin thứ tư.", duration: 0.1234 }, { text: "Tin thứ năm.", duration: 0.5 }] } }, chunkSubtitlePhrases);
  assert.equal(cues.length, 2); assert.equal(cues[0].to, 0.1234);
});
