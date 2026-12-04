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

test("doc sau chuyển đổi qua luật kiểm của M1 (schema, nguồn ảnh, credit) không còn lỗi; pacing 30 s được M1 nhận", async () => {
  const { doc } = fromJunoScript(RAW);
  const full = { schema: "openreup.scenes/1", aspect: "16:9", voice: "vi-VN-HoaiMyNeural", ...doc };
  const r = validateScenes(full, { allowedDirs: [tmp], pacing: { minSec: JUNO_PACING.min_sec, maxSec: JUNO_PACING.max_sec } });
  assert.deepEqual(r.errors, []);
  const { opts } = await normalizeInput({ doc: full, aspect: "16:9", pacing: JUNO_PACING, job_id: "t1" }, { allowedDirs: [tmp] });
  assert.equal(opts.pacing.maxSec, 30);
  // đối chứng: JSON thô chưa chuyển bị M1 từ chối
  const rawErrs = validateScenes({ ...clone(), schema: "openreup.scenes/1", aspect: "16:9", kind: "video" }, { allowedDirs: [tmp] }).errors.map((e) => e.code);
  assert.ok(rawErrs.includes("E_SCENE_ID") && rawErrs.includes("E_FIELD"), rawErrs.join());
});

test("API import + node: ghi source.json, script/assets/render dùng dữ liệu Juno", async () => {
  const id = (await j("POST", "/api/canvas/projects", { name: "Juno" })).body.project.id;
  assert.equal((await j("GET", `/api/canvas/projects/${id}`)).body.source, false);

  const bad = await j("POST", `/api/canvas/projects/${id}/import`, { json: { title: "x", scenes: [{}] } });
  assert.equal(bad.status, 400); assert.equal(bad.body.code, "E_JUNO_FIELD"); assert.ok(bad.body.details.length >= 3);
  assert.equal(readSource(id), null);
  assert.equal((await j("POST", `/api/canvas/projects/${id}/import`, { json: "{hỏng" })).body.code, "E_JUNO_JSON");
  assert.equal((await j("POST", "/api/canvas/projects/khong-co-123/import", { json: clone() })).body.code, "E_PROJECT_NOT_FOUND");

  const ok = await j("POST", `/api/canvas/projects/${id}/import`, { json: clone() });
  assert.equal(ok.status, 200); assert.equal(ok.body.source, true);
  assert.ok(ok.body.script.startsWith("# Bản tin quốc tế"));
  assert.equal(readSource(id).scenes.length, 6);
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
  assert.deepEqual(m1.pacing, { min_sec: 3, max_sec: 30 });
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
