/** script_to_video: giọng VieNeu + tag cảm xúc. Python/edge-tts được thay bằng bản giả (không nạp model, không gọi mạng); mã AC theo spec. */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonTags, stripTags, taggedSentences } from "../src/speech-tags.mjs";
import { DOCUMENTED_CODES, ScriptVideoError, errorPayload, normalizeInput } from "../src/script-video/input.mjs";
import { narrateScenes } from "../src/script-video/narrate.mjs";
import { scriptToVideo } from "../src/script-video/run.mjs";
import { applyPronunciations } from "../src/script-video/timing.mjs";
import { runPipeline, synthesizeVieneu } from "../src/script-video/vieneu.mjs";

const tmp = () => mkdtemp(path.join(os.tmpdir(), "s2v-voice-"));
const sha = (s) => createHash("sha1").update(s).digest("hex").slice(0, 16);
const card = (id, narration, extra = {}) => ({ id, type: "card", narration, card: { kind: "title", title: "Tiêu đề" }, ...extra });
const docOf = (narration, extra) => ({ scenes: [card("s1", narration, extra)] });
const rejectsCode = (p, code, ...parts) => assert.rejects(p, (e) => e instanceof ScriptVideoError && e.code === code && parts.every((x) => e.message.includes(x)), code);
const wav = (file) => execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-ar", "48000", "-ac", "1", "-f", "wav", file]);

/** synth giả: ghi lại câu nhận được, mỗi câu một wav 1 s. */
async function fakeSynth() {
  const dir = await tmp(), file = path.join(dir, "a.wav"), got = [];
  wav(file);
  return { got, synth: async (items) => { got.push(...items); return items.map(({ id }) => ({ id, file })); } };
}
async function narrate(doc, voice, extra = {}) {
  const f = await fakeSynth(), { doc: norm } = await normalizeInput({ doc, voice });
  const r = await narrateScenes(norm, { voice, rate: "+0%", outDir: await tmp(), minSec: 1, synth: f.synth, ...extra });
  return { got: f.got, segs: r.doc.scenes[0].meta.segments };
}
const texts = (segs) => segs.map((s) => s.text);

test("AC3/AC6: voice nhận đủ 3 dạng (kể cả doc.voice, NFD); sai dạng → E_ARG kèm 3 dạng", async () => {
  for (const voice of ["vi-VN-HoaiMyNeural", "vieneu:Hải Đăng", "vieneu:Adam bựa", "vieneu:Hải Đăng".normalize("NFD"), "vieneu-clone:ong-lao"]) {
    assert.equal((await normalizeInput({ doc: docOf("A."), voice })).opts.voice, voice.normalize("NFC"));
  }
  assert.equal((await normalizeInput({ doc: { ...docOf("A."), voice: "vieneu:Ngọc Huyền" } })).opts.voice, "vieneu:Ngọc Huyền");
  assert.equal((await normalizeInput({ doc: { ...docOf("A."), voice: "vi-VN-HoaiMyNeural" }, voice: "vieneu:Adam" })).opts.voice, "vieneu:Adam");
  for (const voice of ["vieneu:", "vieneu:   ", "vieneu-clone:", "vieneu-clone:Ong Lao", "vieneu-clone:../../etc/passwd", "vieneu-clone:a/b", "vieneu:x; rm -rf /", `vieneu:${"a".repeat(41)}`, "VieNeu:Adam", "vieneux:abc", "Hải Đăng", "abc", 123, [], ""]) {
    await rejectsCode(normalizeInput({ doc: docOf("A."), voice }), "E_ARG", "vieneu:<preset>", "vieneu-clone:<slug", "Neural");
    await rejectsCode(normalizeInput({ doc: { ...docOf("A."), voice } }), "E_ARG");
  }
});

test("AC7: tag giữ trong lời VieNeu, không vào phụ đề", async () => {
  const { got, segs } = await narrate(docOf("Hay thật. [cười] Không ngờ đấy!"), "vieneu:Hải Đăng");
  assert.deepEqual(texts(segs), ["Hay thật.", "Không ngờ đấy!"]);
  assert.deepEqual(got.map((x) => x.text), ["Hay thật.", "[cười] Không ngờ đấy!"]);
});

