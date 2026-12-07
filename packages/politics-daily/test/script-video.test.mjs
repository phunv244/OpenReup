import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, stat, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { genericLayer, mapCovering } from "../src/media/cards.mjs";
import { labelOf, planSceneOverlays } from "../src/video/overlay-generic.mjs";
import { renderScenesVideo, sampleTreeMem } from "../src/video/render.mjs";
import { SAMPLE_RATE } from "../src/video/audio.mjs";
import { ScriptVideoError, errorPayload, normalizeInput } from "../src/script-video/input.mjs";
import { normalizeClip, prepareMedia } from "../src/script-video/media.mjs";
import { scriptToVideo } from "../src/script-video/run.mjs";
import { narrateScenes, splitSentences } from "../src/script-video/narrate.mjs";

const run = promisify(execFile);
const tmp = () => mkdtemp(path.join(os.tmpdir(), "s2v-"));
const rejectsCode = (p, code) => assert.rejects(p, (e) => e instanceof ScriptVideoError && e.code === code, code);
const okDoc = () => ({ scenes: [{ id: "s1", type: "card", narration: "Xin chào.", card: { kind: "title", title: "Tiêu đề" } }] });

test("normalizeInput: mặc định history, giọng Nam Minh, nhịp 3–20, concurrency 1, ngày YYYY-MM-DD, NFC", async () => {
  const { doc, opts } = await normalizeInput({ doc: { scenes: [{ ...okDoc().scenes[0], narration: "Tiếng" }] }, job_id: "j1" });
  assert.equal(doc.kind, "history"); assert.equal(doc.aspect, "16:9"); assert.equal(doc.voice, "vi-VN-NamMinhNeural");
  assert.match(doc.date, /^\d{4}-\d{2}-\d{2}$/); assert.equal(doc.schema, "openreup.scenes/1");
  assert.deepEqual(opts, { voice: "vi-VN-NamMinhNeural", rate: "+0%", pacing: { minSec: 3, maxSec: 20 }, concurrency: 1, jobId: "j1" });
  assert.equal(doc.scenes[0].narration, doc.scenes[0].narration.normalize("NFC"));
});

test("normalizeInput: đầu vào hỏng → đúng mã lỗi", async () => {
  await rejectsCode(normalizeInput(null), "E_ARG");
  await rejectsCode(normalizeInput({}), "E_ARG");
  await rejectsCode(normalizeInput({ doc: okDoc(), doc_path: "/x.json" }), "E_ARG");
  await rejectsCode(normalizeInput({ doc: { scenes: [] } }), "E_DOC");
  await rejectsCode(normalizeInput({ doc: okDoc(), aspect: "9:16" }), "E_ARG");
  await rejectsCode(normalizeInput({ doc: { ...okDoc(), kind: "news" } }), "E_ARG");
  await rejectsCode(normalizeInput({ doc: okDoc(), voice: "x; rm -rf" }), "E_ARG");
  await rejectsCode(normalizeInput({ doc: okDoc(), rate: "fast" }), "E_ARG");
  await rejectsCode(normalizeInput({ doc: okDoc(), pacing: { min_sec: 9, max_sec: 3 } }), "E_ARG");
  await rejectsCode(normalizeInput({ doc: okDoc(), concurrency: 5 }), "E_ARG");
  await rejectsCode(normalizeInput({ doc: okDoc(), job_id: "../x" }), "E_ARG");
  await rejectsCode(normalizeInput({ doc_path: "/etc/passwd.json" }, { allowedDirs: ["/tmp/none"] }), "E_ARG");
});

test("normalizeInput: doc_path trong thư mục cho phép được đọc", async () => {
  const dir = await tmp(), f = path.join(dir, "d.json");
  await writeFile(f, JSON.stringify(okDoc()));
  const { doc } = await normalizeInput({ doc_path: f }, { allowedDirs: [dir] });
  assert.equal(doc.scenes.length, 1);
});

test("splitSentences: tách theo dấu kết câu, giữ số thập phân", () => {
  assert.deepEqual(splitSentences("Năm 1936, Montreux. Giá 3.5 triệu! Có thật không? Hết"), ["Năm 1936, Montreux.", "Giá 3.5 triệu!", "Có thật không?", "Hết"]);
});

const seg = (text, duration) => ({ id: "x", text, duration });
const sc = (id, type, start, dur, extra = {}) => ({ id, type, narration: "Lời.", duration_sec: dur, tts_sec: dur, meta: { audio_start: start, segments: [seg("Câu một của cảnh.", dur / 2), seg("Câu hai dài hơn một chút.", dur / 2)] }, ...extra });
const plan = () => planSceneOverlays({ scenes: [
  sc("a", "image", 0, 6, { archival: true, image: "https://upload.wikimedia.org/x.jpg", file: "/t/a.jpg", credit: { author: "Nguyễn A", license: "CC BY-SA 4.0", source_page: "https://commons.wikimedia.org/wiki/File:A.jpg" }, caption: "1936" }),
  sc("b", "map", 6, 6, { map: { file: "/t/b.png" }, credit: { license: "Natural Earth (public domain)" } }),
  sc("c", "video", 12, 6, { archival: true, file: "/t/c.mp4", credit: { license: "Public domain", credit_text: "Video: NASA (PD)" } }),
  sc("d", "card", 18, 4, { card: { kind: "title", title: "Kết" } }),
] });

test("planSceneOverlays: mọi cảnh ảnh/clip có dòng ghi công ở MỌI lớp; chú thích hiện; không lỗi", () => {
  const p = plan();
  assert.deepEqual(p.errors, []);
  const byId = Object.fromEntries(p.scenes.map((s) => [s.id, s]));
  for (const id of ["a", "c"]) {
    assert.ok(byId[id].layers.length >= 2, `${id} có phụ đề theo câu`);
    for (const l of byId[id].layers) assert.match(l.svg, id === "a" ? /Ảnh: Nguyễn A · CC BY-SA 4\.0/ : /Video: NASA \(PD\)/);
    for (const l of byId[id].layers) assert.match(l.svg, id === "a" ? /ẢNH TƯ LIỆU/ : /VIDEO TƯ LIỆU/);
  }
  for (const l of byId.a.layers) assert.match(l.svg, />1936</);
  assert.equal(p.totalFrames, 22 * 30);
  // lớp phủ phủ kín cảnh, không chồng nhau
  for (const s of p.scenes) { assert.equal(s.layers[0].from, 0); assert.equal(s.layers.at(-1).to, s.frames); }
});

