import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadApprovedBrief } from "../src/adapter/research-brief.mjs";
import { buildScript } from "../src/script/build.mjs";
import { toScenes, validateNewsScenes, withSegmentDurations } from "../src/news/to-scenes.mjs";
import { SCENES_SCHEMA, applyTts, needsAuthor, sceneSeconds } from "../src/video/scene-schema.mjs";
import { validateScenes } from "../src/video/validate.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FX = `${ROOT}/test/fixtures/`;
const OPTS = { allowedDirs: ["/tmp/pd-media"] };

const credit = { author: "Tác giả", license: "CC BY 4.0", source_page: "https://commons.wikimedia.org/wiki/File:A.jpg" };
const scene = (o = {}) => ({ id: "s1", type: "image", narration: "Lời đọc.", image: "https://commons.wikimedia.org/wiki/File:A.jpg", duration_sec: null, tts_sec: 6, credit, ...o });
const doc = (...scenes) => ({ schema: SCENES_SCHEMA, aspect: "16:9", voice: "vi-VN-HoaiMyNeural", sample_label: "MẪU", kind: "news", scenes });
const codes = (r) => r.errors.map((e) => e.code);

test("cảnh hợp lệ: 0 lỗi, mỗi lỗi có scene_id", () => {
  const r = validateScenes(doc(scene()), { ...OPTS, actualDurations: true });
  assert.deepEqual(r.errors, []);
  const bad = validateScenes(doc(scene({ id: "x", narration: "" })), OPTS);
  assert.deepEqual(bad.errors.map((e) => [e.code, e.scene_id]), [["E_NARRATION", "x"]]);
});

test("gốc: schema, aspect, kind, voice, scenes rỗng", () => {
  assert.ok(codes(validateScenes({ ...doc(scene()), schema: "x" })).includes("E_SCHEMA"));
  assert.ok(codes(validateScenes({ ...doc(scene()), aspect: "4:3" })).includes("E_FIELD"));
  assert.ok(codes(validateScenes({ ...doc(scene()), voice: "" })).includes("E_FIELD"));
  assert.ok(codes(validateScenes({ ...doc() })).includes("E_SHAPE"));
  assert.ok(codes(validateScenes(null)).includes("E_SHAPE"));
  assert.ok(codes(validateScenes(doc(scene(), scene()), OPTS)).includes("E_SCENE_ID"));
});

test("nguồn hình: host cấm/ngoài danh sách → E_SOURCE_BLOCKED; tệp ngoài thư mục cho phép bị chặn", () => {
  const banned = "(^|\\.)(youtube\\.com|reuters\\.com)$";
  assert.ok(codes(validateScenes(doc(scene({ image: "https://www.reuters.com/a.jpg" })), { ...OPTS, bannedHosts: banned })).includes("E_SOURCE_BLOCKED"));
  assert.ok(codes(validateScenes(doc(scene({ image: "https://example.com/a.jpg" })), OPTS)).includes("E_SOURCE_BLOCKED"));
  const local = scene({ image: "/tmp/pd-media/out/a.jpg", credit: { license: "tự tạo" } });
  assert.deepEqual(validateScenes(doc(local), OPTS).errors, []);
  assert.ok(codes(validateScenes(doc({ ...local, image: "/etc/passwd" }), OPTS)).includes("E_SOURCE_BLOCKED"));
  assert.ok(codes(validateScenes(doc({ ...local, image: "/tmp/pd-media/../x.jpg" }), OPTS)).includes("E_SOURCE_BLOCKED"));
  assert.ok(codes(validateScenes(doc({ ...local, file: "/etc/x" }), OPTS)).includes("E_SOURCE_BLOCKED"));
  assert.ok(codes(validateScenes(doc(local))).includes("E_SOURCE_BLOCKED"), "không đặt allowedDirs thì chặn mọi tệp cục bộ");
});

