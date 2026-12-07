/** Bộ chuyển kịch bản Juno → doc M1 và đường nạp JSON của canvas. Không TTS, không render, không mạng. */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { setupApp } from "./helpers.mjs";

const { app, cleanup, dir: tmp } = await setupApp();
after(cleanup);
const { fromJunoScript, shortAuthor, JUNO_PACING, describeJsonError, SCRIPT_TOTAL_MAX } = await import("../modules/canvas/juno-import.mjs");
const { CanvasError, scriptTextOf } = await import("../modules/canvas/doc-builder.mjs");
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

test("fromJunoScript: JSON hỏng báo dòng/cột bằng tiếng Việt; is_archival → scene.archival", () => {
  const e = codeOf(() => fromJunoScript('{\n  "scenes": [\n    {"a": 1,}\n  ]\n}'));
  assert.equal(e?.code, "E_JUNO_JSON");
  assert.match(e.message, /dòng 3/);
  assert.doesNotMatch(e.message, /Unexpected/);
  const d = clone();
  const s = d.scenes.find((x) => x.image);
  if (s) {
    s.image.is_archival = true;
    const { doc } = fromJunoScript(d);
    assert.ok(doc.scenes.some((x) => x.archival === true));
  }
});

test("fromJunoScript: file_url ngoài host Wikimedia → E_JUNO_FIELD ngay lúc nạp (J1)", () => {
  const d = clone();
  d.scenes[0].image.file_url = "https://example.com/a.jpg";
  const e = codeOf(() => fromJunoScript(d));
  assert.equal(e?.code, "E_JUNO_FIELD");
  assert.match(e.details.join("\n"), /scenes\[0\]\.image\.file_url/);
  d.scenes[0].image.file_url = "http://upload.wikimedia.org/a.jpg";
  assert.equal(codeOf(() => fromJunoScript(d))?.code, "E_JUNO_FIELD");
});

test("fromJunoScript: tổng ký tự quá trần → 400 E_SCRIPT_LONG sớm (m2); tác giả dài được cắt sơ bộ (m1)", () => {
  const big = clone();
  big.scenes.forEach((s) => { s.narration = "a ".repeat(2500); });
  while (big.scenes.length < 40) big.scenes.push(structuredClone(big.scenes[0]));
  const e = codeOf(() => fromJunoScript(big));
  assert.equal(e?.code, "E_SCRIPT_LONG");
  assert.equal(e.status ?? e.statusCode, 400);
  const d = clone();
  d.scenes[0].image.author = "Nguyen ".repeat(70).trim();
  const t0 = Date.now();
  const { doc } = fromJunoScript(d);
  assert.ok(Date.now() - t0 < 1500);
  assert.ok([...doc.scenes[0].credit.author].length <= 201);
});

test("POST /projects/import: body > 1 MB → 413 E_JUNO_BIG tiếng Việt (J2); source.json là bản chuẩn hoá (J5); mỗi lần chạy job id mới", async () => {
  const huge = await j("POST", "/api/canvas/projects/import", { json: "x".repeat(1_100_000) });
  assert.equal(huge.status, 413);
  assert.equal(huge.body.code, "E_JUNO_BIG");
  assert.match(huge.body.error, /quá lớn/);
  const d = clone();
  d.truong_la = "xoá tôi"; d.scenes[0].rac = 1; d.scenes[0].image.rac = 2; d.title = `  ${d.title}  `;
  const r = await j("POST", "/api/canvas/projects/import", { json: d });
  assert.equal(r.status, 200);
  const src = readSource(r.body.project.id);
  assert.equal(src.truong_la, undefined);
  assert.equal(src.scenes[0].rac, undefined);
  assert.equal(src.scenes[0].image.rac, undefined);
  assert.equal(src.title, d.title.trim());
  assert.equal(fromJunoScript(src).doc.scenes.length, d.scenes.length);
});

// ───── Vòng 3 ─────

