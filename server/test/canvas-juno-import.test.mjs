/** Bộ chuyển kịch bản Juno → doc M1 và đường nạp JSON của canvas. Không TTS, không render, không mạng. */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { setupApp } from "./helpers.mjs";

const { app, cleanup, dir: tmp } = await setupApp();
after(cleanup);
const { fromJunoScript, shortAuthor, JUNO_PACING } = await import("../modules/canvas/juno-import.mjs");
const { CanvasError } = await import("../modules/canvas/doc-builder.mjs");
const { projectDir, readSource } = await import("../modules/canvas/repo.mjs");
const { validateScenes } = await import("../../packages/politics-daily/src/video/validate.mjs");
const { normalizeInput } = await import("../../packages/politics-daily/src/script-video/input.mjs");

const fx = (n) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");
const RAW = fx("juno-kich-ban-mau-draft.json"), EXPECTED = JSON.parse(fx("juno-kich-ban-mau-adapted.json"));
const j = async (method, url, payload) => { const r = await app.inject({ method, url, payload }); return { status: r.statusCode, body: r.json() }; };
const clone = () => JSON.parse(RAW);
const codeOf = (fn) => { try { fn(); } catch (e) { return e; } return null; };

test("fromJunoScript: ra đúng tệp mẫu đã đối chiếu (id s01…, type image, duration_sec null → meta)", () => {
  const { doc, sentences } = fromJunoScript(RAW);
  assert.deepEqual(doc, EXPECTED);
  assert.deepEqual(doc.scenes.map((s) => s.id), ["s01", "s02", "s03", "s04", "s05", "s06"]);
  assert.ok(doc.scenes.every((s) => s.type === "image" && s.duration_sec === null && typeof s.meta.juno_duration_sec === "number"));
  assert.ok(sentences.length > doc.scenes.length && sentences[0].id === "s01#0");
});

test("fromJunoScript: bỏ phần ngoặc đơn của tác giả trên hình (s03), tên đầy đủ giữ ở meta", () => {
  const s3 = fromJunoScript(RAW).doc.scenes[2];
  assert.equal(s3.credit.author, "Dan Hadani");
  assert.equal(s3.meta.author_full, "Dan Hadani (Dan Hadani collection, National Library of Israel)");
  assert.equal(shortAuthor("A (b) C  (d)"), "A C");
  assert.equal(shortAuthor("(chỉ ngoặc)"), "(chỉ ngoặc)"); // không để tên rỗng
});

test("fromJunoScript: ảnh PD có license_url null thì bỏ khoá; nhận cả chuỗi JSON", () => {
  const raw = clone(); raw.scenes[0].image.license_url = null; raw.scenes[0].image.license = "Public domain";
  const { doc } = fromJunoScript(JSON.stringify(raw));
  assert.ok(!("license_url" in doc.scenes[0].credit));
  assert.equal(doc.scenes[0].credit.license, "Public domain");
});

test("fromJunoScript: thiếu trường → E_JUNO_FIELD kèm vị trí; JSON hỏng → E_JUNO_JSON", () => {
  const raw = clone(); delete raw.scenes[1].narration; delete raw.scenes[2].image.file_url; raw.scenes[3].image = null;
  const e = codeOf(() => fromJunoScript(raw));
  assert.ok(e instanceof CanvasError && e.code === "E_JUNO_FIELD" && e.statusCode === 400);
  assert.ok(e.details.includes("scenes[1].narration: thiếu hoặc rỗng"));
  assert.ok(e.details.some((d) => d.startsWith("scenes[2].image.file_url")));
  assert.ok(e.details.some((d) => d.startsWith("scenes[3].image")));
  for (const bad of [{}, { title: "x", scenes: [] }, [], null, 5]) assert.equal(codeOf(() => fromJunoScript(bad))?.code, "E_JUNO_FIELD");
  assert.equal(codeOf(() => fromJunoScript("{không phải json"))?.code, "E_JUNO_JSON");
});