test("planSceneOverlays: nhãn TƯ LIỆU chỉ hiện khi cảnh có archival:true; không đánh dấu thì chỉ còn dòng ghi công", () => {
  const credit = { author: "Nguyễn A", license: "CC BY-SA 4.0", source_page: "https://commons.wikimedia.org/wiki/File:A.jpg" };
  const svgs = (extra) => planSceneOverlays({ scenes: [sc("a", "image", 0, 6, { file: "/t/a.jpg", credit, ...extra })] }).scenes[0].layers.map((l) => l.svg);
  for (const svg of svgs({})) { assert.match(svg, /Ảnh: Nguyễn A/); assert.doesNotMatch(svg, /TƯ LIỆU/); }
  for (const svg of svgs({ archival: false })) assert.doesNotMatch(svg, /TƯ LIỆU/);
  for (const svg of svgs({ archival: true })) assert.match(svg, /ẢNH TƯ LIỆU/);
  assert.equal(labelOf({ type: "map" }), "BẢN ĐỒ MINH HỌA");
  assert.equal(labelOf({ type: "card" }), "ĐỒ HỌA MINH HỌA");
});

test("planSceneOverlays: cảnh map không lớp nào che MAP_SAFE và không có credit/nhãn trùng; cảnh thiếu credit báo E_CREDIT_MISSING", () => {
  const mapScene = plan().scenes.find((s) => s.id === "b");
  for (const l of mapScene.layers) { assert.doesNotMatch(l.svg, /BẢN ĐỒ MINH HỌA|Natural Earth/); }
  const r = genericLayer({ subtitle: "Phụ đề bản đồ.", caption: "Biển Đen", inset: { top: 92 }, creditText: "", label: "BẢN ĐỒ MINH HỌA" });
  assert.deepEqual(mapCovering(r.boxes), []);
  assert.deepEqual(r.errors, []);
  const bad = planSceneOverlays({ scenes: [sc("z", "image", 0, 6, { file: "/t/z.jpg" })] });
  assert.ok(bad.errors.some((e) => e.code === "E_CREDIT_MISSING" && e.scene_id === "z"));
  assert.ok(planSceneOverlays({ scenes: [] }, { width: 1080, height: 1920 }).errors.some((e) => e.code === "E_PLAN"));
});

test("genericLayer: chú thích/credit quá dài → lỗi, không cắt chữ", () => {
  assert.ok(genericLayer({ creditText: "x".repeat(200), label: "ẢNH TƯ LIỆU" }).errors.some((e) => e.code === "E_CREDIT_LONG"));
  assert.ok(genericLayer({ creditText: "Ảnh: A", label: "ẢNH TƯ LIỆU", caption: "Chú thích rất dài ".repeat(8) }).errors.some((e) => e.code === "E_CAPTION_LONG"));
});

test("renderScenesVideo: validateOpts.pacing và planner được dùng; mặc định vẫn là nhịp 5–8 s", async () => {
  const doc = { schema: "openreup.scenes/1", aspect: "16:9", kind: "history", voice: "v", date: "2026-12-04", scenes: [{ id: "s1", type: "card", narration: "Lời.", card: { kind: "title" }, duration_sec: 3, tts_sec: 3, meta: { audio_start: 0 } }] };
  const base = { audio: "/x.wav", outRoot: await tmp(), jobId: "t" };
  await assert.rejects(renderScenesVideo(doc, {}, base), (e) => e.code === "E_DOC" && /E_PACING/.test(e.message));
  const calls = [];
  await assert.rejects(renderScenesVideo(doc, { k: 1 }, { ...base, validateOpts: { pacing: { minSec: 3, maxSec: 20 } }, planner: (d, c) => { calls.push(c); return { scenes: [{ id: "s1", frames: 90, from: 0, layers: [], type: "card" }], errors: [{ scene_id: null, code: "E_X", message: "dừng ở planner" }] }; } }), (e) => e.code === "E_PLAN");
  assert.deepEqual(calls, [{ k: 1 }]);
});

const hasPs = await run("ps", ["-e", "-o", "pid="]).then(() => true, () => false) && await readFile("/proc/self/status", "utf8").then(() => true, () => false);

test("sampleTreeMem (thật): rssMB, swapMB, rssSwapMB, swapDeltaMB hợp lệ", { skip: !hasPs && "máy không có ps hoặc /proc" }, async () => {
  const m = sampleTreeMem(50);
  await new Promise((r) => setTimeout(r, 120));
  const r = await m.stop();
  assert.ok(r.samples > 0 && r.warning === null);
  assert.ok(r.rssMB > 10); assert.ok(r.swapMB >= 0 && r.swapDeltaMB >= 0);
  assert.ok(r.rssSwapMB >= r.rssMB && r.rssSwapMB >= r.swapMB);
  assert.deepEqual(await m.stop(), r, "stop() gọi lại phải trả cùng kết quả");
});

test("sampleTreeMem: đỉnh của TỔNG RSS+swap từng mẫu (không phải tổng hai đỉnh, không phải riêng swap)", async () => {
  // mẫu 1: RSS 1000 MB, swap 0; mẫu 2: RSS 100 MB, swap 500 MB, swap hệ thống tăng 300 MB. Đỉnh RSS 1000, đỉnh swap 500, đỉnh tổng 1000 (tổng hai đỉnh sẽ là 1500).
  const frames = [{ rss: 1000, swap: 0, sys: 100 }, { rss: 100, swap: 500, sys: 400 }];
  let i = 0;
  const cur = () => frames[Math.min(Math.floor(i / 1), frames.length - 1)];
  const ps = async () => { const f = cur(); i++; return `1 0 1\n10 1 ${Math.round((f.rss / 2) * 1024)}\n11 10 ${Math.round((f.rss / 2) * 1024)}\n`; };
  const read = async (file) => {
    const f = frames[Math.min(i - 1, frames.length - 1)];
    if (file === "/proc/meminfo") return `SwapTotal: ${4096 * 1024} kB\nSwapFree: ${(4096 - f.sys) * 1024} kB\n`;
    if (file === "/proc/10/status") return `VmSwap: ${(f.swap / 2) * 1024} kB\n`;
    if (file === "/proc/11/status") return `VmSwap: ${(f.swap / 2) * 1024} kB\n`;
    throw new Error("tiến trình đã thoát"); // /proc/1 không thuộc cây
  };
  const m = sampleTreeMem(1, { ps, read, pid: 10 });
  while (i < 2) await new Promise((r) => setTimeout(r, 5));
  const r = await m.stop();
  assert.deepEqual([r.rssMB, r.swapMB, r.rssSwapMB, r.swapDeltaMB], [1000, 500, 1000, 300]);
  assert.notEqual(r.rssSwapMB, r.swapMB, "peak_tree_rss_swap_mb không được là đỉnh swap riêng");
  assert.notEqual(r.rssSwapMB, r.rssMB + r.swapMB, "không được cộng hai đỉnh");
});