test("N2: JSON bị cụt hoặc có ký tự lạ luôn báo dòng/cột, không lộ chữ tiếng Anh của V8", () => {
  const cases = [
    ['{\n  "title": "x",\n  "scenes": [\n    {"narration": "a"', /bị cụt.*dòng 4/],            // cụt giữa chừng: "Unexpected end of JSON input"
    ['{\n  "title": "abc', /bị cụt.*dòng 2/],                                                    // chuỗi chưa đóng
    ['{\n  "title": "x",\n  "scenes": tru\n}', /Lỗi ở dòng 3, cột \d+/],                       // token lạ: V8 không nêu vị trí
    ['{\n  "a": 1\n}\n}', /Lỗi ở dòng 4, cột 1/],                                              // thừa ký tự sau JSON
    ['{"a": 1,\n', /bị cụt.*dòng 2/],                                                           // dấu phẩy cuối rồi hết tệp
  ];
  for (const [src, re] of cases) {
    const e = codeOf(() => fromJunoScript(src));
    assert.equal(e?.code, "E_JUNO_JSON", src);
    assert.match(e.message, re, src);
    assert.match(e.message, /dòng \d+, cột \d+/, src);
    assert.doesNotMatch(e.message, /Unexpected|Expected|JSON input|token/i, src);
  }
  assert.equal(describeJsonError("{", new SyntaxError("Unexpected end of JSON input")), "Tệp JSON bị cụt ở dòng 1, cột 2.");
});

test("m1: 40 cảnh × tác giả 500 ký tự nạp dưới 300 ms (đo tốt nhất trong 3 lần)", () => {
  const d = clone(), base = d.scenes[0];
  base.image.author = "Nguyễn Văn Ấn Đặng Thị Hương ".repeat(40).slice(0, 500);
  base.image.is_archival = true;
  d.scenes = Array.from({ length: 40 }, (_, i) => ({ ...structuredClone(base), on_screen_text: `Tiêu đề ${i}` }));
  const times = [];
  for (let k = 0; k < 3; k++) { const t0 = performance.now(); const r = fromJunoScript(d); times.push(performance.now() - t0); assert.equal(r.warnings.length, 40); }
  assert.ok(Math.min(...times) < 300, `chậm: ${times.map(Math.round)} ms`);
});

test("m1: rút gọn tác giả cho kết quả như đo cả lớp phủ (không đổi hành vi, chỉ nhanh hơn)", async () => {
  const d = clone();
  d.scenes[0].image.author = "Nguyễn Văn Ấn ".repeat(30).trim();
  const { doc, warnings } = fromJunoScript(d);
  const a = doc.scenes[0].credit.author;
  assert.ok(a.endsWith("…") && warnings.some((w) => w.includes("scenes[0].image.author")));
  const { genericLayer } = await import("../../packages/politics-daily/src/media/cards.mjs");
  const { creditTextOf } = await import("../../packages/politics-daily/src/video/overlay-generic.mjs");
  const longErr = (author) => genericLayer({ creditText: creditTextOf({ type: "image", credit: { ...doc.scenes[0].credit, author } }), label: null, caption: null }).errors.some((e) => e.code === "E_CREDIT_LONG");
  const n = [...a].length - 1, cut = (k) => `${[...d.scenes[0].image.author].slice(0, k).join("").trimEnd()}…`;
  assert.equal(longErr(a), false, "bản rút gọn phải vừa theo chính bước dựng");
  assert.equal(longErr(cut(n + 1)), true, "dài thêm 1 ký tự thì tràn: đã là bản dài nhất còn vừa");
});

