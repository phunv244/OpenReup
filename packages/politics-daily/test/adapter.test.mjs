import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BriefError, loadApprovedBrief, validateVisual } from "../src/adapter/research-brief.mjs";
import { validateSchema } from "../src/adapter/validate.mjs";
import { loadRenderConfig } from "../src/config.mjs";

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const schemaPath = path.join(FIX, "brief.schema.json");
const approved = JSON.parse(await readFile(path.join(FIX, "brief-approved.json"), "utf8")); // bản thật 03/12, approved

/** Ghi biến thể của bản tin vào thư mục tạm rồi nạp qua adapter. */
async function load(mutate, opts = {}) {
  const b = structuredClone(approved);
  mutate?.(b);
  const file = path.join(await mkdtemp(path.join(tmpdir(), "pd-brief-")), "2026-12-03.json");
  await writeFile(file, JSON.stringify(b));
  return loadApprovedBrief({ file, schemaPath, ...opts });
}
const rejectsWith = (p, code, re) => assert.rejects(p, (e) => e instanceof BriefError && e.code === code && (!re || re.test(e.message)));

const visual = { id: "v1", kind: "image", file_url: "https://upload.wikimedia.org/a.jpg", source_page: "https://commons.wikimedia.org/wiki/File:A.jpg", license: "CC BY-SA 4.0", author: "A", depicts: "Quảng trường", match: "place" };

test("bản approved thật 03/12: nạp được, 6 chủ đề xếp theo rank, có sha256", async () => {
  const b = await loadApprovedBrief({ file: path.join(FIX, "brief-approved.json"), date: "2026-12-03", schemaPath });
  assert.equal(b.status, "approved");
  assert.equal(b.topics.length, 6);
  assert.deepEqual(b.topics.map((t) => t.rank), [1, 2, 3, 4, 5, 6]);
  assert.match(b.sha256, /^[0-9a-f]{64}$/);
  assert.ok(b.topics.every((t) => Array.isArray(t.visuals) && t.visuals.length === 0 && t.sources.length >= 2));
});

test("chưa approved (draft, fact_checked, thiếu status) thì báo rõ not_approved", async () => {
  for (const status of ["draft", "fact_checked"]) await rejectsWith(load((b) => { b.verification.status = status; }), "not_approved", new RegExp(status));
  await rejectsWith(load((b) => { delete b.verification; }), "not_approved", /null/);
  await rejectsWith(load((b) => { delete b.verification.approved_at; }), "not_approved", /approved_at/);
});

test("không có tệp hoặc JSON hỏng", async () => {
  await rejectsWith(loadApprovedBrief({ briefDir: "/không/có", date: "2026-12-03", schemaPath }), "not_found", /Chưa có bản tin/);
  const f = path.join(await mkdtemp(path.join(tmpdir(), "pd-brief-")), "x.json");
  await writeFile(f, "{oops");
  await rejectsWith(loadApprovedBrief({ file: f, schemaPath }), "invalid_json");
});

test("sai schema: thiếu trường, sai enum, trường lạ, sai kiểu", async () => {
  await rejectsWith(load((b) => { delete b.topics[0].summary; }), "schema", /topics\[0\]\.summary/);
  await rejectsWith(load((b) => { b.topics[1].facts[0].status = "maybe"; }), "schema", /facts\[0\]\.status/);
  await rejectsWith(load((b) => { b.topics[0].extra = 1; }), "schema", /trường lạ "extra"/);
  await rejectsWith(load((b) => { b.topics[0].rank = "1"; }), "schema", /rank/);
  await rejectsWith(load((b) => { b.topics[0].facts[0] = { ...b.topics[0].facts[0], status: "claimed", attributed_to: undefined }; }), "schema", /attributed_to/);
});

test("lệch ngày, source_ids không tồn tại, thiếu đầu báo thứ hai", async () => {
  await rejectsWith(load(null, { date: "2026-12-04" }), "date_mismatch");
  await rejectsWith(load((b) => { b.topics[0].facts[0].source_ids = ["khong-co"]; }), "refs", /khong-co/);
  await rejectsWith(load((b) => { const t = b.topics[0]; t.sources.forEach((s) => { s.outlet = "Một mình"; }); }), "refs", /≥2 đầu báo/);
});

test("topic.visuals[] tùy chọn: hợp lệ được chuyển qua, sai thì báo visuals", async () => {
  const ok = await load((b) => { b.topics[0].visuals = [visual, { ...visual, id: "v2", kind: "video", trim: { start: 1, end: 6 } }]; });
  assert.deepEqual(ok.topics.find((t) => t.rank === 1).visuals.map((v) => v.id), ["v1", "v2"]);
  await rejectsWith(load((b) => { b.topics[0].visuals = [{ ...visual, license: "" }]; }), "visuals", /license/);
  await rejectsWith(load((b) => { b.topics[0].visuals = [visual, visual]; }), "visuals", /trùng/);
  await rejectsWith(load((b) => { b.topics[0].visuals = "x"; }), "visuals", /mảng/);
});

test("validateVisual: enum, URL, trim chỉ cho video", () => {
  assert.deepEqual(validateVisual(visual, "v"), []);
  assert.match(validateVisual({ ...visual, kind: "gif" }, "v").join(), /kind/);
  assert.match(validateVisual({ ...visual, match: "x" }, "v").join(), /match/);
  assert.match(validateVisual({ ...visual, file_url: "ftp://a/b" }, "v").join(), /file_url/);
  assert.match(validateVisual({ ...visual, trim: { start: 0, end: 3 } }, "v").join(), /chỉ dùng cho kind=video/);
  assert.match(validateVisual({ ...visual, kind: "video", trim: { start: 5, end: 2 } }, "v").join(), /trim/);
});

test("validateSchema: $ref, pattern, maxItems, date-time", () => {
  const schema = { type: "object", required: ["a"], additionalProperties: false, properties: { a: { $ref: "#/$defs/s" }, t: { type: "string", format: "date-time" }, l: { type: "array", maxItems: 1 } }, $defs: { s: { type: "string", pattern: "^[a-z]+$" } } };
  assert.deepEqual(validateSchema({ a: "abc", t: "2026-12-03T10:00:00+07:00", l: [1] }, schema), []);
  const msgs = validateSchema({ a: "A1", t: "hôm qua", l: [1, 2] }, schema).map((e) => `${e.path} ${e.message}`).join("|");
  assert.match(msgs, /\$\.a không khớp mẫu/);
  assert.match(msgs, /\$\.t không đúng định dạng/);
  assert.match(msgs, /\$\.l cần ≤ 1/);
});

// Bản live chỉ chạy trên máy có thư mục Research (CI không có).
const live = await loadRenderConfig();
test("bản live của Research (nếu có và đã approved) qua adapter", { skip: !existsSync(path.join(live.briefDir, "2026-12-03.json")) || !existsSync(live.briefSchemaPath) }, async () => {
  const b = await loadApprovedBrief({ briefDir: live.briefDir, date: "2026-12-03", schemaPath: live.briefSchemaPath });
  assert.equal(b.status, "approved");
});