test("sampleTreeMem: thiếu ps → samples 0 và có warning (không âm thầm trả 0)", async () => {
  const m = sampleTreeMem(1, { ps: async () => { throw Object.assign(new Error("spawn ps ENOENT"), { code: "ENOENT" }); } });
  await new Promise((r) => setTimeout(r, 10));
  const r = await m.stop();
  assert.equal(r.samples, 0);
  assert.match(r.warning, /không đo được RAM.*ENOENT/);
});

test("scriptToVideo: mem lấy rssSwapMB làm peak_tree_rss_swap_mb + swap_used_delta_mb; đo hỏng → cảnh báo mem_unmeasured", async () => {
  const mk = (stats) => async () => stats;
  for (const [stats, warn] of [[{ rssMB: 100, swapMB: 900, rssSwapMB: 1000, swapDeltaMB: 50, samples: 3, warning: null }, false], [{ rssMB: 0, swapMB: 0, rssSwapMB: 0, swapDeltaMB: 0, samples: 0, warning: "không đo được RAM (x)" }, true]]) {
    const out = await tmp(), outDir = path.join(out, "history", "2026-12-04-mem");
    await mkdir(outDir, { recursive: true });
    const narrate = async (doc) => ({ doc, masterFile: "/x.wav" });
    const render = async (doc, c, o) => { assert.ok(o.memSampler, "phải truyền sampler duy nhất cho render"); return { mp4: path.join(outDir, "video.mp4"), outDir, seconds: 3, probe: { streams: [{ codec_name: "h264", width: 1920, height: 1080 }] }, timings: {}, warnings: [] }; };
    const r = await scriptToVideo({ doc: { ...okDoc(), date: "2026-12-04" }, job_id: "mem" }, { outRoot: path.join(out, "o"), deps: { config: {}, narrate, render, sampleMem: () => ({ stop: mk(stats) }) } });
    assert.deepEqual(r.mem, { peak_tree_rss_mb: stats.rssMB, peak_tree_rss_swap_mb: stats.rssSwapMB, swap_used_delta_mb: stats.swapDeltaMB });
    assert.equal(r.warnings.some((w) => w.code === "mem_unmeasured"), warn);
  }
});

test("scriptToVideo: thư mục ra đã tồn tại → E_ARG ngay ở kiểm sớm, trước media/TTS, không tạo thư mục việc", async () => {
  const out = await tmp(), boom = async () => { throw new Error("không được gọi"); };
  await mkdir(path.join(out, "history", "2026-12-04-dup"), { recursive: true });
  await assert.rejects(scriptToVideo({ doc: { ...okDoc(), date: "2026-12-04" }, job_id: "dup" }, { outRoot: out, deps: { config: {}, resolve: boom, narrate: boom, convert: boom } }), (e) => e.code === "E_ARG" && /đã tồn tại/.test(e.message));
  assert.deepEqual((await readdir(out)).sort(), ["history"], "không có _s2v");
  // đối chứng: job_id khác đi tiếp qua kiểm sớm tới bước TTS
  let tts = 0;
  await assert.rejects(scriptToVideo({ doc: { ...okDoc(), date: "2026-12-04" }, job_id: "dup2" }, { outRoot: out, deps: { config: {}, narrate: async () => { tts++; throw new Error("dừng ở TTS"); } } }), /dừng ở TTS/);
  assert.equal(tts, 1);
});

const hasFfmpeg = await run("ffmpeg", ["-hide_banner", "-encoders"]).then((r) => /libvpx-vp9/.test(r.stdout) && /libx264/.test(r.stdout), () => false);

test("normalizeClip: .webm → mp4 H.264, dùng lại bản mới (mtime), lỗi chuyển → E_FILE kèm visual_ref", { skip: !hasFfmpeg && "thiếu ffmpeg libvpx-vp9/libx264" }, async () => {
  const dir = await tmp(), src = path.join(dir, "clip.webm");
  await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=640x360:d=2:r=30", "-c:v", "libvpx-vp9", "-b:v", "200k", src]);
  const out = await normalizeClip(src, { mediaDir: dir, ref: "s014" });
  assert.equal(out, path.join(dir, "s014.mp4"));
  const probe = JSON.parse((await run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "json", out])).stdout).streams[0];
  assert.deepEqual([probe.codec_name, probe.width, probe.height], ["h264", 1920, 1080]);
  const m1 = (await stat(out)).mtimeMs;
  await normalizeClip(src, { mediaDir: dir, ref: "s014", convert: async () => { throw new Error("không được gọi"); } });
  assert.equal((await stat(out)).mtimeMs, m1);
  await utimes(src, new Date(), new Date(Date.now() + 5000));
  await rejectsCode(normalizeClip(src, { mediaDir: dir, ref: "s014", convert: async () => { throw new Error("hỏng"); } }), "E_FILE");
  await assert.rejects(normalizeClip(src, { mediaDir: dir, ref: "s014", convert: async () => { throw new Error("hỏng"); } }), (e) => e.details[0].visual_ref === "s014");
  assert.equal(await normalizeClip(path.join(dir, "a.mp4"), { mediaDir: dir, ref: "x" }), path.join(dir, "a.mp4"));
});