test("N3: sát trần 200 000 ký tự — kiểm lúc nạp khớp độ dài script.txt thật; vượt 1 ký tự thì 400 ngay, không phải 413 ở bước ghi", async () => {
  const mk = (total) => {
    const d = clone(), base = d.scenes[0];
    d.title = "T";
    d.scenes = Array.from({ length: 40 }, (_, i) => ({ ...structuredClone(base), on_screen_text: `Tiêu đề ${i}` }));
    const fixed = scriptTextOf("T", Array(40).fill("")).length; // phần cố định: "# T\n\n" + 39 × "\n\n" + "\n"
    let rest = total - fixed; // tổng độ dài các đoạn lời cần có; mỗi đoạn 2…5000 ký tự
    d.scenes.forEach((s, i) => { const n = Math.min(5000, rest - 2 * (39 - i)); s.narration = `${"a".repeat(n - 1)}.`; rest -= n; });
    return d;
  };
  const ok = mk(SCRIPT_TOTAL_MAX);
  assert.equal(scriptTextOf(ok.title, ok.scenes.map((s) => s.narration)).length, SCRIPT_TOTAL_MAX);
  const r = await j("POST", "/api/canvas/projects/import", { json: ok });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(readFileSync(path.join(projectDir(r.body.project.id), "input", "script.txt"), "utf8").length, SCRIPT_TOTAL_MAX);
  ok.scenes[39].narration += "b"; // +1 ký tự
  const over = await j("POST", "/api/canvas/projects/import", { json: ok });
  assert.equal(over.status, 400, JSON.stringify(over.body));
  assert.equal(over.body.code, "E_SCRIPT_LONG");
  // khoảng trắng đầu/cuối được trim ở cả hai bước: không làm lệch phép đếm
  const pad = mk(SCRIPT_TOTAL_MAX); pad.scenes[39].narration = `   ${pad.scenes[39].narration}   `; pad.title = "  T  ";
  assert.equal((await j("POST", "/api/canvas/projects/import", { json: pad })).status, 200);
});

test("R4: JSON rỗng/chỉ khoảng trắng dùng cùng câu 'Tệp JSON trống' với giao diện, không báo 'bị cụt'", () => {
  for (const raw of ["", "  \n\t "]) {
    assert.equal(describeJsonError(raw, new SyntaxError("Unexpected end of JSON input")), "Tệp JSON trống. Hãy chọn tệp kịch bản Juno.");
    assert.throws(() => fromJunoScript(raw), (e) => e.code === "E_JUNO_JSON" && /Tệp JSON trống/.test(e.message));
  }
});

// ── Juno v2.2 ↔ PR #18: bí danh, thứ tự ưu tiên, tệp thật ───────────────────────────────
const { canonicalJuno, normalizeJuno, KIND_LABEL, JUNO_LIMITS } = await import("../modules/canvas/juno-import.mjs");
const V22 = "/tmp/juno-ban-tin/kich-ban-ban-tin-v2.2.json";
const withImg = (patch, extra = {}) => { const r = clone(); Object.assign(r.scenes[0].image, patch); Object.assign(r, extra); return r; };

test("v2.2: image.kind → nhãn; label thắng kind; kind lạ bị bỏ qua", () => {
  assert.equal(KIND_LABEL.event, "ẢNH SỰ KIỆN"); assert.equal(KIND_LABEL.archive, "ẢNH TƯ LIỆU");
  assert.equal(fromJunoScript(withImg({ kind: "event" })).doc.scenes[0].credit.label, "ẢNH SỰ KIỆN");
  const a = fromJunoScript(withImg({ kind: "archive" })).doc.scenes[0];
  assert.equal(a.credit.label, "ẢNH TƯ LIỆU"); assert.equal(a.archival, true);
  assert.equal(fromJunoScript(withImg({ kind: "event", label: "Ảnh vệ tinh" })).doc.scenes[0].credit.label.toUpperCase(), "ẢNH VỆ TINH");
  assert.doesNotThrow(() => fromJunoScript(withImg({ kind: "khác" })));
});

test("v2.2: credit_text > caption; caption thay thế khi không có credit_text", () => {
  const c1 = fromJunoScript(withImg({ caption: "Nguồn: Cap" })).doc.scenes[0].credit.credit_text;
  assert.equal(c1, "Nguồn: Cap");
  const c2 = fromJunoScript(withImg({ caption: "Nguồn: Cap", credit_text: "Nguồn: CT" })).doc.scenes[0].credit.credit_text;
  assert.equal(c2, "Nguồn: CT");
});