test("ghi công: thiếu giấy phép/tác giả/source_page → E_CREDIT_MISSING; PD/CC0/tự tạo không cần tác giả", () => {
  assert.ok(codes(validateScenes(doc(scene({ credit: { author: "A", source_page: credit.source_page } })), OPTS)).includes("E_CREDIT_MISSING"));
  assert.ok(codes(validateScenes(doc(scene({ credit: { license: "CC BY 4.0", source_page: credit.source_page } })), OPTS)).includes("E_CREDIT_MISSING"));
  assert.ok(codes(validateScenes(doc(scene({ credit: { license: "CC BY 4.0", author: "A" } })), OPTS)).includes("E_CREDIT_MISSING"));
  assert.deepEqual(validateScenes(doc(scene({ credit: { license: "Public domain", source_page: credit.source_page } })), OPTS).errors, []);
  assert.ok(!needsAuthor("CC0 1.0") && !needsAuthor("tự tạo") && needsAuthor("CC BY-SA 4.0"));
  const local = { image: "/tmp/pd-media/a.jpg" };
  assert.ok(codes(validateScenes(doc(scene({ ...local, credit: {} })), OPTS)).includes("E_CREDIT_MISSING"));
});

test("trường theo loại cảnh + caption ≤ 40", () => {
  assert.ok(codes(validateScenes(doc(scene({ image: undefined })), OPTS)).includes("E_FIELD"));
  assert.ok(codes(validateScenes(doc({ id: "m", type: "map", narration: "x", duration_sec: null }), OPTS)).includes("E_FIELD"));
  assert.deepEqual(validateScenes(doc({ id: "m", type: "map", narration: "x", duration_sec: null, map: { bbox: [0, 0, 1, 1] } }), OPTS).errors, []);
  assert.ok(codes(validateScenes(doc(scene({ caption: "x".repeat(41) })), OPTS)).includes("E_CAPTION_LONG"));
  assert.ok(!codes(validateScenes(doc(scene({ caption: "x".repeat(40) })), OPTS)).includes("E_CAPTION_LONG"));
  assert.ok(codes(validateScenes(doc(scene({ motion: "spin" })), OPTS)).includes("E_FIELD"));
  assert.ok(codes(validateScenes(doc(scene({ overlay: { type: "zzz" } })), OPTS)).includes("E_FIELD"));
});

test("B1-05: nhịp 5–8 s theo TTS thật; biên 5.0 và 8.0 đạt, 4.9/8.2 lỗi", () => {
  const run = (sec, o) => validateScenes(doc(scene({ tts_sec: sec })), { ...OPTS, ...o });
  for (const ok of [5, 6.5, 8]) assert.deepEqual(run(ok, { actualDurations: true }).errors, [], `${ok}`);
  for (const bad of [4.5, 8.2, 12]) {
    assert.deepEqual(codes(run(bad, { actualDurations: true })), ["E_PACING"], `${bad}`);
    assert.deepEqual(run(bad).errors, [], "chưa có TTS thật chỉ cảnh báo");
    assert.equal(run(bad).warnings[0].code, "E_PACING");
  }
  assert.ok(codes(validateScenes(doc(scene({ tts_sec: undefined })), { ...OPTS, actualDurations: true })).includes("E_PACING"), "thiếu TTS thật khi bắt buộc");
  assert.deepEqual(validateScenes(doc({ id: "c", type: "card", narration: "x", card: { kind: "intro" }, tts_sec: 4 }), { ...OPTS, actualDurations: true }).errors, [], "thẻ chữ được miễn");
});

test("E_DURATION_SHORT: duration_sec đặt tay phải ≥ TTS; rỗng thì lấy từ TTS", () => {
  assert.ok(codes(validateScenes(doc(scene({ duration_sec: 5.5, tts_sec: 6.5 })), OPTS)).includes("E_DURATION_SHORT"));
  assert.deepEqual(validateScenes(doc(scene({ duration_sec: 7, tts_sec: 6.5 })), OPTS).errors, []);
  const out = applyTts(doc(scene({ tts_sec: undefined }), scene({ id: "s2", duration_sec: 7, tts_sec: undefined })), { s1: 6.25, s2: 6 });
  assert.equal(sceneSeconds(out.scenes[0]), 6.25);
  assert.equal(out.scenes[1].duration_sec, 7, "giữ giá trị đặt tay");
  assert.equal(out.scenes[1].tts_sec, 6);
  assert.ok(codes(validateScenes(doc(scene({ duration_sec: -1 })), OPTS)).includes("E_FIELD"));
});