test("AC8/AC9/AC10: câu chỉ có tag ghép vào câu liền kề; không khoảng trắng thừa; ngoặc khác giữ nguyên", async () => {
  const v = "vieneu:Adam";
  let r = await narrate(docOf("Xong rồi. [thở dài]"), v);
  assert.deepEqual(texts(r.segs), ["Xong rồi."]);
  assert.ok(r.got[0].text.endsWith("[thở dài]"));
  r = await narrate(docOf("Chú ý [hắng giọng] nhé."), v);
  assert.deepEqual([texts(r.segs), r.got.map((x) => x.text)], [["Chú ý nhé."], ["Chú ý [hắng giọng] nhé."]]);
  r = await narrate(docOf("Xem [ảnh 1] nhé."), v);
  assert.deepEqual([texts(r.segs), r.got.map((x) => x.text)], [["Xem [ảnh 1] nhé."], ["Xem [ảnh 1] nhé."]]);
  assert.deepEqual(taggedSentences("[cười]. Đi thôi."), [{ text: "Đi thôi.", say: "[cười] Đi thôi." }]);
});

test("tag: hoa/thường, NFD, dính dấu câu, tag ngoài danh sách", () => {
  assert.equal(stripTags("Hay quá [cười]. Đi thôi."), "Hay quá. Đi thôi.");
  assert.equal(stripTags("Anh ấy [cười] rồi [thở dài], bỏ đi."), "Anh ấy rồi, bỏ đi.");
  assert.equal(stripTags("[CƯỜI] Vui [Thở Dài]!"), "Vui!");
  assert.equal(canonTags("[CƯỜI] a".normalize("NFD")), "[cười] a");
  assert.equal(stripTags("Ôi [cười] trời".normalize("NFD")), "Ôi trời");
  for (const t of ["[vỗ tay] a.", "[1] a.", "[cuoi] a.", "[chuckle] a."]) assert.equal(stripTags(t), t);
  assert.deepEqual(taggedSentences("Hay.[cười] Đi.").map((c) => c.text), ["Hay.", "Đi."]);
});

test("tag × tts_text và pronunciations: số câu tính trên lời đã bỏ tag; chữ trong tag không bị thay", async () => {
  const v = "vieneu:Adam";
  let r = await narrate(docOf("Một. Hai.", { tts_text: "Mốt. [cười] Hai." }), v);
  assert.deepEqual([texts(r.segs), r.got.map((x) => x.text)], [["Một.", "Hai."], ["Mốt.", "[cười] Hai."]]);
  r = await narrate(docOf("Một [cười] nhé.", { tts_text: "Mốt nhé." }), v);
  assert.deepEqual([texts(r.segs), r.got.map((x) => x.text)], [["Một nhé."], ["Mốt nhé."]]);
  assert.equal(applyPronunciations("[cười] nụ cười [CƯỜI]", { cười: "kười" }), "[cười] nụ kười [cười]");
});

test("cảnh chỉ có tag → E_DOC", async () => {
  await rejectsCode(normalizeInput({ doc: docOf("[cười]") }), "E_DOC", "chỉ có tag");
  await rejectsCode(normalizeInput({ doc: docOf("A.", { tts_text: "[thở dài]." }) }), "E_DOC", "chỉ có tag");
});

test("AC11: giọng edge-tts bỏ tag khỏi cả lời đọc và phụ đề", async () => {
  const { got, segs } = await narrate(docOf("Hay [cười] quá. [thở dài]"), "vi-VN-NamMinhNeural");
  assert.deepEqual([got.map((x) => x.text), texts(segs)], [["Hay quá."], ["Hay quá."]]);
  assert.ok(!("say" in segs[0]));
});

test("Canvas (cacheTags): tra cache bằng lời còn tag, edge-tts (nếu phải gọi) không nhận tag", async () => {
  const { got, segs } = await narrate(docOf("Vui [cười] nhé."), "vi-VN-HoaiMyNeural", { cacheTags: true });
  assert.deepEqual(got, [{ id: "s1#0", text: "Vui nhé.", keyText: "Vui [cười] nhé." }]);
  assert.deepEqual(texts(segs), ["Vui nhé."]);
});