test("prepareMedia: URL → tệp qua resolver, map → PNG + credit Natural Earth, clip .webm cục bộ → mp4", async () => {
  const work = await tmp(), local = await tmp();
  const webm = path.join(local, "v.webm"); await writeFile(webm, "x");
  const doc = { scenes: [
    { id: "a", type: "image", image: "https://upload.wikimedia.org/wikipedia/commons/a/ab/A.jpg", credit: { author: "Tác giả", license: "CC BY 4.0", source_page: "https://commons.wikimedia.org/wiki/File:A.jpg" } },
    { id: "m", type: "map", map: { spec: { title: "Biển Đen", bbox: [26, 40, 42, 47.5], points: [{ id: "ist", label: "Istanbul", lon: 28.97, lat: 41.01 }] } } },
    { id: "v", type: "video", image: webm, credit: { license: "tự tạo" } },
    { id: "c", type: "card", card: { kind: "title" } },
  ] };
  let seen;
  const deps = {
    geo: { features: [] },
    resolve: async (assets, o) => { seen = assets; await writeFile(path.join(o.mediaDir, `${assets[0].id}.jpg`), "j"); return { files: new Map([[assets[0].id, path.join(o.mediaDir, `${assets[0].id}.jpg`)]]), credits: [{ id: assets[0].id, credit_text: "Ảnh: Tác giả · CC BY 4.0" }], report: { warnings: [] } }; },
    rasterize: async (svg, png) => { assert.match(await readFile(svg, "utf8"), /<svg/); await writeFile(png, "p"); },
    convert: async (src, out) => { await writeFile(out, "m"); },
  };
  const r = await prepareMedia(doc, { workDir: work, allowedDirs: [local], deps });
  assert.equal(seen.length, 1); assert.equal(seen[0].kind, "image"); assert.match(seen[0].id, /^[a-z0-9-]+$/);
  const by = Object.fromEntries(r.doc.scenes.map((s) => [s.id, s]));
  assert.match(by.a.file, /\.jpg$/); assert.match(by.m.map.file, /m-map\.png$/); assert.match(by.v.file, /\.mp4$/);
  assert.equal(by.m.credit.license, "Natural Earth (public domain)"); assert.match(by.m.credit.credit_text, /Natural Earth/);
  assert.ok(r.credits.some((c) => c.scene_id === "a") && r.credits.some((c) => c.scene_id === "m"));
  assert.ok(r.allowedDirs.some((d) => d.endsWith(path.join("media"))));
});

test("narrateScenes: thời lượng thật gắn vào cảnh, cảnh ngắn được đệm tới minSec, mốc audio_start liên tục", { skip: !hasFfmpeg && "thiếu ffmpeg" }, async () => {
  const out = await tmp();
  const synth = async (list, { dir }) => Promise.all(list.map(async (s, i) => {
    const file = path.join(dir, `${i}-${s.id.replace("#", "_")}.wav`), sec = 1 + (i % 2) * 0.5;
    await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `anullsrc=r=${SAMPLE_RATE}:cl=mono`, "-t", String(sec), file]).catch(async () => { await run("mkdir", ["-p", dir]); await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `anullsrc=r=${SAMPLE_RATE}:cl=mono`, "-t", String(sec), file]); });
    return { id: s.id, file, dur: sec };
  }));
  const doc = { schema: "openreup.scenes/1", aspect: "16:9", kind: "history", voice: "v", date: "2026-12-04", scenes: [
    { id: "s1", type: "card", narration: "Câu một. Câu hai.", card: { kind: "title" } },
    { id: "s2", type: "card", narration: "Chỉ một câu.", card: { kind: "title" }, duration_sec: 6 },
  ] };
  const r = await narrateScenes(doc, { voice: "v", rate: "+0%", concurrency: 1, outDir: out, minSec: 3, synth });
  const [a, b] = r.doc.scenes;
  assert.ok(Math.abs(a.tts_sec - 3) < 0.01); assert.ok(Math.abs(b.tts_sec - 6) < 0.01);
  assert.equal(a.meta.audio_start, 0); assert.ok(Math.abs(b.meta.audio_start - a.meta.audio_end) < 1e-9);
  assert.equal(a.meta.segments.length, 2); assert.ok(b.meta.pad_sec > 0);
  assert.ok(Math.abs(r.master.totalSec - (a.tts_sec + b.tts_sec)) < 0.01);
  assert.ok((await readdir(out)).includes("master_audio.wav"));
});

