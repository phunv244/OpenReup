import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BriefError, loadApprovedBrief, mapVisualAsset, validateVisual } from "../src/adapter/research-brief.mjs";
import { findUnsupportedKeywords, validateSchema } from "../src/adapter/validate.mjs";
import { loadRenderConfig, requireBriefPaths } from "../src/config.mjs";

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const schemaPath = path.join(FIX, "brief.schema.json");
// brief-approved.json: bản v1.0 approved (6 chủ đề) chụp cố định sáng 03/12, vẫn hợp lệ với schema v1.1 (schema_version 1.0 | 1.1).
const approved = JSON.parse(await readFile(path.join(FIX, "brief-approved.json"), "utf8"));
// brief-v11-snapshot.json: bản chụp CỐ ĐỊNH file Research 03/12 lúc 11:24 (schema 1.1, 8 chủ đề, đang `draft`): test tự đặt approved.
// brief.schema.json: bản chụp schema Research v1.1 (11:10). Test không đọc thư mục Research thật (trừ test live, cần POLITICS_DAILY_LIVE=1).
const v11 = JSON.parse(await readFile(path.join(FIX, "brief-v11-snapshot.json"), "utf8"));

/** Ghi biến thể của bản tin vào thư mục tạm rồi nạp qua adapter. `base` mặc định là bản v1.0 approved. */
async function load(mutate, opts = {}, base = approved) {
  const b = structuredClone(base);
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

// ---------- F2: schema Research v1.1 ----------
/** Bản v1.1 đã chụp, đặt approved để nạp được (bản chụp gốc là draft). */
const loadV11 = (mutate, opts) => load((b) => { b.verification.status = "approved"; b.verification.approved_at = "2026-12-03T12:00:00+07:00"; mutate?.(b); }, opts, v11);

test("v1.1: bản chụp draft bị từ chối not_approved; đặt approved thì nạp được 8 chủ đề kèm quotes/analysis/hình đã map", async () => {
  assert.equal(v11.schema_version, "1.1");
  await rejectsWith(load(null, {}, v11), "not_approved", /draft/);
  const b = await loadV11(null, { date: "2026-12-03" });
  assert.equal(b.topics.length, 8);
  for (const t of b.topics) {
    assert.ok(t.sources.length >= 3 && t.quotes.length >= 2 && t.analysis.length >= 1 && t.visuals.length >= 6, t.id);
    assert.ok(t.visuals.every((v) => v.origin === "visual_assets" && ["image", "video"].includes(v.kind) && v.depicts && v.license && v.author));
  }
  const v = b.topics[0].visuals[0];
  assert.equal(v.id, "img-ukraine-russia-strikes-dec2-01");
  assert.equal(v.kind, "image");
  assert.equal(v.match, "context", "ảnh tư liệu (is_archival) → context");
  assert.equal(v.is_archival, true);
  assert.match(v.license_url, /creativecommons/);
});

test("v1.1: thiếu quotes / analysis / visual_assets / read_time_minutes bị từ chối ở schema", async () => {
  for (const key of ["quotes", "analysis", "visual_assets", "read_time_minutes"]) {
    await rejectsWith(loadV11((b) => { delete b.topics[0][key]; }), "schema", new RegExp(`topics\\[0\\]\\.${key}`));
  }
});

test("v1.1: ràng buộc số lượng (≥3 nguồn, ≥2 quotes, 6–12 hình, 6–8 chủ đề) và độ dài/định dạng được thực thi", async () => {
  await rejectsWith(loadV11((b) => { b.topics[0].sources.length = 2; }), "schema", /sources.*≥ 3/);
  await rejectsWith(loadV11((b) => { b.topics[0].quotes.length = 1; }), "schema", /quotes.*≥ 2/);
  await rejectsWith(loadV11((b) => { b.topics[0].visual_assets.length = 5; }), "schema", /visual_assets.*≥ 6/);
  await rejectsWith(loadV11((b) => { b.topics.length = 5; }), "schema", /topics.*≥ 6/);
  await rejectsWith(loadV11((b) => { b.topics[0].title = "x".repeat(121); }), "schema", /dài quá 120/);
  await rejectsWith(loadV11((b) => { b.topics[0].quotes[0].kind = "rumor"; }), "schema", /quotes\[0\]\.kind/);
  await rejectsWith(loadV11((b) => { b.topics[0].visual_assets[0].is_archival = "có"; }), "schema", /is_archival/);
});

test("v1.1: source_ids của quotes/analysis phải có trong sources của chủ đề", async () => {
  await rejectsWith(loadV11((b) => { b.topics[0].quotes[0].source_ids = ["khong-co"]; }), "refs", /quotes\[0\].*khong-co/);
  await rejectsWith(loadV11((b) => { b.topics[0].analysis[0].source_ids = ["khong-co"]; }), "refs", /analysis\[0\].*khong-co/);
});

test("visual_assets → visuals nội bộ: kind/match, taken_at tự do giữ thành chữ, id trùng bị chặn", async () => {
  const a = { id: "a1", kind: "portrait", caption_vi: "Chân dung", match: "ông A", source_page: "https://commons.wikimedia.org/wiki/File:A.jpg", file_url: "https://upload.wikimedia.org/a.jpg", author: "B", license: "CC BY 4.0", license_url: null, taken_at: "08:29, 18 May 2021", is_archival: true, checked_at: "2026-12-03T11:00:00+07:00" };
  assert.deepEqual([mapVisualAsset(a).kind, mapVisualAsset(a).match], ["image", "person"]);
  assert.equal(mapVisualAsset({ ...a, kind: "map" }).match, "place");
  assert.equal(mapVisualAsset({ ...a, kind: "video", is_archival: false }).kind, "video");
  assert.equal(mapVisualAsset({ ...a, kind: "photo", is_archival: false }).match, "event");
  assert.equal(mapVisualAsset(a).taken_at, undefined);
  assert.equal(mapVisualAsset(a).taken_at_text, "08:29, 18 May 2021");
  assert.equal(mapVisualAsset({ ...a, taken_at: "2026-11-23" }).taken_at, "2026-11-23");
  await rejectsWith(loadV11((b) => { b.topics[0].visual_assets[1].id = b.topics[0].visual_assets[0].id; }), "visuals", /trùng/);
  await rejectsWith(loadV11((b) => { b.topics[0].visual_assets[0].file_url = "https://www.gettyimages.com/x.jpg"; }), "visuals", /nguồn bị cấm/);
  await rejectsWith(loadV11((b) => { b.topics[0].visual_assets[0].source_page = "https://www.reuters.com/pictures/x"; }), "visuals", /nguồn bị cấm/);
});

test("visuals[] cũ vẫn được chấp nhận và gộp cùng visual_assets; hình thiếu id không bị coi là trùng nhau", async () => {
  const legacy = { ...visual, id: "legacy-1" };
  const b = await loadV11((x) => { x.topics[0].visuals = [legacy]; });
  const ids = b.topics[0].visuals.map((v) => v.id);
  assert.equal(ids[0], "legacy-1");
  assert.equal(ids.length, 1 + v11.topics[0].visual_assets.length);
  // Hai hình thiếu id: mỗi hình báo "id thiếu", không có lỗi "trùng".
  const noId = { ...visual }; delete noId.id;
  const err = await loadV11((x) => { x.topics[0].visuals = [noId, { ...noId }]; }).catch((e) => e);
  assert.ok(err instanceof BriefError && err.code === "visuals");
  assert.equal(err.details.filter((m) => /\.id: thiếu/.test(m)).length, 2);
  assert.ok(!err.details.some((m) => /trùng/.test(m)), err.details.join("|"));
});

test("test KHÔNG phụ thuộc Research live: mọi nạp ở trên dùng bản chụp trong test/fixtures", () => {
  assert.ok(schemaPath.startsWith(FIX));
});

// ---------- F2: bộ kiểm schema fail-closed ----------
const errs = (data, schema) => validateSchema(data, schema).map((e) => e.message).join("|");

test("validateSchema fail-closed: từ khóa chưa hỗ trợ → lỗi, không lặng lẽ cho qua", () => {
  for (const kw of [{ patternProperties: {} }, { dependentRequired: {} }, { contains: {} }, { prefixItems: [] }, { minProperties: 1 }, { multipleOf: 2 }, { propertyNames: {} }, { unevaluatedProperties: false }, { exclusiveMinimum: 1 }]) {
    const out = validateSchema({}, { type: "object", ...kw });
    assert.equal(out.length, 1, JSON.stringify(kw));
    assert.match(out[0].message, /chưa hỗ trợ/);
  }
  // Ở sâu trong schema (properties/items/allOf/$defs) cũng bị bắt; tên thuộc tính trùng tên từ khóa thì KHÔNG bị nhầm.
  assert.match(errs({ a: [1] }, { properties: { a: { items: { multipleOf: 2 } } } }), /properties\/a\/items.*multipleOf/);
  assert.match(errs(1, { allOf: [{ contains: {} }] }), /allOf\/0.*contains/);
  assert.match(errs(1, { $ref: "#/$defs/x", $defs: { x: { propertyNames: {} } } }), /propertyNames/);
  assert.deepEqual(validateSchema({ contains: 1, pattern: "x" }, { type: "object", properties: { contains: { type: "number" }, pattern: { type: "string" } } }), []);
  assert.match(errs("x", { format: "email" }), /format "email" chưa hỗ trợ/);
  assert.match(errs("x", { pattern: "(" }), /pattern không biên dịch/);
  assert.match(errs("x", { $ref: "https://example.com/s.json" }), /không phân giải/);
  assert.match(errs("x", { $ref: "#/$defs/thiếu" }), /không phân giải/);
  assert.equal(findUnsupportedKeywords({ type: "string", title: "t", description: "d", $comment: "c" }).length, 0);
});

test("validateSchema: allOf / anyOf / oneOf / not / if-then-else", () => {
  assert.match(errs(5, { allOf: [{ minimum: 1 }, { maximum: 3 }] }), /lớn hơn 3/);
  assert.equal(errs(2, { allOf: [{ minimum: 1 }, { maximum: 3 }] }), "");
  assert.match(errs("x", { anyOf: [{ type: "number" }, { type: "boolean" }] }), /anyOf/);
  assert.equal(errs(true, { anyOf: [{ type: "number" }, { type: "boolean" }] }), "");
  assert.match(errs(1, { oneOf: [{ type: "number" }, { minimum: 0 }] }), /đúng 1 nhánh oneOf, khớp 2/);
  assert.match(errs("x", { oneOf: [{ type: "number" }, { type: "boolean" }] }), /khớp 0/);
  assert.equal(errs(1, { oneOf: [{ type: "number" }, { type: "string" }] }), "");
  assert.match(errs("x", { not: { type: "string" } }), /`not`/);
  assert.equal(errs(1, { not: { type: "string" } }), "");
  const cond = { if: { properties: { k: { const: "a" } }, required: ["k"] }, then: { required: ["x"] }, else: { required: ["y"] } };
  assert.match(errs({ k: "a" }, cond), /thiếu trường "x"/);
  assert.match(errs({ k: "b" }, cond), /thiếu trường "y"/);
  assert.equal(errs({ k: "a", x: 1 }, cond), "");
  assert.equal(errs({ k: "b", y: 1 }, cond), "");
});

test("validateSchema: minLength/maxLength, uniqueItems, pattern, enum/const, minItems/maxItems có test từ chối", () => {
  assert.match(errs("ab", { minLength: 3 }), /ngắn hơn 3/);
  assert.equal(errs("abc", { minLength: 3 }), "");
  assert.match(errs("abcd", { maxLength: 3 }), /dài quá 3/);
  assert.equal(errs("ảả", { maxLength: 2 }), "", "đếm ký tự Unicode, không đếm byte");
  assert.match(errs([1, 2, 1], { uniqueItems: true }), /\[2\] bị trùng/);
  assert.match(errs([{ a: 1, b: 2 }, { b: 2, a: 1 }], { uniqueItems: true }), /\[1\] bị trùng/, "so sánh sâu, không phụ thuộc thứ tự khóa");
  assert.equal(errs([1, 2, 3], { uniqueItems: true }), "");
  assert.equal(errs([1, 1], { uniqueItems: false }), "");
  assert.match(errs("A1", { pattern: "^[a-z]+$" }), /không khớp mẫu/);
  assert.match(errs("c", { enum: ["a", "b"] }), /phải thuộc/);
  assert.match(errs({ a: 2 }, { const: { a: 1 } }), /phải bằng/);
  assert.equal(errs({ a: 1 }, { const: { a: 1 } }), "");
  assert.match(errs([], { minItems: 1 }), /≥ 1/);
  assert.match(errs([1, 2], { maxItems: 1 }), /≤ 1/);
  assert.match(errs({ a: 1, z: 1 }, { properties: { a: {} }, additionalProperties: false }), /trường lạ "z"/);
  assert.match(errs({ a: 1, z: "s" }, { properties: { a: {} }, additionalProperties: { type: "number" } }), /cần kiểu number, nhận string/);
  assert.match(errs(1, false), /cấm/);
});

test("adapter: schema Research dùng từ khóa chưa hỗ trợ thì từ chối cả bản tin (code schema), không bỏ qua ràng buộc", async () => {
  const schema = JSON.parse(await readFile(schemaPath, "utf8"));
  schema.$defs.topic.properties.title.multipleOf = 2; // giả lập Research thêm ràng buộc mới
  const dir = await mkdtemp(path.join(tmpdir(), "pd-schema-"));
  const sp = path.join(dir, "s.json");
  await writeFile(sp, JSON.stringify(schema));
  const file = path.join(dir, "2026-12-03.json");
  await writeFile(file, JSON.stringify(approved));
  await rejectsWith(loadApprovedBrief({ file, schemaPath: sp }), "schema", /multipleOf.*chưa hỗ trợ/);
});

test("adapter: schema thật của Research (bản chụp v1.1) chỉ dùng từ khóa mà validator hỗ trợ", async () => {
  assert.deepEqual(findUnsupportedKeywords(JSON.parse(await readFile(schemaPath, "utf8"))), []);
});

test("requireBriefPaths: thiếu RESEARCH_DIR báo rõ", () => {
  assert.throws(() => requireBriefPaths({ briefDir: null, briefSchemaPath: null, unresolved: ["RESEARCH_DIR"] }), /RESEARCH_DIR/);
});

// Bản live: chỉ chạy khi đặt POLITICS_DAILY_LIVE=1 (và RESEARCH_DIR trỏ tới thư mục Research). CI và máy khác bỏ qua.
const LIVE = process.env.POLITICS_DAILY_LIVE === "1";
test("bản live của Research (POLITICS_DAILY_LIVE=1): nạp được bản approved hoặc báo BriefError rõ mã — không bao giờ trả bản chưa approved", { skip: !LIVE && "đặt POLITICS_DAILY_LIVE=1 và RESEARCH_DIR để chạy" }, async () => {
  const live = requireBriefPaths(await loadRenderConfig());
  try {
    const b = await loadApprovedBrief({ briefDir: live.briefDir, date: "2026-12-03", schemaPath: live.schemaPath });
    assert.equal(b.status, "approved");
  } catch (e) {
    assert.ok(e instanceof BriefError, `lỗi thô: ${e.stack}`);
    assert.ok(["not_found", "not_approved", "schema", "refs", "visuals"].includes(e.code), e.code);
  }
});