test("doc sau chuyển đổi qua luật kiểm của M1 (schema, nguồn ảnh, credit) không còn lỗi; pacing 45 s được M1 nhận", async () => {
  const { doc } = fromJunoScript(RAW);
  const full = { schema: "openreup.scenes/1", aspect: "16:9", voice: "vi-VN-HoaiMyNeural", ...doc };
  const r = validateScenes(full, { allowedDirs: [tmp], pacing: { minSec: JUNO_PACING.min_sec, maxSec: JUNO_PACING.max_sec } });
  assert.deepEqual(r.errors, []);
  const { opts } = await normalizeInput({ doc: full, aspect: "16:9", pacing: JUNO_PACING, job_id: "t1" }, { allowedDirs: [tmp] });
  assert.equal(opts.pacing.maxSec, 45);
  // đối chứng: JSON thô chưa chuyển bị M1 từ chối
  const rawErrs = validateScenes({ ...clone(), schema: "openreup.scenes/1", aspect: "16:9", kind: "video" }, { allowedDirs: [tmp] }).errors.map((e) => e.code);
  assert.ok(rawErrs.includes("E_SCENE_ID") && rawErrs.includes("E_FIELD"), rawErrs.join());
});

test("API import: tạo dự án MỚI, không ghi đè dự án đang mở; lỗi không tạo thư mục", async () => {
  const open = (await j("POST", "/api/canvas/projects", { name: "Đang mở" })).body.project.id;
  await j("PUT", `/api/canvas/projects/${open}/script`, { text: "# Giữ nguyên\n\nĐoạn chữ cũ." });
  const before = (await j("GET", "/api/canvas/projects")).body.projects.length;

  const bad = await j("POST", "/api/canvas/projects/import", { json: { title: "x", scenes: [{}] } });
  assert.equal(bad.status, 400); assert.equal(bad.body.code, "E_JUNO_FIELD"); assert.ok(bad.body.details.length >= 3);
  assert.equal((await j("POST", "/api/canvas/projects/import", { json: "{hỏng" })).body.code, "E_JUNO_JSON");
  assert.equal((await j("GET", "/api/canvas/projects")).body.projects.length, before, "lỗi kiểm không được để lại dự án");
  assert.equal((await j("POST", `/api/canvas/projects/${open}/import`, { json: clone() })).status, 404, "route ghi đè dự án cũ đã bỏ");

  const ok = await j("POST", "/api/canvas/projects/import", { json: clone() });
  assert.equal(ok.status, 200); assert.equal(ok.body.source, true);
  const id = ok.body.project.id;
  assert.notEqual(id, open);
  assert.deepEqual(ok.body.warnings, []);
  assert.equal((await j("GET", "/api/canvas/projects")).body.projects.length, before + 1);
  const old = (await j("GET", `/api/canvas/projects/${open}`)).body;
  assert.equal(old.source, false); assert.ok(old.script.includes("Đoạn chữ cũ."), "dự án đang mở nguyên vẹn");
  assert.ok(ok.body.script.startsWith("# Bản tin quốc tế"));
  assert.equal(readSource(id).scenes.length, 6);
  assert.equal(ok.body.source_images, 6, "node Ảnh/nguồn đếm ảnh theo link JSON");
  assert.equal(old.source_images, 0);
  assert.equal((await j("PUT", `/api/canvas/projects/${id}/script`, { text: "x" })).body.code, "E_SOURCE_LOCKED");

  const { default: script } = await import("../modules/canvas/nodes/script.mjs");
  const { default: assets } = await import("../modules/canvas/nodes/assets.mjs");
  const { default: render } = await import("../modules/canvas/nodes/render.mjs");
  const dir = projectDir(id), project = (await j("GET", `/api/canvas/projects/${id}`)).body.project;
  const rs = script.run({ dir, project, script: "" });
  assert.equal(rs.detail.source, "juno");
  assert.equal(JSON.parse(readFileSync(path.join(dir, "input", "sentences.json"), "utf8")).length, rs.detail.sentences);
  assets.run({ dir, project, script: "" });
  const doc = JSON.parse(readFileSync(path.join(dir, "input", "doc.json"), "utf8"));
  assert.equal(doc.schema, "openreup.scenes/1");
  assert.ok(doc.scenes.every((s) => /^https:\/\/upload\.wikimedia\.org\//.test(s.image) && s.credit.license !== "tự tạo" && s.credit.author));
  assert.equal(doc.scenes[2].credit.author, "Dan Hadani");
  let m1;
  render.spawn({ dir, project, runId: "rtest" }).prepare({ writeFileSync: (_f, s) => { m1 = JSON.parse(s); } });
  assert.deepEqual(m1.pacing, { min_sec: 3, max_sec: 45 });
  assert.equal(m1.job_id, "rtest");

  // Start không đòi ảnh cục bộ khi đã có JSON; node script chạy được qua API
  const run = await j("POST", `/api/canvas/projects/${id}/run`, { from: "script", to: "script" });
  assert.equal(run.status, 200);
  assert.ok(existsSync(path.join(dir, "input", "sentences.json")));
});

test("dự án chữ thường không đổi: render không truyền pacing, ảnh vẫn bắt buộc", async () => {
  const id = (await j("POST", "/api/canvas/projects", { name: "Thường" })).body.project.id;
  const { default: render } = await import("../modules/canvas/nodes/render.mjs");
  let m1;
  render.spawn({ dir: projectDir(id), project: { id, settings: { rate: "+0%" } }, runId: "r1" }).prepare({ writeFileSync: (_f, s) => { m1 = JSON.parse(s); } });
  assert.ok(!("pacing" in m1));
  assert.equal((await j("POST", `/api/canvas/projects/${id}/run`, {})).body.code, "E_NO_IMAGES");
});

test("P1-1: báo TẤT CẢ cảnh vi phạm quy tắc bước dựng trong một lần (tiêu đề > 40, ghi công > 1728 px)", () => {
  const d = clone();
  d.scenes[1].on_screen_text = "Tiêu đề cảnh này dài hơn bốn mươi ký tự rất nhiều lần";
  d.scenes[3].on_screen_text = "Một tiêu đề khác cũng quá dài, vượt xa bốn mươi";
  d.scenes[4].image.license = "Giấy phép ".repeat(40); // dài đến mức bỏ cả tác giả vẫn không vừa
  let err;
  try { fromJunoScript(d); } catch (e) { err = e; }
  assert.ok(err instanceof CanvasError); assert.equal(err.code, "E_JUNO_FIELD");
  const t = err.details.join("\n");
  assert.match(t, /scenes\[1\]\.on_screen_text: .*\d+ ký tự, tối đa 40/);
  assert.match(t, /scenes\[3\]\.on_screen_text/);
  assert.match(t, /scenes\[4\]\.image\.license: ghi công rộng \d+ px > 1728/);
  assert.equal(err.details.length, 3, err.details.join(" | "));
  // đúng số 40 của bước dựng: 40 ký tự qua, 41 không
  const ok40 = clone(); ok40.scenes[0].on_screen_text = "i".repeat(40); assert.doesNotThrow(() => fromJunoScript(ok40));
  const bad41 = clone(); bad41.scenes[0].on_screen_text = "i".repeat(41); assert.throws(() => fromJunoScript(bad41), { code: "E_JUNO_FIELD" });
});

test("P1-1: ghi công quá rộng thì tự rút gọn tác giả + cảnh báo; kết quả qua validateScenes/M1", async () => {
  const d = clone();
  d.scenes[2].image.author = "Nguyễn Văn Tác Giả Có Một Cái Tên Rất Rất Rất Dài ".repeat(6).trim();
  const r = fromJunoScript(d);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /scenes\[2\]\.image\.author: ghi công rộng \d+ px > 1728 px, đã rút gọn/);
  const a = r.doc.scenes[2].credit.author;
  assert.ok(a.endsWith("…") && a.length < d.scenes[2].image.author.length);
  // doc dựng lại đúng bước M1: không còn E_CREDIT_LONG
  const { planSceneOverlays } = await import("../../packages/politics-daily/src/video/overlay-generic.mjs");
  const full = { schema: "openreup.scenes/1", aspect: "16:9", kind: "video", ...r.doc, scenes: r.doc.scenes.map((s, i) => ({ ...s, tts_sec: 8, meta: { ...s.meta, audio_start: i * 8 } })) };
  assert.deepEqual(planSceneOverlays(full).errors.filter((e) => e.code === "E_CREDIT_LONG"), []);
});

const timed = (fn) => { const t = Date.now(); let err; try { fn(); } catch (e) { err = e; } return { ms: Date.now() - t, err }; };

test("B1: 4500 cảnh trả E_SCRIPT_LONG dưới 1 s (kiểm giới hạn trước kiểm tốn thời gian)", () => {
  const d = clone(); const s = d.scenes[0]; d.scenes = Array.from({ length: 4500 }, () => structuredClone(s));
  const { ms, err } = timed(() => fromJunoScript(d));
  assert.equal(err?.code, "E_SCRIPT_LONG"); assert.ok(ms < 1000, `mất ${ms} ms`);
});

test("B2: tác giả 60k khoảng trắng + ngoặc, hoặc 60k '(' không đóng, xử lý dưới 1 s; chuỗi quá dài bị E_JUNO_FIELD", () => {
  assert.equal(shortAuthor("Ann (x)"), "Ann");
  assert.equal(shortAuthor("A (x)B"), "AB");
  assert.equal(shortAuthor("A ((x) y"), "A y");
  assert.equal(shortAuthor("A (open"), "A (open");
  for (const author of [" ".repeat(60000) + "(", "(".repeat(60000), " ".repeat(60000) + "(x)"]) {
    assert.ok(timed(() => shortAuthor(author)).ms < 1000);
    const d = clone(); d.scenes[0].image.author = author;
    const { ms, err } = timed(() => fromJunoScript(d));
    assert.equal(err?.code, "E_JUNO_FIELD"); assert.ok(ms < 1000, `mất ${ms} ms`);
    assert.ok(err.details.some((x) => x.startsWith("scenes[0].image.author: dài")));
  }
});

test("M3: title quá dài bị E_JUNO_FIELD", () => {
  const d = clone(); d.title = "t".repeat(201);
  assert.throws(() => fromJunoScript(d), (e) => e.code === "E_JUNO_FIELD" && e.details.some((x) => x.startsWith("title:")));
});

test("fromJunoScript: nhãn ảnh theo từng cảnh (image.label > tiền tố visual_note > mặc định) và credit_text", () => {
  const raw = clone();
  raw.scenes[0].visual_note = "Ảnh sự kiện: cuộc họp"; delete raw.scenes[0].image.label;
  raw.scenes[1].image.label = "ảnh vệ tinh"; raw.scenes[1].image.credit_text = "Ảnh: Maxar · CC BY 4.0";
  raw.scenes[2].visual_note = "Chân dung"; delete raw.scenes[2].image.label;
  const { doc } = fromJunoScript(raw);
  assert.equal(doc.scenes[0].credit.label, "ẢNH SỰ KIỆN");
  assert.equal(doc.scenes[1].credit.label, "ẢNH VỆ TINH");
  assert.equal(doc.scenes[1].credit.credit_text, "Ảnh: Maxar · CC BY 4.0");
  assert.equal(doc.scenes[2].credit.label, undefined); // mặc định ẢNH TƯ LIỆU áp lúc dựng lớp
  raw.scenes[3].image.label = "x".repeat(31);
  assert.ok(codeOf(() => fromJunoScript(raw)).details.some((d) => d.startsWith("scenes[3].image.label")));
});

test("fromJunoScript: timing mặc định Juno, ghi đè từng khoá, target_sec, speech_rate, tts_text/pronunciations", () => {
  const raw = clone();
  const base = fromJunoScript(raw);
  assert.equal(base.doc.timing.scene_gap_sec, 0.8); assert.equal(base.doc.timing.fade_out_sec, 1); assert.equal(base.speechRate, null);
  assert.equal(base.doc.scenes[1].meta.target_sec, raw.scenes[1].duration_sec);
  raw.timing = { scene_gap_sec: 1.2, speech_rate: "-15%" };
  raw.pronunciations = { Ukraine: "U-crai-na" };
  raw.scenes[0].tts_text = raw.scenes[0].narration.replace(/Bốn/, "4");
  const r = fromJunoScript(raw);
  assert.equal(r.doc.timing.scene_gap_sec, 1.2); assert.equal(r.doc.timing.fade_in_sec, 0.4); assert.equal(r.speechRate, "-15%");
  assert.ok(!("speech_rate" in r.doc.timing));
  assert.ok(r.sentences[0].text.startsWith("4 tin"));
  for (const bad of [{ timing: { scene_gap_sec: -1 } }, { timing: { speech_rate: "nhanh" } }, { pronunciations: { A: "" } }]) assert.equal(codeOf(() => fromJunoScript({ ...clone(), ...bad }))?.code, "E_JUNO_FIELD");
});

test("fromJunoScript: JSON v2.1 (không có trường mới) vẫn nhập được, tải trọng cũ giữ nguyên", () => {
  const { doc } = fromJunoScript(clone());
  assert.ok(doc.scenes.every((s) => !("tts_text" in s)) && !("pronunciations" in doc));
});

test("fromJunoScript: dòng nguồn trên màn hình lấy từ visual_note (cảnh 5) kèm giấy phép; image.credit_text thắng", () => {
  const { doc } = fromJunoScript(clone());
  const raw = clone(); raw.scenes[0].visual_note = "Ảnh tư liệu: A. Ghi trên màn hình: Nguồn: Ủy ban X.";
  assert.equal(fromJunoScript(raw).doc.scenes[0].credit.credit_text, `Nguồn: Ủy ban X · ${raw.scenes[0].image.license}`);
  raw.scenes[0].image.credit_text = "Tự ghi";
  assert.equal(fromJunoScript(raw).doc.scenes[0].credit.credit_text, "Tự ghi");
  assert.equal(doc.scenes[0].credit.credit_text, undefined);
});

test("fromJunoScript: giới hạn speech_rate ±50, duration_sec 0–45, timing/pronunciations đúng kiểu và cỡ", () => {
  const bad = (patch) => codeOf(() => fromJunoScript(Object.assign(clone(), patch)));
  for (const r of ["+999%", "-60%", "+51%", "10%", "abc", 5]) { const e = bad({ timing: { speech_rate: r } }); assert.equal(e?.code, "E_JUNO_FIELD", String(r)); assert.equal(e.details.filter((d) => d.startsWith("timing.speech_rate")).length, 1, "một lỗi, không trùng"); }
  for (const r of ["-50%", "+50%", "-10%"]) assert.equal(fromJunoScript(Object.assign(clone(), { timing: { speech_rate: r } })).speechRate, r);
  for (const t of ["abc", [1], 5]) assert.ok(bad({ timing: t }).details.includes("timing: phải là đối tượng"));
  for (const d of [1e6, -1, 46, Infinity]) { const raw = clone(); raw.scenes[0].duration_sec = d; assert.ok(codeOf(() => fromJunoScript(raw))?.details.some((x) => x.startsWith("scenes[0].duration_sec")), String(d)); }
  const ok = clone(); ok.scenes[0].duration_sec = 45; assert.ok(fromJunoScript(ok));
  const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`k${i}`, "x"]));
  assert.ok(bad({ pronunciations: many }).details.some((d) => d.startsWith("pronunciations:")));
  assert.ok(bad({ pronunciations: { ["k".repeat(61)]: "x" } }).details.some((d) => d.includes("khoá dài")));
  assert.ok(bad({ pronunciations: { a: "y".repeat(121) } }).details.some((d) => d.includes("cách đọc")));
  assert.ok(bad({ pronunciations: [1] }).details.some((d) => d.startsWith("pronunciations:")));
  const raw = clone(); raw.scenes[0].visual_note = "Ảnh minh hoạ, nền mờ"; assert.equal(fromJunoScript(raw).doc.scenes[0].credit.label, "ẢNH MINH HOẠ");
});