test("ranh giới: script-video không import news/ (narrate viết riêng)", async () => {
  for (const f of ["input", "media", "narrate", "run", "cli"]) {
    const src = await readFile(new URL(`../src/script-video/${f}.mjs`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /from\s+["'][^"']*\/news\//, `${f}.mjs import news/`);
  }
});

test("chunkSubtitlePhrases: không ngắt giữa tên riêng/từ ghép, mỗi mảnh vừa một dòng", async () => {
  const { chunkSubtitlePhrases } = await import("../src/video/subtitle-phrase.mjs");
  const { SUBTITLE_MAX_W, subtitleWidth, chunkSubtitle } = await import("../src/video/overlay-plan.mjs");
  const cases = [
    ["Biển Đen đang nóng trở lại: tàu thương mại bị tấn công, và Thổ Nhĩ Kỳ, nước giữ eo biển, cảnh báo cả Nga lẫn Ukraine.", ["thương mại", "Thổ Nhĩ Kỳ", "Biển Đen", "tấn công"]],
    ["Ngày 20/7/1936, tại Montreux, các nước ký công ước trao cho Thổ Nhĩ Kỳ quyền kiểm soát eo biển.", ["công ước", "Thổ Nhĩ Kỳ", "kiểm soát"]],
    ["Cuối tháng 2/2022, khi chiến tranh Ukraine nổ ra, Ankara viện dẫn công ước này để hạn chế tàu chiến qua eo.", ["viện dẫn", "nổ ra", "công ước"]],
    ["Năm 1915, quân đội New Zealand cùng đồng minh đổ bộ lên bán đảo Gallipoli và gặp sức kháng cự dữ dội của phòng tuyến Ottoman suốt nhiều tháng liền, khiến chiến dịch kéo dài hơn dự tính của Bộ Tư lệnh Anh.", ["New Zealand", "quân đội", "đồng minh", "Bộ Tư lệnh Anh"]],
  ];
  for (const [text, keep] of cases) {
    const parts = chunkSubtitlePhrases(text);
    assert.equal(parts.join(" "), text, "ghép lại phải đúng nguyên văn");
    for (const p of parts) assert.ok(subtitleWidth(p) <= SUBTITLE_MAX_W, `mảnh quá rộng: ${p}`);
    for (const k of keep) {
      // cụm phải nằm trọn trong một mảnh
      assert.ok(parts.some((p) => p.includes(k)), `cụm "${k}" bị tách: ${JSON.stringify(parts)}`);
    }
  }
  assert.ok(chunkSubtitlePhrases(cases[2][0]).length >= 3, "câu dài phải chia nhiều khung");
  // bản tin D9 không đổi: chunkSubtitle vẫn là hàm cũ
  assert.deepEqual(chunkSubtitle("một hai ba"), ["một hai ba"]);
});

test("chunkSubtitlePhrases: 4 câu phụ đề không ngắt sai cụm nghĩa (lượng từ, động từ + bổ ngữ, chủ ngữ + vị ngữ)", async () => {
  const { chunkSubtitlePhrases } = await import("../src/video/subtitle-phrase.mjs");
  const { SUBTITLE_MAX_W, subtitleWidth } = await import("../src/video/overlay-plan.mjs");
  const cases = [
    ["Chiến dịch Dardanelles thất bại sau gần một năm, hàng chục nghìn người thiệt mạng.", ["gần một năm", "hàng chục nghìn"]],
    ["Một đường nước nhỏ, một thỏa thuận gần trăm năm tuổi, được cho là góp phần giữ cho cuộc chiến đỡ lan rộng.", ["gần trăm năm tuổi", "giữ cho cuộc chiến"]],
    ["Cuối tháng 2/2022, khi chiến tranh Ukraine nổ ra, Ankara viện dẫn công ước này để hạn chế tàu chiến qua eo.", ["Ukraine nổ ra"]],
    ["Một eo biển chỗ hẹp nhất chỉ khoảng 700 mét, nhưng có thể quyết định tàu chiến nào được vào Biển Đen.", ["chỉ khoảng 700 mét"]],
  ];
  for (const [text, keep] of cases) {
    const parts = chunkSubtitlePhrases(text);
    assert.equal(parts.join(" "), text);
    for (const p of parts) assert.ok(subtitleWidth(p) <= SUBTITLE_MAX_W, `mảnh quá rộng: ${p}`);
    for (const k of keep) assert.ok(parts.some((p) => p.includes(k)), `cụm "${k}" bị tách: ${JSON.stringify(parts)}`);
    for (const p of parts.slice(0, -1)) assert.ok(!/(^| )(gần|khoảng|hơn|chỉ|hàng|mỗi|các|những|một|vài|nhiều|giữ|trao)$/i.test(p), `mảnh kết thúc sai: ${p}`);
  }
});

test("scriptToVideo: caption quá dài → E_PLAN kèm details, trước khi gọi resolve hay TTS", async () => {
  const doc = { schema: "openreup.scenes/1", aspect: "16:9", kind: "history", scenes: [{ id: "s1", type: "image", narration: "Xin chào các bạn.", image: "https://upload.wikimedia.org/wikipedia/commons/a/a1/X.jpg", credit: { author: "A", license: "Public domain", source_page: "https://commons.wikimedia.org/wiki/File:X.jpg" }, caption: "W".repeat(40) }] };
  let called = 0;
  const out = await tmp();
  await assert.rejects(
    scriptToVideo({ doc }, { outRoot: out, deps: { config: {}, resolve: async () => { called++; throw new Error("không được gọi"); }, narrate: async () => { called++; throw new Error("không được gọi"); } } }),
    (e) => e instanceof ScriptVideoError && e.code === "E_PLAN" && e.details.some((d) => d.code === "E_CAPTION_LONG"),
  );
  assert.equal(called, 0);
  await assert.rejects(stat(path.join(out, "_s2v", "s2v-x")), /ENOENT/);
  assert.deepEqual(await readdir(out), [], "chưa tạo thư mục việc");
});


/* ---- Sửa 4 lỗi M1 (Review): mỗi lỗi có ca sai (phải bị bắt) và ca đúng (không bị chặn nhầm) ---- */

test("chunkSubtitlePhrases: số đi liền đơn vị/danh từ đếm (700 mét, trăm năm tuổi, 5 %), không ngắt ở 'số | đơn vị'", async () => {
  const { chunkSubtitlePhrases } = await import("../src/video/subtitle-phrase.mjs");
  const { subtitleWidth } = await import("../src/video/overlay-plan.mjs");
  // maxW chọn để buộc phải ngắt nhiều chỗ mà vẫn có lời giải hợp lệ: mã cũ ra "khoảng 700 | mét", "gần trăm năm | tuổi", "tới 5 | %"
  const cases = [
    ["Eo biển rộng khoảng 700 mét nước chảy xiết và cực kỳ nguy hiểm cho tàu", 860, ["khoảng 700 mét"]],
    ["Eo biển rộng khoảng 700 mét nước chảy xiết và cực kỳ nguy hiểm cho tàu", 880, ["khoảng 700 mét"]],
    ["Một thỏa thuận gần trăm năm tuổi được cho là góp phần giữ yên mặt trận", 700, ["gần trăm năm tuổi"]],
    ["Lũ lụt làm hơn 20 nghìn người mất nhà và thiệt hại tới 5 % sản lượng", 700, ["hơn 20 nghìn người", "tới 5 % sản lượng"]],
    ["Lũ lụt làm hơn 20 nghìn người mất nhà và thiệt hại tới 5 % sản lượng", 600, ["hơn 20 nghìn", "tới 5 %"]],
  ];
  for (const [text, maxW, keep] of cases) {
    const parts = chunkSubtitlePhrases(text, maxW);
    assert.equal(parts.join(" "), text);
    for (const k of keep) assert.ok(parts.some((p) => p.includes(k)), `"${k}" bị tách (maxW ${maxW}): ${JSON.stringify(parts)}`);
    for (const p of parts.slice(0, -1)) assert.ok(!/(^| )(gần|khoảng|hơn|tới|chỉ|hàng)$/i.test(p), `mảnh kết thúc bằng từ chỉ lượng: ${p}`);
    assert.ok(parts.every((p) => subtitleWidth(p) <= maxW || !p.includes(" ")), "mảnh có khoảng trắng vượt maxW");
  }
  // đối chứng: số ở cuối mệnh đề (có dấu phẩy) vẫn được ngắt ngay sau số; không chặn quá tay
  const tail = chunkSubtitlePhrases("Quân đội đông tới 700, nhưng trận đánh vẫn kéo dài thêm nhiều ngày liền", 500);
  assert.ok(tail.some((p) => p.endsWith("700,")), JSON.stringify(tail));
});

test("chunkSubtitlePhrases: 'nổ ra' không là khối cứng với tên riêng sau nó; vẫn chia được, mỗi mảnh ≤ maxW, không tách 'nổ | ra' hay 'chiến tranh | Ukraine'", async () => {
  const { chunkSubtitlePhrases } = await import("../src/video/subtitle-phrase.mjs");
  const { subtitleWidth } = await import("../src/video/overlay-plan.mjs");
  const text = "Khi chiến tranh Ukraine nổ ra Thổ Nhĩ Kỳ viện dẫn công ước Montreux";
  // maxW hẹp ép khối "Ukraine nổ ra Thổ Nhĩ Kỳ" phải tách: mã cũ ra "Ukraine nổ | ra Thổ Nhĩ"
  for (const maxW of [440, 460]) {
    const parts = chunkSubtitlePhrases(text, maxW);
    assert.equal(parts.join(" "), text);
    assert.ok(parts.length > 1);
    for (const p of parts) assert.ok(subtitleWidth(p) <= maxW, `mảnh quá rộng (${maxW}): ${p}`);
    assert.ok(parts.some((p) => p.includes("nổ ra")), `"nổ ra" bị tách (maxW ${maxW}): ${JSON.stringify(parts)}`);
    assert.ok(!parts.some((p) => /^ra( |$)/.test(p) || / nổ$/.test(p)), `mảnh bắt đầu bằng "ra" hoặc kết thúc bằng "nổ": ${JSON.stringify(parts)}`);
  }
  // đối chứng: danh từ ghép + tên riêng vẫn không bị tách khi có chỗ ngắt khác ("chiến tranh Ukraine", "công ước Montreux")
  for (const maxW of [900, 1000]) {
    const parts = chunkSubtitlePhrases(text, maxW);
    assert.ok(!parts.slice(0, -1).some((p) => /(chiến tranh|công ước)$/.test(p)), `danh từ ghép bị tách khỏi tên riêng (${maxW}): ${JSON.stringify(parts)}`);
  }
  // câu dài không dấu phẩy ở độ rộng thật: chia được, mỗi mảnh ≤ 1556 px, "nổ ra" và "Thổ Nhĩ Kỳ" nguyên vẹn
  const long = "Hồi cuối tháng hai khi chiến tranh Ukraine nổ ra Thổ Nhĩ Kỳ viện dẫn công ước Montreux để hạn chế tàu chiến của mọi bên";
  const { SUBTITLE_MAX_W } = await import("../src/video/overlay-plan.mjs");
  const parts = chunkSubtitlePhrases(long);
  assert.ok(parts.length >= 2 && parts.every((p) => subtitleWidth(p) <= SUBTITLE_MAX_W));
  assert.ok(parts.some((p) => p.includes("nổ ra")) && parts.some((p) => p.includes("Thổ Nhĩ Kỳ")));
});

test("validateMapSpec / renderMapSvg: lon không phải số, ngoài miền, bbox đảo ngược → E_MAP; spec hợp lệ không bị chặn", async () => {
  const { validateMapSpec, renderMapSvg } = await import("../src/media/map.mjs");
  const fixture = JSON.parse(await readFile(new URL("./fixtures/bosphorus.scenes.json", import.meta.url), "utf8"));
  const specs = fixture.scenes.filter((s) => s.type === "map").map((s) => s.map.spec);
  assert.ok(specs.length >= 2);
  for (const spec of specs) assert.deepEqual(validateMapSpec(spec), [], "spec thật của fixture không được báo lỗi");
  const base = specs[0], pt = base.points[0];
  const withPoint = (patch) => ({ ...base, points: [{ ...pt, ...patch }, ...base.points.slice(1)] });
  for (const [name, spec, at] of [
    ['lon:"abc"', withPoint({ lon: "abc" }), "points[0].lon"],
    ["lat NaN", withPoint({ lat: NaN }), "points[0].lat"],
    ["lat > 90", withPoint({ lat: 91 }), "points[0].lat"],
    ["lon thiếu", withPoint({ lon: undefined }), "points[0].lon"],
    ["bbox đảo W>E", { ...base, bbox: [42, 40, 26, 47.5] }, "bbox"],
    ["bbox đảo S>N", { ...base, bbox: [26, 47.5, 42, 40] }, "bbox"],
    ["bbox thiếu số", { ...base, bbox: [26, 40, 42] }, "bbox"],
    ["bbox chứa chuỗi", { ...base, bbox: [26, "40", 42, 47.5] }, "bbox"],
    ["tuyến có điểm hỏng", { ...base, routes: [{ points: [{ lon: 29, lat: 41 }, { lon: "x", lat: 42 }] }] }, "routes[0].points[1].lon"],
  ]) {
    const errs = validateMapSpec(spec);
    assert.ok(errs.some((e) => e.code === "E_MAP" && e.at === at), `${name}: ${JSON.stringify(errs)}`);
  }
  // renderMapSvg cũng chặn (không dựng SVG có NaN)
  assert.throws(() => renderMapSvg(withPoint({ lon: "abc" }), { geo: { features: [] } }), (e) => e.code === "E_MAP" && /lon/.test(e.message));
});

test("scriptToVideo: toạ độ bản đồ sai → E_MAP kèm details, trước khi gọi resolve hay TTS; toạ độ đúng thì qua kiểm sớm", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/bosphorus.scenes.json", import.meta.url), "utf8"));
  const mapIdx = fixture.scenes.findIndex((s) => s.type === "map");
  const mutate = (fn) => { const d = structuredClone(fixture); fn(d.scenes[mapIdx].map.spec); return d; };
  const bads = [
    ["lon chuỗi", mutate((sp) => { sp.points[0].lon = "abc"; })],
    ["bbox đảo", mutate((sp) => { sp.bbox = [sp.bbox[2], sp.bbox[1], sp.bbox[0], sp.bbox[3]]; })],
  ];
  for (const [name, doc] of bads) {
    let called = 0;
    const out = await tmp();
    const boom = async () => { called++; throw new Error("không được gọi"); };
    await assert.rejects(scriptToVideo({ doc, job_id: "map-bad" }, { outRoot: out, deps: { config: {}, resolve: boom, narrate: boom } }),
      (e) => e instanceof ScriptVideoError && e.code === "E_MAP" && e.details.some((d) => d.code === "E_MAP" && d.scene_id === fixture.scenes[mapIdx].id), name);
    assert.equal(called, 0, `${name}: đã gọi resolve/TTS`);
    assert.deepEqual(await readdir(out), [], `${name}: đã tạo thư mục việc`);
  }
  // đối chứng: doc gốc qua kiểm sớm (dừng ở bước tải vì resolve giả ném lỗi, không phải E_MAP/E_PLAN/E_DOC)
  let resolved = 0;
  const out = await tmp();
  await assert.rejects(scriptToVideo({ doc: fixture, job_id: "map-ok" }, { outRoot: out, deps: { config: {}, resolve: async () => { resolved++; throw new Error("dừng ở resolve"); } } }),
    (e) => !["E_MAP", "E_PLAN", "E_DOC"].includes(e.code));
  assert.ok(resolved >= 1, "doc hợp lệ phải đi tới bước tải media");
});

test("normalizeClip: clip .webm ngoài mediaDir nhưng trong allowedDirs → chuyển bằng convert THẬT; ngoài cả hai → E_FILE", { skip: !hasFfmpeg && "thiếu ffmpeg libvpx-vp9/libx264" }, async () => {
  const media = await tmp(), downloads = await tmp(), outside = await tmp();
  const mk = async (dir) => { const f = path.join(dir, "c.webm"); await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=320x180:d=1:r=30", "-c:v", "libvpx-vp9", "-b:v", "100k", f]); return f; };
  const local = await mk(downloads), stray = await mk(outside);
  const out = await normalizeClip(local, { mediaDir: media, ref: "s1", allowedDirs: [downloads] });
  assert.equal(out, path.join(media, "s1.mp4"));
  assert.equal(JSON.parse((await run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name", "-of", "json", out])).stdout).streams[0].codec_name, "h264");
  // hai chiều: không khai allowedDirs (hành vi cũ) thì clip ở downloads bị chặn; clip ngoài vùng cho phép vẫn bị chặn
  await assert.rejects(normalizeClip(local, { mediaDir: await tmp(), ref: "s1" }), (e) => e.code === "E_FILE" && /ngoài allowedDir/.test(e.message));
  await assert.rejects(normalizeClip(stray, { mediaDir: await tmp(), ref: "s2", allowedDirs: [downloads] }), (e) => e.code === "E_FILE" && /ngoài allowedDir/.test(e.message));
  // symlink trong downloads trỏ ra ngoài cũng bị chặn
  const link = path.join(downloads, "link.webm"); await symlink(stray, link);
  await assert.rejects(normalizeClip(link, { mediaDir: await tmp(), ref: "s3", allowedDirs: [downloads] }), (e) => e.code === "E_FILE" && /ngoài allowedDir/.test(e.message));
});

test("prepareMedia: clip .webm cục bộ trong allowedDirs → mp4 qua convert thật", { skip: !hasFfmpeg && "thiếu ffmpeg libvpx-vp9/libx264" }, async () => {
  const work = await tmp(), downloads = await tmp(), webm = path.join(downloads, "v.webm");
  await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=320x180:d=1:r=30", "-c:v", "libvpx-vp9", "-b:v", "100k", webm]);
  const r = await prepareMedia({ scenes: [{ id: "v", type: "video", image: webm, credit: { license: "tự tạo" } }] }, { workDir: work, allowedDirs: [downloads] });
  assert.equal(r.doc.scenes[0].file, path.join(work, "media", "v-v.mp4"));
  await stat(r.doc.scenes[0].file);
});

test("normalizeInput: doc_path đi qua realpath — symlink ra ngoài bị chặn, tệp thật trong vùng đọc được, lỗi JSON không lộ nội dung", async () => {
  const dir = await tmp(), outside = await tmp();
  const secret = path.join(outside, "secret.json"); await writeFile(secret, '{"scenes": [BÍ-MẬT-XYZ');
  const link = path.join(dir, "link.json"); await symlink(secret, link);
  await rejectsCode(normalizeInput({ doc_path: link }, { allowedDirs: [dir] }), "E_ARG");
  await assert.rejects(normalizeInput({ doc_path: link }, { allowedDirs: [dir] }), (e) => !/BÍ-MẬT/.test(e.message) && /thư mục cho phép/.test(e.message));
  // symlink thư mục cũng bị chặn
  const dlink = path.join(dir, "d"); await symlink(outside, dlink);
  await writeFile(path.join(outside, "ok.json"), JSON.stringify(okDoc()));
  await rejectsCode(normalizeInput({ doc_path: path.join(dlink, "ok.json") }, { allowedDirs: [dir] }), "E_ARG");
  // đối chứng: tệp thật trong vùng + symlink trỏ tới tệp trong cùng vùng
  const real = path.join(dir, "real.json"); await writeFile(real, JSON.stringify(okDoc()));
  assert.equal((await normalizeInput({ doc_path: real }, { allowedDirs: [dir] })).doc.scenes.length, 1);
  const inner = path.join(dir, "inner.json"); await symlink(real, inner);
  assert.equal((await normalizeInput({ doc_path: inner }, { allowedDirs: [dir] })).doc.scenes.length, 1);
  // thư mục cho phép bản thân là symlink: tệp trong đó vẫn đọc được (cả hai vế đều qua realpath)
  const alias = path.join(await tmp(), "alias"); await symlink(dir, alias);
  assert.equal((await normalizeInput({ doc_path: path.join(alias, "real.json") }, { allowedDirs: [alias] })).doc.scenes.length, 1);
  // JSON hỏng trong vùng cho phép: thông báo không chứa nội dung tệp
  const bad = path.join(dir, "bad.json"); await writeFile(bad, '{"scenes": [BÍ-MẬT-XYZ');
  await assert.rejects(normalizeInput({ doc_path: bad }, { allowedDirs: [dir] }), (e) => e.code === "E_ARG" && !/BÍ-MẬT|XYZ/.test(e.message));
});

test("normalizeInput: rate ngoài −50%…+100% bị chặn ngay; trong khoảng qua", async () => {
  for (const rate of ["+500%", "-999%", "+101%", "-51%"]) await rejectsCode(normalizeInput({ doc: okDoc(), rate }), "E_ARG");
  for (const rate of ["+100%", "-50%", "+0%", "+10%"]) assert.equal((await normalizeInput({ doc: okDoc(), rate })).opts.rate, rate);
});

test("errorPayload: mã hệ thống → E_RUN kèm mã gốc; mã có tài liệu giữ nguyên (kể cả E_GEO_*)", () => {
  const sys = errorPayload(Object.assign(new Error("open x"), { code: "ENOENT", name: "Error" }));
  assert.equal(sys.code, "E_RUN"); assert.equal(sys.details[0].original_code, "ENOENT");
  assert.equal(errorPayload(new Error("không mã")).code, "E_RUN");
  for (const code of ["E_GEO_VNM", "E_GEO_PATH", "E_GEO_SHA", "E_MAP", "E_FILE"]) assert.equal(errorPayload(Object.assign(new Error("x"), { code })).code, code);
  assert.deepEqual(errorPayload(new ScriptVideoError("E_DOC", "m", [{ a: 1 }])).details, [{ a: 1 }]);
});

test("scriptToVideo: meta.target_sec vượt trần nhịp → E_PACING trước media/TTS (không dựng đoạn im lặng khổng lồ)", async () => {
  const out = await tmp(); const boom = async () => { throw new Error("không được chạy"); };
  const doc = { ...okDoc(), date: "2026-12-04", timing: { duration_mode: "script" } }; doc.scenes[0].meta = { target_sec: 1e6 };
  await assert.rejects(scriptToVideo({ doc, job_id: "big", pacing: { min_sec: 3, max_sec: 45 } }, { outRoot: out, deps: { config: {}, resolve: boom, narrate: boom, convert: boom } }), (e) => e.code === "E_PACING" && e.details[0].scene_id === "s1");
});

test("prepareMedia: dựng lại cùng dự án không cần mạng (ảnh URL lấy từ cache dự án)", async () => {
  const dir = await tmp(), workDir = path.join(dir, "work"), cacheDir = path.join(dir, "cache");
  const doc = { scenes: [{ id: "a", type: "image", narration: "x", image: "https://upload.wikimedia.org/wikipedia/commons/0/08/a.jpg", credit: { author: "Tác giả", license: "CC BY 4.0", license_url: "https://creativecommons.org/licenses/by/4.0", source_page: "https://commons.wikimedia.org/wiki/File:a.jpg" } }] };
  let calls = 0;
  const resizeImpl = async (buf, out) => { await writeFile(out, buf); return { width: 2496, height: 1404 }; };
  const ok = { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => Buffer.from("jpg") };
  const first = await prepareMedia(doc, { workDir, cacheDir, deps: { fetchImpl: async () => { calls += 1; return ok; }, resizeImpl } });
  assert.ok(calls >= 1);
  const n = calls;
  const second = await prepareMedia(doc, { workDir: path.join(dir, "work2"), cacheDir, deps: { fetchImpl: async () => { throw new Error("offline"); }, resizeImpl: async () => { throw new Error("không resize lại"); } } });
  assert.equal(calls, n);
  assert.equal(await readFile(second.doc.scenes[0].file, "utf8"), "jpg");
  assert.equal(first.credits[0].author, second.credits[0].author);
});

test("F2: tệp ảnh cục bộ thiếu → E_FILE kèm scene_id và field, TTS (narrate) không bị gọi, chưa tạo thư mục việc", async () => {
  const dir = await tmp();
  const have = path.join(dir, "co.png");
  await writeFile(have, "x");
  const credit = { license: "Public domain", credit_text: "Ảnh: thử" };
  const doc = { scenes: [
    { id: "a1", type: "image", narration: "Một.", image: have, credit },
    { id: "a2", type: "image", narration: "Hai.", image: path.join(dir, "thieu.png"), credit },
    { id: "a3", type: "map", narration: "Ba.", map: { file: path.join(dir, "map-thieu.png"), credit } },
  ] };
  let called = 0;
  const out = await tmp();
  const boom = async () => { called++; throw new Error("không được gọi"); };
  await assert.rejects(scriptToVideo({ doc, job_id: "f2" }, { outRoot: out, allowedDirs: [dir], deps: { config: {}, resolve: boom, narrate: boom } }), (e) => {
    assert.ok(e instanceof ScriptVideoError);
    assert.equal(e.code, "E_FILE");
    assert.ok(e.details.some((d) => d.code === "E_FILE" && d.scene_id === "a2" && d.field === "scenes[1].image"), JSON.stringify(e.details));
    assert.ok(e.details.some((d) => d.scene_id === "a3" && d.field === "scenes[2].map.file"));
    assert.ok(!e.details.some((d) => d.scene_id === "a1"), "tệp có mặt không bị báo");
    return true;
  });
  assert.equal(called, 0, "đã gọi TTS/resolve");
  assert.deepEqual(await readdir(out), []);
});

test("F2: ảnh cục bộ đủ tệp → qua kiểm sớm (đi tới bước TTS)", async () => {
  const dir = await tmp();
  const f = path.join(dir, "co.png");
  await writeFile(f, "x");
  let narrated = 0;
  await assert.rejects(scriptToVideo({ doc: { scenes: [{ id: "a1", type: "image", narration: "Một.", image: f, credit: { license: "Public domain", credit_text: "Ảnh: thử" } }] }, job_id: "f2-ok" }, { outRoot: await tmp(), allowedDirs: [dir], deps: { config: {}, resolve: async () => {}, narrate: async () => { narrated++; throw new Error("dừng ở TTS"); } } }),
    (e) => e.code !== "E_FILE");
  assert.equal(narrated, 1, "ảnh đủ tệp phải tới bước TTS");
});

test("F2: image hợp lệ kèm `file` cũ không còn → không E_FILE (prepareMedia không dùng `file`), đi tới bước TTS", async () => {
  const dir = await tmp();
  const img = path.join(dir, "co.png");
  await writeFile(img, "x");
  for (const type of ["image", "video"]) {
    let reached = 0;
    const stale = { id: "a1", type, narration: "Một.", image: img, file: path.join(dir, "cu-da-xoa.png"), credit: { license: "Public domain", credit_text: "Ảnh: thử" } };
    await assert.rejects(scriptToVideo({ doc: { scenes: [stale] }, job_id: `f2-stale-${type}` }, { outRoot: await tmp(), allowedDirs: [dir], deps: { config: {}, resolve: async () => {}, convert: async () => {}, narrate: async () => { reached++; throw new Error("dừng ở TTS"); } } }),
      (e) => e.code !== "E_FILE", type);
    if (type === "image") assert.equal(reached, 1, "phải tới bước TTS");
  }
});