test("v2.2: narration_tts → tts_text; tts_text thắng; phụ đề vẫn từ narration", () => {
  const r = clone(); r.scenes[0].narration_tts = "đọc khác.";
  const c = canonicalJuno(r); assert.equal(c.scenes[0].tts_text, "đọc khác.");
  r.scenes[0].tts_text = "tts thắng."; assert.equal(canonicalJuno(r).scenes[0].tts_text, "tts thắng.");
  assert.equal(normalizeJuno(r).scenes[0].narration, RAWJ.scenes[0].narration);
  assert.equal(canonicalJuno(clone()).scenes[1].tts_text, undefined);
});
const RAWJ = JSON.parse(RAW);

test("v2.2: pronunciation_guide gộp vào pronunciations, pronunciations thắng; giới hạn tính trên kết quả gộp", () => {
  const r = clone(); r.pronunciation_guide = [{ text: "A", say_as: "a1" }, { text: "B", say_as: "b1" }]; r.pronunciations = { B: "b2" };
  assert.deepEqual(canonicalJuno(r).pronunciations, { A: "a1", B: "b2" });
  assert.deepEqual(normalizeJuno(r).pronunciations, { A: "a1", B: "b2" });
  const big = clone(); big.pronunciation_guide = Array.from({ length: JUNO_LIMITS.pronunciations + 1 }, (_, i) => ({ text: `k${i}`, say_as: "x" }));
  assert.equal(codeOf(() => fromJunoScript(big))?.code, "E_JUNO_FIELD");
  const bad = clone(); bad.pronunciation_guide = "x"; assert.equal(codeOf(() => fromJunoScript(bad))?.code, "E_JUNO_FIELD");
});

test("v2.2: trường lạ bị bỏ, không lỗi", () => {
  const r = clone(); r.truong_la = 1; r.scenes[0].la = 2; r.scenes[0].image.la = 3;
  const n = normalizeJuno(r);
  assert.ok(!("truong_la" in n) && !("la" in n.scenes[0]) && !("la" in n.scenes[0].image));
  assert.doesNotThrow(() => fromJunoScript(r));
});

test("v2.1 (không có trường v2.2) giữ nguyên kết quả", () => {
  assert.deepEqual(fromJunoScript(RAW).doc, EXPECTED);
  const v21 = "/tmp/juno-ban-tin/kich-ban-ban-tin-v2.1.json";
  if (existsSync(v21)) assert.doesNotThrow(() => fromJunoScript(readFileSync(v21, "utf8")));
});

test("tệp thật v2.2 nạp không lỗi", { skip: !existsSync(V22) }, () => {
  const { doc } = fromJunoScript(readFileSync(V22, "utf8"));
  assert.ok(doc.scenes.length > 0 && doc.scenes.every((s) => s.type === "image"));
});

// ── PR follow-up v2.2: tên trường trong lỗi ghi công quá dài, image.kind lạ ─────────────
const LONG = "Nguồn rất dài ".repeat(30);
const detailsOf = (raw) => codeOf(() => fromJunoScript(raw))?.details ?? [];

test("ghi công quá dài: lỗi gọi đúng tên trường (credit_text / caption / visual_note / license)", () => {
  const d1 = detailsOf(withImg({ credit_text: LONG }));
  assert.ok(d1.some((x) => x.startsWith("scenes[0].image.credit_text:") && /px/.test(x)), d1.join("\n")); assert.ok(!d1.some((x) => x.includes("image.license")));
  const d2 = detailsOf(withImg({ caption: LONG }));
  assert.ok(d2.some((x) => x.startsWith("scenes[0].image.caption:")), d2.join("\n")); assert.ok(!d2.some((x) => x.includes("image.credit_text") || x.includes("image.license")));
  const r = clone(); r.scenes[0].visual_note = `Ảnh sự kiện. Ghi trên màn hình: ${"Nguồn dài ".repeat(20)}.`; delete r.scenes[0].image.credit_text;
  assert.ok(detailsOf(r).some((x) => x.startsWith("scenes[0].visual_note")));
  const d4 = detailsOf(withImg({ license: "Giấy phép ".repeat(40) }));
  assert.ok(d4.some((x) => x.startsWith("scenes[0].image.license:")), d4.join("\n")); // không có credit_text: vẫn là license
});