test("adapter: script v2 → scenes; lõi bỏ qua trường tin; hợp lệ theo luật lõi", async () => {
  const brief = await loadApprovedBrief({ file: `${FX}brief-approved.json`, schemaPath: `${FX}brief.schema.json` });
  const { script } = await buildScript({ brief, format: "short", templateReason: "thử nghiệm" });
  // giả lập TTS: mỗi câu 2,3 s thật
  const dur = Object.fromEntries(script.segments.map((s) => [s.id, 2.3]));
  const d = toScenes(withSegmentDurations(script, dur), { voice: "vi-VN-HoaiMyNeural", sampleLabel: "MẪU" });
  assert.equal(d.schema, SCENES_SCHEMA);
  assert.equal(d.aspect, "9:16");
  assert.ok(d.scenes.length > 0 && d.scenes.length <= script.segments.length);
  assert.equal(d.scenes.flatMap((s) => s.meta.segments).length, script.segments.length, "không mất câu nào");
  for (const s of d.scenes) {
    assert.equal(s.duration_sec, null);
    assert.equal(s.tts_sec, Math.round(s.meta.segments.length * 2.3 * 1000) / 1000);
    assert.ok(s.narration.length > 0 && s.meta.topic_id !== undefined);
  }
  const r = validateNewsScenes(d, { allowedDirs: ["/"], actualDurations: false });
  assert.ok(!r.errors.some((e) => ["E_SCHEMA", "E_SHAPE", "E_SCENE_ID", "E_NARRATION"].includes(e.code)), JSON.stringify(r.errors.slice(0, 3)));
  assert.ok(Array.isArray(d.topics), "trường riêng của tin ở gốc");
});

test("luật riêng của tin: hình dùng quá 2 cảnh/tin → E_VISUAL_REUSE; thiếu source_ids → E_SOURCE_IDS", () => {
  const mk = (i, over = {}) => scene({ id: `s${i}`, meta: { topic_id: "t", section: "body", visual_ref: "v1", source_ids: ["a"] }, ...over });
  const r = validateNewsScenes(doc(mk(1), mk(2), mk(3)), OPTS);
  assert.deepEqual(r.errors.filter((e) => e.code === "E_VISUAL_REUSE").map((e) => e.scene_id), ["s3"]);
  const r2 = validateNewsScenes(doc(mk(1, { meta: { topic_id: "t", section: "body", visual_ref: "v1", source_ids: [] } })), OPTS);
  assert.deepEqual(codes(r2), ["E_SOURCE_IDS"]);
});

test("ranh giới import: video/, media/, render/, tts.mjs không import adapter/, script/, news/", async () => {
  const files = [];
  const walk = async (dir) => { for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) { const p = path.join(dir, e.name); if (e.isDirectory()) await walk(p); else if (/\.(mjs|jsx?)$/.test(e.name)) files.push(p); } };
  for (const d of ["src/video", "src/media", "render"]) await walk(path.join(ROOT, d));
  files.push(path.join(ROOT, "src/tts.mjs"));
  assert.ok(files.length >= 5);
  const re = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
  for (const f of files) {
    const src = await readFile(f, "utf8");
    for (const m of src.matchAll(re)) {
      if (!m[1].startsWith(".")) continue;
      const target = path.relative(path.join(ROOT, "src"), path.resolve(path.dirname(f), m[1]));
      assert.ok(!/^(adapter|script|news)(\/|$)/.test(target), `${path.relative(ROOT, f)} import ${m[1]}`);
    }
  }
});