/** Python giả: kiểm giọng như thật theo tên, canvas_tts ghi wav theo khoá sha1(voice|rate|text) và đếm câu. */
async function fakePython() {
  const dir = await tmp(), bin = path.join(dir, "python"), log = path.join(dir, "calls.jsonl");
  await writeFile(bin, `#!${process.execPath}
const fs = require("fs"), path = require("path"), crypto = require("crypto"), cp = require("child_process");
const [script, ...a] = process.argv.slice(2), name = path.basename(script);
const out = (o) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(o) + "\\n");
const fail = (code, message) => { process.stderr.write("@@ERROR " + JSON.stringify({ code, message }) + "\\n"); process.exit(1); };
if (name === "s2v_voice_check.py") {
  out({ name, voice: a[0] });
  if (/KhongCo|khong-co/.test(a[0])) fail("E_VOICE_NOT_FOUND", "Không có " + a[0].split(":")[1]);
  process.exit(0);
}
const [list, cache, voice, rate] = a, items = JSON.parse(fs.readFileSync(list, "utf8"));
out({ name, voice, rate, texts: items.map((i) => i.text) });
for (const it of items) {
  if (it.text.includes("rỗng")) fail("E_TTS_EMPTY", "VieNeu không tạo được âm thanh cho câu " + it.id);
  const key = crypto.createHash("sha1").update(voice + "|" + rate + "|" + it.text).digest("hex").slice(0, 16);
  cp.execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=duration=4", "-ar", "48000", "-ac", "1", "-f", "wav", path.join(cache, key + ".wav")]);
}
console.log("@@RESULT {}");
`);
  await chmod(bin, 0o755);
  return { bin, calls: async () => (existsSync(log) ? (await readFile(log, "utf8")).trim().split("\n").map(JSON.parse) : []) };
}
async function fakeEdge() {
  const dir = await tmp(), bin = path.join(dir, "edge-tts"), log = path.join(dir, "args.jsonl");
  await writeFile(bin, `#!${process.execPath}
const fs = require("fs"), a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + "\\n");
require("child_process").execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=duration=4", "-f", "mp3", a[a.indexOf("--write-media") + 1]]);
`);
  await chmod(bin, 0o755);
  return { bin, calls: async () => (existsSync(log) ? (await readFile(log, "utf8")).trim().split("\n").map(JSON.parse) : []) };
}
const render = async (doc, _t, o) => ({ mp4: path.join(o.outRoot, "v.mp4"), outDir: o.outRoot, seconds: 1, probe: { streams: [{ codec_name: "h264", width: 1920, height: 1080 }] }, timings: {}, warnings: [], doc });
const job = (outRoot, raw, edgeBin) => scriptToVideo(raw, { outRoot, edgeBin, deps: { render, config: {} } });
const cached = async (outRoot) => (await readdir(path.join(outRoot, "_s2v", "cache", "tts")).catch(() => [])).filter((f) => f.endsWith(".wav"));
async function withPython(bin, fn) {
  const old = process.env.REUP_PYTHON;
  process.env.REUP_PYTHON = bin;
  try { return await fn(); } finally { if (old === undefined) delete process.env.REUP_PYTHON; else process.env.REUP_PYTHON = old; }
}

test("AC1/AC13: giọng VieNeu không gọi edge-tts; chạy lại job khác lấy hết từ cache", async () => {
  const py = await fakePython(), edge = await fakeEdge(), root = await tmp();
  await withPython(py.bin, async () => {
    const doc = { scenes: [card("s1", "Câu một. [cười] Câu hai!"), card("s2", "Câu ba.")] };
    const r = await job(root, { doc, voice: "vieneu:Hải Đăng", rate: "-10%", job_id: "a" }, edge.bin);
    assert.equal(r.voice, "vieneu:Hải Đăng");
    await job(root, { doc, voice: "vieneu:Hải Đăng", rate: "-10%", job_id: "b" }, edge.bin);
  });
  const synth = (await py.calls()).filter((c) => c.name === "canvas_tts.py");
  assert.deepEqual(synth, [{ name: "canvas_tts.py", voice: "vieneu:Hải Đăng", rate: "-10%", texts: ["Câu một.", "[cười] Câu hai!", "Câu ba."] }]);
  assert.deepEqual(await edge.calls(), []);
  assert.ok((await cached(root)).includes(`${sha("vieneu:Hải Đăng|-10%|[cười] Câu hai!")}.wav`));
});

test("AC4/AC5: giọng không có → E_VOICE_NOT_FOUND trước khi đọc câu nào, không tạo thư mục việc", async () => {
  const py = await fakePython(), root = await tmp();
  await withPython(py.bin, async () => {
    await rejectsCode(job(root, { doc: docOf("A."), voice: "vieneu:KhongCo" }), "E_VOICE_NOT_FOUND", "KhongCo");
    await rejectsCode(job(root, { doc: docOf("A."), voice: "vieneu-clone:khong-co" }), "E_VOICE_NOT_FOUND", "khong-co");
  });
  assert.deepEqual((await py.calls()).map((c) => c.name), ["s2v_voice_check.py", "s2v_voice_check.py"]);
  assert.deepEqual(await readdir(root), []);
});