test("image.kind lạ → cảnh báo nêu vị trí và giá trị, không lỗi; kind hợp lệ hoặc vắng → không cảnh báo", () => {
  const w = fromJunoScript(withImg({ kind: "other" })).warnings;
  assert.ok(w.some((x) => x.startsWith("scenes[0].image.kind:") && x.includes('"other"')), w.join("\n"));
  assert.ok(!fromJunoScript(withImg({ kind: "event" })).warnings.some((x) => x.includes("image.kind")));
  assert.ok(!fromJunoScript(RAW).warnings.some((x) => x.includes("image.kind")));
  assert.ok(fromJunoScript(withImg({ kind: 5 })).warnings.some((x) => x.includes("image.kind"))); // sai kiểu cũng chỉ cảnh báo
});

// ───── T4 (N10): một nguồn json-locate.mjs, 6 literal cụt ─────
test("N10: 6 literal cụt qua API báo đúng câu 'Tệp JSON bị cụt ở dòng X, cột Y' (X, Y = cuối tệp), 400 E_JUNO_JSON", async () => {
  const cases = [["nul", 4], ["tru", 4], ["fals", 5], ["-", 2], ["1e", 3], ['"\\u00', 6]];
  for (const [raw, col] of cases) {
    const r = await j("POST", "/api/canvas/projects/import", { json: raw });
    assert.equal(r.status, 400, raw); assert.equal(r.body.code, "E_JUNO_JSON", raw);
    assert.equal(r.body.error, `Tệp JSON bị cụt ở dòng 1, cột ${col}.`, raw);
    assert.equal(describeJsonError(raw, codeOf(() => JSON.parse(raw)) ?? new Error("x")), r.body.error, `${raw}: server = hàm dùng chung`);
  }
});

test("N10: JSON hợp lệ (null, true, -1, 1e5) không bị báo 'cụt'; lỗi nếu có là lỗi cấu trúc", async () => {
  for (const raw of ["null", "true", "-1", "1e5"]) {
    const r = await j("POST", "/api/canvas/projects/import", { json: raw });
    assert.doesNotMatch(String(r.body.error), /bị cụt|không phải JSON hợp lệ/, raw);
  }
});

test("T6/TC-5.01b: tệp có \\n cuối báo lỗi ở dòng kế, cột 1; tệp rỗng báo 'trống'", () => {
  for (const [raw, line] of [['{"a":1,\n', 2], ["nul\n", 2], ['{"a":1,\n\n', 3]]) {
    const e = codeOf(() => fromJunoScript(raw));
    assert.equal(e.message, `Tệp JSON bị cụt ở dòng ${line}, cột 1.`, JSON.stringify(raw));
  }
  assert.equal(describeJsonError("  \n", new SyntaxError("Unexpected end of JSON input")), "Tệp JSON trống. Hãy chọn tệp kịch bản Juno.");
});

test("N10: giao diện và server dùng CHUNG json-locate.mjs: route trả đúng tệp, ui/juno-import.js không còn bản chép thuật toán", async () => {
  const src = readFileSync(new URL("../modules/canvas/json-locate.mjs", import.meta.url), "utf8");
  const res = await app.inject({ method: "GET", url: "/canvas/json-locate.mjs" });
  assert.equal(res.statusCode, 200); assert.match(res.headers["content-type"], /javascript/); assert.equal(res.body, src);
  const ui = readFileSync(new URL("../modules/canvas/ui/juno-import.js", import.meta.url), "utf8"), srv = readFileSync(new URL("../modules/canvas/juno-import.mjs", import.meta.url), "utf8");
  assert.match(ui, /import\('\.\/json-locate\.mjs'\)/); assert.match(srv, /from "\.\/json-locate\.mjs"/);
  for (const [name, code] of [["ui", ui], ["server", srv]]) assert.doesNotMatch(code, /end of JSON input|Unterminated string|INCOMPLETE_RE|const lineCol|bad=n=>/, `${name} còn bản chép logic`);
});

