/** Vòng v2.2 làm lại: khớp tốc độ đọc theo cảnh, phụ đề ≥ subtitle_min_sec, nhãn/ghi công trong credits.json. */
import test from "node:test";
import assert from "node:assert/strict";
import { FPS, sceneCues, stretchShortCues } from "../src/video/overlay-plan.mjs";
import { chunkSubtitlePhrases } from "../src/video/subtitle-phrase.mjs";
import { onScreenCredit } from "../src/script-video/media.mjs";
import { planSceneOverlays } from "../src/video/overlay-generic.mjs";

// ───── (a) phụ đề ≥ subtitle_min_sec ─────
const framesOf = (c) => Math.round(c.to * FPS) - Math.round(c.from * FPS);

test("stretchShortCues: kéo đuôi vào khoảng nghỉ, rồi kéo đầu; không chồng khối kề; hết chỗ thì ghi log", () => {
  const log = [];
  const r = stretchShortCues([{ from: 0, to: 0.93, text: "Tin thứ tư." }, { from: 2, to: 3.5, text: "b" }], 1.0334, 10, log);
  assert.ok(r[0].to - r[0].from >= 1.0334 - 1e-9 && r[0].to <= 2); assert.deepEqual(log, []);
  const tight = stretchShortCues([{ from: 0, to: 2, text: "a" }, { from: 2, to: 2.5, text: "b" }, { from: 2.5, to: 4, text: "c" }], 1, 4, log);
  assert.equal(tight[1].to - tight[1].from, 0.5); assert.equal(log.length, 1); assert.equal(log[0].reason, "no_room"); assert.equal(log[0].text, "b");
  assert.ok(tight.every((c, i) => i === 0 || c.from >= tight[i - 1].to - 1e-9));
  assert.equal(stretchShortCues([{ from: 0, to: 0.2, text: "a" }], 0).at(0).to, 0.2);
});

test("sceneCues: câu 0,93–0,97 s vẫn ≥ 1,0 s sau làm tròn khung hình khi có nghỉ kề; 0 ngắt giữa từ, 0 khối 1 từ, 0 khối kết thúc bằng 'của'", () => {
  const texts = ["Ukraine cho biết, theo phía Ukraine, hệ thống đã ngừng.", "Bộ Quốc phòng Nga nói của Nga.", "Tin thứ tư."], durs = [4.12, 0.97, 0.93];
  let t = 0;
  const segments = texts.map((text, i) => { const seg = { id: `s#${i}`, text, duration: durs[i], gap: i < 2 ? 0.2 : 0 }; t += durs[i] + 0.2; return seg; });
  const scene = { id: "s", tts_sec: t + 1, meta: { segments } }, log = [];
  const cues = sceneCues(scene, chunkSubtitlePhrases, { minCueSec: 1, log });
  assert.deepEqual(log, []);
  for (const c of cues) assert.ok(framesOf(c) >= FPS, `${c.text}: ${framesOf(c)} khung`);
  assert.ok(cues.every((c, i) => i === 0 || c.from >= cues[i - 1].to - 1e-9));
  for (const c of cues) { assert.ok(c.text.split(" ").length >= 2 || texts.some((x) => x === c.text)); assert.doesNotMatch(c.text, /\bcủa$/); }
  assert.equal(cues.map((c) => c.text).join(" "), texts.join(" "));
});

test("planSceneOverlays: cảnh không đủ chỗ → cảnh báo subtitle_short kèm lý do; còn chỗ → không cảnh báo", () => {
  const mkDoc = (sec) => ({ timing: { subtitle_min_sec: 1 }, scenes: [{ id: "s1", type: "image", file: "/x.jpg", narration: "Tin thứ tư.", caption: "Tiêu đề", credit: { author: "A", license: "CC0" }, tts_sec: sec, meta: { audio_start: 0, segments: [{ id: "s1#0", text: "Tin thứ tư.", duration: 0.5 }] } }] });
  assert.deepEqual(planSceneOverlays(mkDoc(3)).warnings, []);
  const w = planSceneOverlays(mkDoc(0.5)).warnings;
  assert.equal(w.length, 1); assert.equal(w[0].code, "subtitle_short"); assert.equal(w[0].scene_id, "s1"); assert.match(w[0].message, /không đủ chỗ/);
});

// ───── (c) credits.json ─────
test("onScreenCredit: label và credit_text của credits.json khớp đúng chữ trên màn hình từng ảnh", () => {
  const ev = { id: "s2", type: "image", archival: false, credit: { label: "ẢNH SỰ KIỆN", author: "A", license: "CC BY 4.0" } };
  const ar = { id: "s1", type: "image", archival: true, credit: { author: "B", license: "CC0", credit_text: "Nguồn: X" } };
  const none = { id: "s3", type: "image", credit: { author: "C", license: "CC0" } };
  assert.deepEqual(onScreenCredit(ev, ev.credit), { label: "ẢNH SỰ KIỆN", credit_text: "Ảnh: A · CC BY 4.0" });
  assert.deepEqual(onScreenCredit(ar, ar.credit), { label: "ẢNH TƯ LIỆU", credit_text: "Nguồn: X" });
  assert.deepEqual(onScreenCredit(none, none.credit), { label: null, credit_text: "Ảnh: C · CC0" });
  assert.deepEqual(onScreenCredit(undefined, {}), {});
});
