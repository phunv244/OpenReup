import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { narrateScript } from "../src/news/narrate.mjs";
import { prepareBroll } from "../src/media/broll.mjs";
import { SAMPLE_RATE, writeSilence } from "../src/video/audio.mjs";
import { assText, cuesToAss } from "../src/video/subtitles.mjs";

const hasFfmpeg = (() => { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();
const tmp = () => mkdtemp(path.join(tmpdir(), "pd-narr-"));

test("ASS: '\\' không thành lệnh (\\N, \\h), {} bị bỏ, xuống dòng không lọt vào Dialogue", () => {
  const t = assText("a\\Nb {\\an8}c\\h");
  assert.ok(!/\\[Nnh]/.test(t) && !/\\a/.test(t) && !t.includes("{"), JSON.stringify(t));
  assert.ok(t.replace(/​/g, "").includes("a\\Nb"), "chữ gốc vẫn còn (chỉ chèn ZWSP)");
  const ass = cuesToAss([{ scene_id: "s", start: 0, end: 1, text: "x\\Ny" }]);
  assert.equal(ass.split("\n").filter((l) => l.startsWith("Dialogue")).length, 1);
  assert.ok(!/\\N/.test(ass.split("\n").find((l) => l.startsWith("Dialogue"))));
});

test("ASS: xuống dòng thật (\\n, \\r) bị bỏ, thay bằng khoảng trắng", () => {
  assert.equal(assText("a\nb\r\nc"), "a b c");
  const ass = cuesToAss([{ scene_id: "s", start: 0, end: 1, text: "dòng một\ndòng hai" }]);
  assert.equal(ass.split("\n").filter((l) => l.startsWith("Dialogue")).length, 1);
});

test("prepareBroll: allowedDir bắt buộc; symlink thoát allowedDir bị chặn (realpath)", async () => {
  await assert.rejects(prepareBroll("/tmp/a.mp4", "/tmp/o.mp4"), { code: "E_ARG", message: /allowedDir/ });
  const d = await tmp(), out = await tmp();
  try {
    await symlink(out, path.join(d, "lnk"));
    await assert.rejects(prepareBroll(path.join(d, "lnk", "in.mp4"), path.join(d, "o.mp4"), { allowedDir: d }), { code: "E_ARG", message: /ngoài allowedDir/ });
    await assert.rejects(prepareBroll(path.join(d, "in.mp4"), path.join(d, "lnk", "o.mp4"), { allowedDir: d }), { code: "E_ARG", message: /ngoài allowedDir/ });
  } finally { await rm(d, { recursive: true, force: true }); await rm(out, { recursive: true, force: true }); }
});

test("prepareBroll: tên tệp bắt đầu '-' và đường dẫn ngoài allowedDir bị từ chối trước khi chạy ffmpeg", async () => {
  await assert.rejects(prepareBroll("/tmp/-x.mp4", "/tmp/o.mp4"), { code: "E_ARG" });
  await assert.rejects(prepareBroll("/tmp/a.mp4", "/tmp/-o.mp4"), { code: "E_ARG" });
  await assert.rejects(prepareBroll("/etc/passwd", "/tmp/pd-ok/o.mp4", { allowedDir: "/tmp/pd-ok" }), { code: "E_ARG" });
  await assert.rejects(prepareBroll("/tmp/pd-ok/../evil.mp4", "/tmp/pd-ok/o.mp4", { allowedDir: "/tmp/pd-ok" }), { code: "E_ARG" });
  await assert.rejects(prepareBroll("", "/tmp/o.mp4"), { code: "E_ARG" });
});

const script = () => ({
  format: "long", date: "2026-12-03", topics: [],
  visuals: [{ id: "g1", kind: "graphic", file: null, match: "context", author: "OpenReup", license: "Đồ họa tự tạo", depicts: "x" }],
  segments: ["a1", "a2"].map((id) => ({ id, topic_id: null, section: "body", text: `Câu ${id}.`, source_ids: [], duration: 3, subtitle_chunks: [`Câu ${id}.`], visual: { ref: "g1", motion: "none" }, overlay: { type: "none" } })),
});

test("narrateScript: synth giả → master khớp tổng mẫu, cue theo câu, SRT/ASS có nội dung, tệp tạm nằm trong outDir", { skip: !hasFfmpeg }, async () => {
  const d = await tmp();
  try {
    const seen = [];
    const synth = async (sentences, { dir }) => {
      seen.push(sentences.map((s) => s.id));
      const out = [];
      await mkdir(dir, { recursive: true });
      for (const [i, s] of sentences.entries()) { const file = path.join(dir, `${s.id}.wav`); await writeSilence(file, Math.round(SAMPLE_RATE * (5.5 + i))); out.push({ id: s.id, file }); }
      return out;
    };
    const r = await narrateScript(script(), { voice: "v", rate: "+0%", outDir: d, synth, validateOpts: { allowedDirs: ["/"] } });
    assert.deepEqual(seen, [["a1", "a2"]], "chỉ gọi TTS một lần khi không có câu > 8 s");
    assert.equal(r.cues.length, 2);
    assert.match(r.srt, /Câu a1\./); assert.match(r.ass, /Dialogue: 0,.*Câu a2\./);
    assert.ok(r.master.totalSec >= 12 - 1e-6 && r.master.totalSec < 13.1, `tổng ${r.master.totalSec}`);
    assert.equal(r.stats.scenes, r.doc.scenes.length);
    assert.ok(r.cues[0].end <= r.cues[1].start + 1e-9, "cue không chồng nhau");
    assert.ok(path.resolve(r.master.file ?? path.join(d, "master_audio.wav")).startsWith(d));
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("narrateScript: synth lỗi → ném lỗi, không trả kết quả dở", { skip: !hasFfmpeg }, async () => {
  const d = await tmp();
  try {
    await assert.rejects(narrateScript(script(), { voice: "v", rate: "+0%", outDir: d, synth: async () => { throw new Error("tts-hỏng"); } }), /tts-hỏng/);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("narrateScript: câu đơn TTS 10 s (tin disputed, số liệu) → tách ở ';' rồi mọi cảnh trong 5–8 s, không đổi chữ", { skip: !hasFfmpeg }, async () => {
  const d = await tmp();
  try {
    const text = "24 chết, 90 bị thương (cập nhật 2/12); SCMP: ≥24; BBC: ≥25 (07:15 giờ VN 3/12).";
    const sc = script();
    sc.segments = [{ ...sc.segments[0], id: "x1", text, disputed: true, subtitle_chunks: [text] }, { ...sc.segments[1], id: "x2", text: "Tất cả chưa kiểm chứng độc lập." }];
    // giả lập đọc chậm 0,6 s/từ: 15 từ ≈ 9 s, nửa câu ≈ 4,5 s
    const synth = async (sentences, { dir }) => {
      await mkdir(dir, { recursive: true });
      const out = [];
      for (const s of sentences) { const file = path.join(dir, `${s.id}.wav`); await writeSilence(file, Math.round(SAMPLE_RATE * s.text.trim().split(/\s+/).length * 0.65)); out.push({ id: s.id, file }); }
      return out;
    };
    const r = await narrateScript(sc, { voice: "v", rate: "+0%", outDir: d, synth, validateOpts: { allowedDirs: ["/"] } });
    assert.deepEqual(r.splitSegments.map((x) => x.id), ["x1"]);
    assert.equal(r.script.segments.filter((s) => s.id.startsWith("x1")).map((s) => s.text).join(" "), text, "không đổi chữ, không đổi dấu");
    assert.ok(r.script.segments.filter((s) => s.id.startsWith("x1")).every((s) => s.disputed), "giữ cờ disputed");
    assert.deepEqual(r.stats.outsidePacing, []);
    assert.deepEqual(r.validation.errors.filter((e) => e.code === "E_PACING"), []);
  } finally { await rm(d, { recursive: true, force: true }); }
});
