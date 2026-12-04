import test from "node:test";
import assert from "node:assert/strict";
import { textWidth } from "../src/media/text-metrics.mjs";
import { FPS, SUBTITLE_MAX_W, chunkSubtitle, planOverlays, sceneCues } from "../src/video/overlay-plan.mjs";

const topics = { t1: { index: 1, region: "Châu Âu", title: "Tiêu đề tin một", shortTitle: "Tin một", outlets: ["BBC News", "France 24"], updatedAt: "2026-12-03T11:30:00+07:00", sourceOutlets: { a: "BBC News" } } };
const seg = (text, duration) => ({ id: "x", text, duration });
const scene = (id, start, dur, section, segs, extra = {}) => ({ id, type: "image", duration_sec: dur, tts_sec: dur, motion: "zoom_in", focus: [0.5, 0.4], overlay: { type: "none" }, credit: { credit_text: "Ảnh: A · CC BY 4.0" }, file: "/x.jpg", meta: { topic_id: "t1", section, source_ids: ["a"], audio_start: start, segments: segs }, ...extra });
const doc = { scenes: [scene("s1", 0, 6, "title", [seg("Câu một.", 6)]), scene("s2", 6, 6.5, "body", [seg("Ngày 2/12, Nga tấn công bằng UAV phản lực, tên lửa và bom lượn vào Kyiv, Kharkiv,", 5.5)])] };

test("chunkSubtitle: chia theo bề rộng px (câu thật s030 dài 44 ký tự nhưng 1612 px), giữ đủ từ theo thứ tự", () => {
  const real = "Ukraine thừa nhận kho đạn phòng không đã cạn";
  assert.ok(textWidth(real, 64, 600) + 56 > SUBTITLE_MAX_W, "câu thật vượt 1556 px dù ≤ 44 ký tự");
  const c0 = chunkSubtitle(real);
  assert.ok(c0.length >= 2 && c0.every((x) => textWidth(x, 64, 600) + 56 <= SUBTITLE_MAX_W) && c0.join(" ") === real);
  const t = "Ngày 2/12, Nga tấn công bằng UAV phản lực, tên lửa và bom lượn vào Kyiv, Kharkiv,";
  const c = chunkSubtitle(t);
  assert.ok(c.length >= 2 && c.every((x) => textWidth(x, 64, 600) + 56 <= SUBTITLE_MAX_W));
  assert.equal(c.join(" "), t);
  assert.deepEqual(chunkSubtitle("   "), []);
});

test("sceneCues: cue liền nhau, kết thúc đúng tổng thời lượng câu, không phủ đoạn pad", () => {
  const cues = sceneCues(doc.scenes[1]);
  assert.equal(cues[0].from, 0);
  assert.ok(Math.abs(cues.at(-1).to - 5.5) < 1e-9);
  cues.slice(1).forEach((c, i) => assert.equal(c.from, cues[i].to));
});

test("planOverlays: khung liền mạch, title 4 s rồi steady, không lớp rỗng, phụ đề trong lớp", () => {
  const p = planOverlays(doc, { topics, date: "03/12/2026", outroSources: ["BBC News"] });
  assert.deepEqual(p.errors, []);
  assert.equal(p.scenes[0].from, 0);
  assert.equal(p.scenes[1].from, 6 * FPS);
  assert.equal(p.totalFrames, p.scenes.reduce((n, s) => n + s.frames, 0));
  const l0 = p.scenes[0].layers;
  assert.equal(l0[0].to, 4 * FPS);
  assert.equal(l0[0].slide, 40);
  for (const s of p.scenes) for (const l of s.layers) { assert.ok(l.to > l.from && l.to <= s.frames); }
  assert.ok(p.scenes[1].layers.length >= 3, "nhiều cue + đoạn pad");
  assert.ok(p.scenes[1].layers.some((l) => l.svg.includes("ẢNH TƯ LIỆU")));
});

test("planOverlays: thiếu giờ cập nhật → E_TIME gắn đúng cảnh", () => {
  const bad = { ...topics, t1: { ...topics.t1, updatedAt: null } };
  const p = planOverlays(doc, { topics: bad, date: "03/12/2026", outroSources: ["BBC News"] });
  assert.ok(p.errors.some((e) => e.code === "E_TIME" && e.scene_id === "s1"));
});

test("planOverlays: cảnh bản đồ luôn đứng yên, cảnh ảnh giữ chuyển động", () => {
  const d = { scenes: [scene("m1", 0, 6, "body", [seg("Câu một.", 6)], { type: "map", motion: "pan_r", map: { file: "/m.png" }, file: undefined }), scene("i1", 6, 6, "body", [seg("Câu hai.", 6)])] };
  const p = planOverlays(d, { topics, date: "03/12/2026", outroSources: ["BBC News"] });
  assert.equal(p.scenes[0].motion, "still");
  assert.equal(p.scenes[1].motion, "zoom_in");
});

test("planOverlays: topics rỗng/thiếu → E_PLAN (không TypeError)", () => {
  for (const ctx of [{ topics: {}, date: "03/12/2026" }, { date: "03/12/2026" }, null]) {
    const p = planOverlays(doc, ctx);
    assert.deepEqual([p.errors[0].code, p.errors[0].scene_id, p.scenes.length], ["E_PLAN", null, 0]);
  }
});

test("planOverlays: thẻ tiêu đề/trích che vùng bản đồ trên cảnh map → E_MAP_COVER; cảnh ảnh cùng nội dung thì không", () => {
  const mk = (type, section, extra = {}) => ({ scenes: [scene("m1", 0, 6, section, [seg("Câu một.", 6)], { type, ...(type === "map" ? { map: { file: "/m.png" }, file: undefined } : {}), ...extra })] });
  const ctx = { topics, date: "03/12/2026", outroSources: ["BBC News"] };
  const quote = { overlay: { type: "quote", quote: "Chúng tôi sẽ không rút lui", speaker: "A", quoteSource: "BBC News", quoteTime: "10:00" } };
  const cover = (d) => planOverlays(d, ctx).errors.filter((e) => e.code === "E_MAP_COVER");
  assert.equal(cover(mk("map", "title")).length, 1);
  assert.equal(cover(mk("map", "body", quote)).length, 1);
  assert.equal(cover(mk("map", "body")).length, 0, "steady + phụ đề nằm ngoài vùng bản đồ");
  assert.equal(cover(mk("image", "title")).length, 0);
  assert.equal(cover(mk("image", "body", quote)).length, 0);
});

test("planOverlays: topics có giá trị null/không phải đối tượng → E_PLAN theo từng id, không TypeError", () => {
  for (const bad of [null, 5, "x", []]) {
    const r = planOverlays({ scenes: [] }, { topics: { ...topics, a: bad }, date: "03/12/2026" });
    assert.deepEqual(r.errors.map((e) => [e.code, e.field]), [["E_PLAN", "topics.a"]]);
  }
});
