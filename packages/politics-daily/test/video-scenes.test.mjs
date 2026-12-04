import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadApprovedBrief } from "../src/adapter/research-brief.mjs";
import { buildScript } from "../src/script/build.mjs";
import { allocateSceneVisuals, toScenes, validateNewsScenes, withSegmentDurations } from "../src/news/to-scenes.mjs";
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
  assert.deepEqual(validateScenes(doc({ id: "m", type: "map", narration: "x", duration_sec: null, map: { file: "/tmp/pd-media/m.png", bbox: [0, 0, 1, 1] }, credit: { license: "Natural Earth (public domain)" } }), OPTS).errors, []);
  assert.ok(codes(validateScenes(doc(scene({ caption: "x".repeat(41) })), OPTS)).includes("E_CAPTION_LONG"));
  assert.ok(!codes(validateScenes(doc(scene({ caption: "x".repeat(40) })), OPTS)).includes("E_CAPTION_LONG"));
  assert.ok(codes(validateScenes(doc(scene({ motion: "spin" })), OPTS)).includes("E_FIELD"));
  assert.ok(codes(validateScenes(doc(scene({ overlay: { type: "zzz" } })), OPTS)).includes("E_FIELD"));
});

test("B1-05: nhịp 5–8 s theo TTS thật; biên 5.0 và 8.0 đạt, 4.9/8.2 lỗi (TTS thật không dung sai)", () => {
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

test("B1-05 không dung sai với TTS thật; ước tính vẫn dung sai 0,05", () => {
  const real = (sec) => validateScenes(doc(scene({ tts_sec: sec })), { ...OPTS, actualDurations: true });
  for (const ok of [5, 8]) assert.deepEqual(real(ok).errors, [], `${ok}`);
  for (const bad of [4.94, 4.96, 8.04, 8.06]) assert.deepEqual(codes(real(bad)), ["E_PACING"], `${bad}`);
  const est = (sec) => validateScenes(doc(scene({ tts_sec: sec })), OPTS).warnings.length;
  assert.deepEqual([est(4.96), est(8.04), est(4.94), est(8.06)], [0, 0, 1, 1]);
});

test("B1-05: tts_sec NaN/âm/0/Infinity hoặc chỉ có duration_sec đặt tay → E_PACING khi có TTS thật", () => {
  const real = (o) => codes(validateScenes(doc(scene(o)), { ...OPTS, actualDurations: true }));
  for (const bad of [NaN, -6, 0, Infinity, "6"]) assert.deepEqual(real({ tts_sec: bad }), ["E_PACING"], String(bad));
  assert.deepEqual(real({ tts_sec: undefined, duration_sec: 6 }), ["E_PACING"], "đặt tay không thay được TTS thật");
  assert.deepEqual(real({ tts_sec: NaN, duration_sec: 6 }), ["E_PACING"]);
  assert.deepEqual(real({ tts_sec: 6, duration_sec: 9 }), ["E_PACING"], "duration đặt tay ngoài nhịp");
  assert.deepEqual(real({ tts_sec: 6, duration_sec: 7 }), []);
  assert.ok(codes(validateScenes(doc(scene({ tts_sec: NaN })), OPTS)).includes("E_FIELD"), "không TTS thật: tts_sec hỏng là E_FIELD");
  const out = applyTts(doc(scene({ tts_sec: undefined })), { s1: NaN });
  assert.equal(sceneSeconds(out.scenes[0]), null, "applyTts bỏ qua NaN");
  assert.equal(sceneSeconds({ duration_sec: NaN, tts_sec: -1 }), null);
  assert.equal(sceneSeconds({ duration_sec: Infinity, tts_sec: 6 }), 6);
});

test("caption đếm sau chuẩn hóa NFC", () => {
  const nfd = "ệ".normalize("NFD").repeat(40), nfd41 = "ệ".normalize("NFD").repeat(41);
  assert.ok(nfd.length > 40);
  assert.ok(!codes(validateScenes(doc(scene({ caption: nfd })), OPTS)).includes("E_CAPTION_LONG"));
  assert.ok(codes(validateScenes(doc(scene({ caption: nfd41 })), OPTS)).includes("E_CAPTION_LONG"));
});

test("inDir dùng realpath: symlink ra ngoài thư mục cho phép bị chặn", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "pd-sym-"));
  try {
    await mkdir(`${root}/ok`); await writeFile(`${root}/ok/a.jpg`, "x");
    await symlink("/etc/passwd", `${root}/ok/link.jpg`);
    await symlink("/etc", `${root}/ok/dir`);
    const lic = { license: "tự tạo" }, o = { allowedDirs: [`${root}/ok`] };
    const run = (image, extra = {}) => codes(validateScenes(doc(scene({ image, credit: lic, ...extra })), o));
    assert.deepEqual(run(`${root}/ok/a.jpg`), []);
    assert.ok(run(`${root}/ok/link.jpg`).includes("E_SOURCE_BLOCKED"), "symlink tới /etc/passwd");
    assert.ok(run(`${root}/ok/dir/passwd`).includes("E_SOURCE_BLOCKED"), "thư mục symlink");
    assert.ok(run(`${root}/ok/a.jpg`, { file: `${root}/ok/link.jpg` }).includes("E_SOURCE_BLOCKED"), "trường file");
    assert.deepEqual(run(`${root}/ok/chua-co.jpg`), [], "tệp chưa tồn tại trong thư mục cho phép vẫn hợp lệ");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("miễn nhịp chỉ cho thẻ intro/headlines/outro; thẻ khác, map phải 5–8 s", () => {
  const card = (kind, sec, o = {}) => ({ id: `c-${kind}`, type: "card", narration: "x", card: { kind }, tts_sec: sec, ...o });
  const run = (s) => codes(validateScenes(doc(s), { ...OPTS, actualDurations: true }));
  for (const k of ["intro", "headlines", "outro"]) { assert.deepEqual(run(card(k, 3)), [], k); assert.deepEqual(run(card(k, 12)), [], k); }
  for (const k of ["title", "quote", "graphic"]) { assert.deepEqual(run(card(k, 3)), ["E_PACING"], k); assert.deepEqual(run(card(k, 9)), ["E_PACING"], k); assert.deepEqual(run(card(k, 6)), [], k); }
  assert.deepEqual(run({ id: "m", type: "map", narration: "x", map: { file: "/tmp/pd-media/m.png" }, credit: { license: "Natural Earth (public domain)" }, tts_sec: 3 }), ["E_PACING"]);
  assert.deepEqual(run(card("title", undefined)), ["E_PACING"], "thẻ không miễn cần TTS thật");
  assert.ok(run(card("zzz", 6)).includes("E_FIELD"), "card.kind lạ");
  for (const bad of [NaN, -1, Infinity]) {
    assert.ok(run(card("intro", bad)).includes("E_FIELD"), `intro tts_sec ${bad}`);
    assert.ok(codes(validateScenes(doc(card("outro", bad)), OPTS)).includes("E_FIELD"));
  }
  assert.ok(run(card("headlines", 4, { duration_sec: NaN })).includes("E_FIELD"));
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
    const voiced = Math.round(s.meta.segments.length * 2.3 * 1000) / 1000;
    const exempt = ["intro", "headlines", "outro"].includes(s.meta.section);
    assert.equal(s.tts_sec, exempt ? voiced : Math.max(voiced, 5), "cảnh ngắn hơn 5 s được kéo bằng khoảng lặng");
    if (!exempt && voiced < 5) assert.equal(s.meta.pad_sec, Math.round((5 - voiced) * 1000) / 1000);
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

test("ranh giới import: video/, media/, render/, tts.mjs không import adapter/, script/, news/, script-video/", async () => {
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
      assert.ok(!/^(adapter|script|news|script-video)(\/|$)/.test(target), `${path.relative(ROOT, f)} import ${m[1]}`);
    }
  }
});

test("adapter: kind thẻ theo meta.section; exemptCardKinds chỉ nhận kind được miễn", () => {
  const mkScript = (section) => ({
    format: "long", date: "2026-12-03", topics: [],
    visuals: [{ id: "g1", kind: "graphic", file: null, match: "context", author: "OpenReup", license: "Đồ họa tự tạo", depicts: "x" }],
    segments: [{ id: "a1", topic_id: null, section, text: "Lời.", source_ids: [], duration: 6, subtitle_chunks: ["Lời."], visual: { ref: "g1", motion: "none" }, overlay: { type: "none" } }],
  });
  const kindOf = (section) => toScenes(mkScript(section), { voice: "v" }).scenes[0].card.kind;
  assert.deepEqual(["intro", "headlines", "outro", "title", "body"].map(kindOf), ["intro", "headlines", "outro", "title", "graphic"]);
  // truyền kind không thuộc danh sách miễn thì vẫn bị kiểm nhịp
  const long = scene({ id: "c1", type: "card", tts_sec: 12, card: { kind: "graphic" } });
  const r = validateScenes(doc(long), { ...OPTS, actualDurations: true, exemptCardKinds: ["graphic"] });
  assert.ok(codes(r).includes("E_PACING"), JSON.stringify(r.errors));
});

test("toScenes: gán hình theo cảnh; tập ảnh/video giữ nguyên; 0 E_VISUAL_REUSE; không gộp qua phần; cảnh ngắn kéo bằng pad_sec", async () => {
  const brief = await loadApprovedBrief({ file: `${FX}brief-approved.json`, schemaPath: `${FX}brief.schema.json` });
  for (const format of ["long", "short"]) {
    const { script } = await buildScript({ brief, format, templateReason: "thử nghiệm" });
    const kind = new Map(script.visuals.map((v) => [v.id, v.kind]));
    const photos = (refs) => [...new Set(refs)].filter((r) => kind.get(r) && kind.get(r) !== "graphic").sort();
    for (const secs of [1.5, 2.3, 3.7]) {
      const d = toScenes(withSegmentDurations(script, Object.fromEntries(script.segments.map((s) => [s.id, secs]))), { voice: "v" });
      assert.deepEqual(photos(d.scenes.map((s) => s.meta.visual_ref)), photos(script.segments.map((s) => s.visual.ref)), `${format} ${secs}: mất/thêm hình`);
      assert.deepEqual(validateNewsScenes(d, { allowedDirs: ["/"], actualDurations: true }).errors.filter((e) => e.code === "E_VISUAL_REUSE"), [], `${format} ${secs}`);
      const order = d.scenes.flatMap((sc) => sc.meta.segments.map((m) => m.id));
      assert.deepEqual(order, script.segments.map((x) => x.id), "đổi thứ tự câu");
      for (const sc of d.scenes) {
        const segs = sc.meta.segments.map((m) => script.segments.find((x) => x.id === m.id));
        assert.equal(new Set(segs.map((x) => x.section)).size, 1, `${sc.id}: gộp qua ranh giới phần`);
        assert.equal(sc.meta.section, segs[0].section);
      }
    }
  }
});

test("allocateSceneVisuals: mỗi hình ≤ 2 cảnh/tin, hết hình thì thẻ đồ họa riêng, hình ảnh không mất, gộp cảnh ngắn", () => {
  const vis = (id, kind = "image") => ({ id, kind, depicts: id, author: "A", license: "CC0", source_page: "https://x", credit_text: "c" });
  const visuals = new Map([vis("a"), vis("b")].map((v) => [v.id, v]));
  const seg = (i, ref, dur, section = "body") => ({ id: `x${i}`, topic_id: "t", section, text: `câu ${i}`, duration: dur, visual: { ref } });
  const g = (...segs) => ({ topic_id: "t", section: segs[0].section, ref: segs[0].visual.ref, segs });
  const mkGroups = () => [g(seg(1, "a", 6)), g(seg(2, "a", 6)), g(seg(3, "a", 6)), g(seg(4, "b", 6)), g(seg(5, "b", 6)), g(seg(6, "b", 6)), g(seg(7, "b", 6))];
  const groups = mkGroups();
  const r = allocateSceneVisuals(groups, visuals);
  const count = new Map();
  for (const x of r.groups) count.set(x.ref, (count.get(x.ref) ?? 0) + 1);
  assert.equal(count.get("a"), 2); assert.equal(count.get("b"), 2);
  assert.equal(r.graphics.length, 3); assert.equal(new Set(r.graphics.map((v) => v.id)).size, 3);
  assert.deepEqual(r.fallbackTopics, { t: 3 });
  assert.deepEqual(r.groups.flatMap((x) => x.segs.map((s) => s.id)), mkGroups().flatMap((x) => x.segs.map((s) => s.id)));
  // tin có bản đồ: cảnh thay thế ưu tiên thẻ bản đồ (tối đa 2 cảnh, hình map ≤ 2 cảnh/tin), phần còn lại là thẻ đồ họa
  const mv = new Map([vis("a"), vis("b")].map((v) => [v.id, v]));
  const rm = allocateSceneVisuals(mkGroups(), mv, { maps: { t: { png: "/tmp/m.png", title: "Bản đồ", labels: ["Kyiv"], license: "Natural Earth — chưa kiểm giấy phép", credit_text: "c" } } });
  assert.equal(rm.groups.filter((x) => x.ref === "map-t").length, 2);
  assert.equal(rm.graphics.length, 1); assert.deepEqual(rm.fallbackTopics, { t: 1 }); assert.deepEqual(rm.mapScenes, { t: 2 });
  assert.equal(mv.get("map-t").kind, "map");
  // cảnh có lời 2 s (pad 3 s > 2,5) được gộp vào cảnh cùng phần nếu tổng ≤ 8 s
  const m = allocateSceneVisuals([g(seg(1, "a", 5.5)), g(seg(2, "b", 2))], new Map([vis("a"), vis("b")].map((v) => [v.id, v])));
  assert.equal(m.merged, 0, "b chỉ có 1 cảnh: gộp sẽ làm mất hình b");
  const m2 = allocateSceneVisuals([g(seg(1, "a", 5.5)), g(seg(2, "b", 5.5)), g(seg(3, "b", 2))], new Map([vis("a"), vis("b")].map((v) => [v.id, v])));
  assert.equal(m2.merged, 1); assert.equal(m2.groups.length, 2);
});

test("toScenes: câu title và body cùng hình không gộp, nên E_SOURCE_IDS vẫn bắt body thiếu nguồn", () => {
  const vis = { id: "v1", kind: "image", file: "/x/a.jpg", source_page: "https://x/a", author: "A", license: "CC0", credit_text: "A", depicts: "d" };
  const seg = (id, section, source_ids) => ({ id, topic_id: "t1", section, text: id, source_ids, duration: 3, visual: { ref: "v1", motion: "none" }, overlay: { type: "none" }, subtitle_chunks: [id] });
  const script = { format: "long", date: "2026-12-03", topics: [{ id: "t1" }], visuals: [vis], segments: [seg("a", "title", []), seg("b", "body", []), seg("c", "body", ["s1"])] };
  const d = toScenes(script, { voice: "v" });
  assert.deepEqual(d.scenes.map((s) => s.meta.section), ["title", "body"]);
  assert.ok(validateNewsScenes(d, { allowedDirs: ["/"], actualDurations: false }).errors.some((e) => e.code === "E_SOURCE_IDS" && e.scene_id === d.scenes[0].id) === false, "title không cần source_ids");
  const d2 = toScenes({ ...script, segments: [seg("b", "body", [])] }, { voice: "v" });
  assert.ok(validateNewsScenes(d2, { allowedDirs: ["/"], actualDurations: false }).errors.some((e) => e.code === "E_SOURCE_IDS"));
});

test("cảnh map: cùng luật như image — map.file trong allowedDirs, có credit.license, file rỗng/null → E_FIELD", () => {
  const m = (o = {}, c = { author: "OpenReup", license: "Natural Earth (public domain)" }) => ({ id: "m1", type: "map", narration: "Bản đồ.", duration_sec: null, tts_sec: 6, map: { ref: "map-t", file: "/tmp/pd-media/m.png", title: "T", labels: [], ...o }, ...(c ? { credit: c } : {}) });
  const run = (s) => validateScenes(doc(s), { ...OPTS, actualDurations: true });
  assert.deepEqual(run(m()).errors, []);
  assert.ok(codes(run(m({}, { author: "x" }))).includes("E_CREDIT_MISSING"));
  assert.ok(codes(run(m({}, null))).includes("E_CREDIT_MISSING"));
  assert.ok(codes(run(m({ file: "/etc/passwd" }))).includes("E_SOURCE_BLOCKED"));
  assert.ok(codes(run(m({ file: "/tmp/pd-media/../../etc/passwd" }))).includes("E_SOURCE_BLOCKED"));
  assert.ok(codes(run(m({ file: "https://example.com/m.png" }))).includes("E_SOURCE_BLOCKED"));
  for (const file of [null, "", "  ", undefined]) assert.ok(codes(run(m({ file }))).includes("E_FIELD"), String(file));
});

test("toScenes/allocateSceneVisuals: maps[t] thiếu labels/png/title → lỗi mã E_FIELD, không TypeError", () => {
  const mv = [{ id: "v1", kind: "image", file: "/x.jpg", depicts: "a", author: "a", license: "CC0" }];
  for (const bad of [{ png: "/m.png", title: "T" }, { title: "T", labels: [] }, { png: "/m.png", labels: [] }, "x"]) {
    const groups = [{ topic_id: "t", section: "body", ref: "v1", segs: [{ id: "a", topic_id: "t", section: "body", text: "x", duration: 6, visual: { ref: "v1" } }] }];
    assert.throws(() => allocateSceneVisuals(groups, new Map(mv.map((v) => [v.id, v])), { maps: { t: bad } }), (e) => e.code === "E_FIELD" && !(e instanceof TypeError));
  }
});
