import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { SAMPLE_RATE, buildSceneMaster, probeSamples, secToSamples, writeSilence } from "../src/video/audio.mjs";
import { buildCues, cuesToAss, cuesToSrt, fallbackChunks } from "../src/video/subtitles.mjs";
import { prepareBroll, probeVideo } from "../src/media/broll.mjs";

const hasFfmpeg = (() => { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();
const tmp = () => mkdtemp(path.join(tmpdir(), "pd-d6d7-"));

test("audio: pad_sec chèn đúng số mẫu im lặng, mốc cảnh khớp tệp", { skip: !hasFfmpeg }, async () => {
  const d = await tmp();
  try {
    await writeSilence(`${d}/a.wav`, 48000 * 3 + 17); await writeSilence(`${d}/b.wav`, 48000 * 2);
    assert.equal(await probeSamples(`${d}/a.wav`), 144017);
    const m = await buildSceneMaster([{ id: "s1", clips: [`${d}/a.wav`], pad_sec: 2.0004 }, { id: "s2", clips: [`${d}/b.wav`, `${d}/a.wav`] }], `${d}/m.wav`, { workDir: `${d}/w` });
    assert.equal(m.scenes[0].padSamples, secToSamples(2.0004));
    assert.equal(m.scenes[0].samples, 144017 + secToSamples(2.0004));
    assert.equal(m.totalSamples, m.fileSamples);
    assert.equal(m.scenes[1].start, m.scenes[0].end);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("audio: WAV sai định dạng bị từ chối", { skip: !hasFfmpeg }, async () => {
  const d = await tmp();
  try {
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "1", `${d}/x.wav`]);
    await assert.rejects(probeSamples(`${d}/x.wav`), /pcm_s16le mono 48000/);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("phụ đề: cue liền nhau theo câu, không cue trong đoạn pad, SRT/ASS đúng dạng", () => {
  const cues = buildCues([{ id: "s1", start: 10, units: [{ text: "Câu một, có hai phần.", chunks: ["Câu một,", "có hai phần."], sec: 3 }, { text: "Câu hai.", sec: 2 }] }]);
  assert.equal(cues.length, 3);
  assert.equal(cues[0].start, 10); assert.equal(cues[1].end, 13); assert.equal(cues[2].start, 13); assert.equal(cues[2].end, 15);
  assert.match(cuesToSrt(cues), /^1\n00:00:10,000 --> 00:00:1[0-9],\d{3}\nCâu một,/);
  assert.match(cuesToAss(cues), /Dialogue: 0,0:00:13.00,0:00:15.00,Default,,0,0,0,,Câu hai\./);
  assert.ok(fallbackChunks("a b c d e f g h i j k l", 8).every((c) => c.split(" ").length <= 8));
});

test("b-roll: cắt/chuyển mã đúng khung và thời lượng, không tiếng", { skip: !hasFfmpeg }, async () => {
  const d = await tmp();
  try {
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=640x360:r=25:d=4", "-f", "lavfi", "-i", "sine=d=4", "-shortest", `${d}/in.mp4`]);
    const r = await prepareBroll(`${d}/in.mp4`, `${d}/out.mp4`, { allowedDir: d, start: 1, maxSec: 2, aspect: "9:16", preset: "ultrafast" });
    assert.deepEqual([r.width, r.height, r.hasAudio, r.codec], [1080, 1920, false, "h264"]);
    assert.ok(Math.abs(r.durationSec - 2) < 0.1);
    assert.equal((await probeVideo(`${d}/in.mp4`)).hasAudio, true);
    await assert.rejects(prepareBroll(`${d}/in.mp4`, `${d}/o2.mp4`, { allowedDir: d, start: 9 }), /khoảng cắt không hợp lệ/);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("SAMPLE_RATE là 48000", () => assert.equal(SAMPLE_RATE, 48000));

test("splitOverlongSegments: câu đơn > 8 s tách ở dấu phẩy gần giữa, giữ nguyên chữ; câu ≤ 8 s và thẻ miễn không đổi", async () => {
  const { splitOverlongSegments, splitTextAtClause } = await import("../src/news/to-scenes.mjs");
  const t = "Ngày 2/12, công tố Estonia báo thêm một vụ phá hoại bất thành, tại nhà sản xuất UAV Threod Systems ở Tallinn.";
  const [a, b] = splitTextAtClause(t);
  assert.equal(`${a} ${b}`.replace(/,\s/g, " "), t.replace(/,\s/g, " "));
  assert.match(a, /thành,$/);
  assert.equal(splitTextAtClause("Ngắn quá."), null);
  const seg = (id, text, section = "body") => ({ id, text, section, topic_id: "t", source_ids: ["s"], visual: { ref: "v", motion: "still" } });
  const script = { segments: [seg("a", t), seg("b", t), seg("c", t, "outro")] };
  const r = splitOverlongSegments(script, { a: 8.06, b: 7.9, c: 12 });
  assert.deepEqual(r.script.segments.map((x) => x.id), ["aa", "ab", "b", "c"]);
  assert.deepEqual(r.split, [{ id: "a", ids: ["aa", "ab"] }]);
  assert.equal(r.script.segments[0].visual.ref, "v");
});

test("rebalanceBlock: hai câu 4,848 + 3,216 s (tổng 8,064 > 8) tách riêng, mỗi cảnh pad ≤ 2,5 s", async () => {
  const { rebalanceBlock } = await import("../src/news/to-scenes.mjs");
  const mk = (id, duration) => ({ id, duration, topic_id: "t", section: "body", visual: { ref: "v" } });
  const g = rebalanceBlock([mk("a", 4.848), mk("b", 3.216)]);
  assert.deepEqual(g.map((x) => x.segs.map((s) => s.id)), [["a"], ["b"]]);
  for (const x of g) assert.ok(5 - x.segs.reduce((n, s) => n + s.duration, 0) <= 2.5);
});