test("AC12: giọng mặc định, không tag → lệnh edge-tts, khoá cache và segments như 888210d; không gọi Python", async () => {
  const py = await fakePython(), edge = await fakeEdge(), root = await tmp();
  let report;
  const r = await withPython(py.bin, () => job(root, { doc: docOf("Xin chào. Tạm [ảnh] biệt.") }, edge.bin));
  report = JSON.parse(await readFile(r.build_report, "utf8"));
  assert.deepEqual((await edge.calls()).map((a) => a.slice(0, 5)), ["Xin chào.", "Tạm [ảnh] biệt."].map((t) => ["--voice", "vi-VN-NamMinhNeural", "--rate=+0%", "--text", t]));
  assert.deepEqual((await cached(root)).sort(), ["Xin chào.", "Tạm [ảnh] biệt."].map((t) => `${sha(`vi-VN-NamMinhNeural|+0%|${t}`)}.wav`).sort());
  assert.deepEqual(report.doc.scenes[0].meta.segments.map(({ duration, ...s }) => s), [{ id: "s1#0", text: "Xin chào." }, { id: "s1#1", text: "Tạm [ảnh] biệt." }]);
  assert.deepEqual(await py.calls(), []);
});

test("lỗi của worker VieNeu giữ nguyên mã; mã mới đều có trong DOCUMENTED_CODES", async () => {
  const py = await fakePython(), root = await tmp();
  await withPython(py.bin, () => rejectsCode(job(root, { doc: docOf("Câu rỗng."), voice: "vieneu:Adam" }), "E_TTS_EMPTY", "s1#0"));
  await rejectsCode(runPipeline("canvas_tts.py", [], { python: "/khong/co/python" }), "E_TTS_ENGINE");
  for (const code of ["E_VOICE_NOT_FOUND", "E_TTS_ENGINE", "E_TTS_OFFLINE", "E_TTS_EMPTY", "E_TTS_RUN"]) {
    assert.ok(DOCUMENTED_CODES.has(code));
    assert.equal(errorPayload(new ScriptVideoError(code, "x")).code, code);
  }
});

test("hai giọng cùng câu không dùng chung wav", async () => {
  const py = await fakePython(), dir = await tmp();
  const one = async (voice) => (await synthesizeVieneu([{ id: "x", text: "A." }], { voice, dir, run: (s, a) => runPipeline(s, a, { python: py.bin }) }))[0].file;
  assert.notEqual(await one("vieneu:Hải Đăng"), await one("vieneu:Thái Sơn"));
});

/** Gói vieneu giả: s2v_voice_check.py chỉ tìm gói và đọc assets/voices_v3_turbo.json, nên chạy được trên máy không cài VieNeu (CI). */
async function fakeVieneuPackage() {
  const dir = await tmp(), assets = path.join(dir, "vieneu", "assets");
  await mkdir(assets, { recursive: true });
  await writeFile(path.join(dir, "vieneu", "__init__.py"), "");
  await writeFile(path.join(assets, "voices_v3_turbo.json"), JSON.stringify({ presets: { "Hải Đăng": { aliases: ["Minh Quân"] } } }));
  return dir;
}
async function withEnv(env, fn) {
  const old = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try { return await fn(); } finally { for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}

const REPO_PY = process.env.REUP_PYTHON || fileURLToPath(new URL("../../../.venv/bin/python", import.meta.url));
const hasVieneu = (() => { try { execFileSync(REPO_PY, ["-c", "import importlib.util,sys; sys.exit(0 if importlib.util.find_spec('vieneu') else 1)"]); return true; } catch { return false; } })();

test("s2v_voice_check.py thật: preset/bí danh nhận, tên lạ và clone thiếu tệp bị từ chối", async () => {
  // Luôn chạy với gói giả; máy có .venv chứa vieneu thì kiểm thêm dữ liệu preset của gói thật.
  const runs = [{ python: "python3", env: { PYTHONPATH: await fakeVieneuPackage() } }];
  if (hasVieneu) runs.push({ python: REPO_PY, env: {} });
  for (const { python, env } of runs) {
    const data = await tmp(), check = (v) => runPipeline("s2v_voice_check.py", [v], { python });
    await withEnv({ ...env, REUP_DATA_DIR: data }, async () => {
      await check("vieneu:Hải Đăng");
      await check("vieneu:Minh Quân");
      await rejectsCode(check("vieneu:KhongCo"), "E_VOICE_NOT_FOUND", "KhongCo", "list_options");
      await rejectsCode(check("vieneu-clone:co-gai-cute"), "E_VOICE_NOT_FOUND", "co-gai-cute");
      await mkdir(path.join(data, "voices"), { recursive: true });
      await writeFile(path.join(data, "voices", "co-gai-cute.wav"), "");
      await check("vieneu-clone:co-gai-cute");
    });
  }
});