// Thông báo thật của Firefox (headless, 07/12/2026), bỏ tiền tố "JSON.parse: " và đuôi " of the JSON data": [đầu vào, thông báo, dòng, cột].
const FIREFOX = [
  ["nul", "unexpected keyword", 1, 1], ["tru", "unexpected keyword", 1, 1], ["fals", "unexpected keyword", 1, 1],
  ["-", "no number after minus sign", 1, 2], ["1e", "missing digits after exponent indicator", 1, 3], ['"\\u00', "bad Unicode escape", 1, 6],
  ['"ab', "unterminated string", 1, 4], ['{"a":1,', "end of data when property name was expected", 1, 8], ['{"a":1,\n', "end of data when property name was expected", 2, 1],
  ["nul\n", "unexpected keyword", 1, 1], ["[1,2", "end of data when ',' or ']' was expected", 1, 5], ['{\n"a":1,\n}', "expected double-quoted property name", 3, 1],
  ['{"a" 1}', "expected ':' after property name in object", 1, 6], ['{"a":x}', "unexpected character", 1, 6], ['{"a":1}x', "unexpected non-whitespace character after JSON data", 1, 8],
  ["[nul]", "unexpected keyword", 1, 2], ['{"a":nul', "unexpected keyword", 1, 6], ['{"a":-', "no number after minus sign", 1, 7], ["[1e", "missing digits after exponent indicator", 1, 4],
  ['{"a":"\\u00', "bad Unicode escape", 1, 11], ['{"a":tru\n', "unexpected keyword", 1, 6], ["{", "end of data while reading object contents", 1, 2], ["[", "unexpected end of data", 1, 2],
  ['{"a', "unterminated string", 1, 4], ['{"a"', "end of data after property name when ':' was expected", 1, 5], ['{"a":', "unexpected end of data", 1, 6],
  ["01", "unexpected non-whitespace character after JSON data", 1, 2], ["1.", "missing digits after decimal point", 1, 3], ["[1,]", "unexpected character", 1, 4], ['{"a":nulx}', "unexpected keyword", 1, 6],
];
const v8Error = (text) => { try { JSON.parse(text); } catch (e) { return e; } throw new Error(`JSON hợp lệ: ${text}`); };

test("M1: thông báo kiểu Firefox: tệp cụt trùng câu với V8, lỗi giữa tệp giữ dòng/cột Firefox báo", async () => {
  const { describeJsonError } = await import("../modules/canvas/json-locate.mjs");
  for (const [text, msg, line, column] of FIREFOX) {
    const got = describeJsonError(text, { message: `JSON.parse: ${msg} at line ${line} column ${column} of the JSON data` });
    const v8 = describeJsonError(text, v8Error(text));
    assert.equal(got, v8.includes("bị cụt") ? v8 : `Tệp không phải JSON hợp lệ. Lỗi ở dòng ${line}, cột ${column}.`, `${JSON.stringify(text)} (${msg})`);
  }
});

test("M1: Firefox với CRLF giữ đúng dòng/cột; Safari 'Unexpected EOF' là tệp cụt", async () => {
  const { describeJsonError } = await import("../modules/canvas/json-locate.mjs");
  assert.equal(describeJsonError('{\r\n"a":x}', { message: "JSON.parse: unexpected character at line 2 column 5 of the JSON data" }), "Tệp không phải JSON hợp lệ. Lỗi ở dòng 2, cột 5.");
  assert.equal(describeJsonError("[1,2", { message: "JSON Parse error: Unexpected EOF" }), "Tệp JSON bị cụt ở dòng 1, cột 5.");
});
