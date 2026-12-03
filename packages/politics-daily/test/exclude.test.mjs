import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BriefError, applyExclusions, findBannedTerm, loadApprovedBrief } from "../src/adapter/research-brief.mjs";
import { loadRenderConfig, normalizeExclude } from "../src/config.mjs";
import { checkAgyTopic, writeTopic, runAgy } from "../src/script/agy.mjs";
import { buildScript } from "../src/script/build.mjs";
import { validateScript } from "../src/script/validate.mjs";

const FX = new URL("./fixtures/", import.meta.url).pathname;
const SCHEMA = `${FX}brief.schema.json`;
const EX = { sourceIds: ["tin-x"], visualIds: ["v-bad-1"], bannedTerms: ["NASAMS"] };

/** Bản tin tổng hợp: thêm 1 nguồn đơn `tin-x`, 1 fact nhắc NASAMS, 1 hình bị loại trừ vào tin đầu của brief v1.0. */
async function withTrap(mutate = () => {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pd-excl-"));
  const b = JSON.parse(await readFile(`${FX}brief-approved.json`, "utf8"));
  const t = b.topics[0];
  t.sources.push({ ...t.sources[0], id: "tin-x", outlet: "Nguồn đơn", title: "Chuyên gia: tổn thất NASAMS thu hẹp lựa chọn phòng không", url: "https://example.org/x", access_note: "một nguồn" });
  t.facts.push({ text: "Nga tuyên bố đã phá hủy NASAMS của Ukraine.", status: "claimed", attributed_to: "Nga", figures: "", source_ids: ["tin-x"] });
  t.visuals = [{ id: "v-bad-1", kind: "image", file_url: "https://upload.wikimedia.org/a.jpg", source_page: "https://commons.wikimedia.org/wiki/File:a.jpg", license: "CC BY 4.0", author: "Ai đó", depicts: "Bệ phóng NASAMS", match: "context" },
    { id: "v-ok-1", kind: "image", file_url: "https://upload.wikimedia.org/b.jpg", source_page: "https://commons.wikimedia.org/wiki/File:b.jpg", license: "CC BY 4.0", author: "Ai đó", depicts: "Cảnh Kyiv", match: "place" }];
  mutate(b);
  const file = path.join(dir, "b.json");
  await writeFile(file, JSON.stringify(b));
  return { file, done: () => rm(dir, { recursive: true, force: true }) };
}

test("adapter: loại nguồn, fact có nguồn bị loại, hình bị loại; không còn chuỗi cấm ở bất kỳ trường đọc được nào", async () => {
  const f = await withTrap();
  try {
    const brief = await loadApprovedBrief({ file: f.file, schemaPath: SCHEMA, exclude: EX });
    const { exclude, ...rest } = brief;
    assert.equal(findBannedTerm(JSON.stringify(rest), EX.bannedTerms), null);
    assert.ok(!JSON.stringify(rest).includes("tin-x") && !JSON.stringify(rest).includes("v-bad-1"));
    assert.deepEqual(exclude.removed, { sources: ["tin-x"], facts: 1, visuals: ["v-bad-1"] });
    assert.ok(brief.topics[0].visuals.some((v) => v.id === "v-ok-1"), "hình hợp lệ còn lại");
  } finally { await f.done(); }
});

test("adapter: chuỗi cấm còn trong summary → BriefError(excluded), không lọt", async () => {
  const f = await withTrap((b) => { b.topics[0].summary = "Tóm tắt có nhắc nasams (khác hoa thường)."; });
  try {
    await assert.rejects(loadApprovedBrief({ file: f.file, schemaPath: SCHEMA, exclude: EX }), (e) => e instanceof BriefError && e.code === "excluded");
  } finally { await f.done(); }
});

test("adapter: không cấu hình exclude thì giữ nguyên (không lọc ngầm)", async () => {
  const f = await withTrap();
  try {
    const brief = await loadApprovedBrief({ file: f.file, schemaPath: SCHEMA });
    assert.ok(brief.topics[0].sources.some((s) => s.id === "tin-x"));
    assert.deepEqual(applyExclusions(brief.topics, {}).topics, brief.topics);
  } finally { await f.done(); }
});

test("findBannedTerm: không phân biệt hoa/thường và dấu", () => {
  assert.equal(findBannedTerm("hệ thống nasams", ["NASAMS"]), "NASAMS");
  assert.equal(findBannedTerm("Đồng minh", ["dong minh"]), "dong minh");
  assert.equal(findBannedTerm("bình thường", ["NASAMS"]), null);
});

test("config: render.json mặc định có danh sách loại trừ; sai kiểu thì lỗi rõ", async () => {
  const cfg = await loadRenderConfig();
  assert.deepEqual(cfg.exclude.sourceIds, ["tin-nasams"]);
  assert.deepEqual(cfg.exclude.visualIds, ["img-ukraine-front-air-defence-05", "img-ukraine-front-air-defence-06"]);
  assert.deepEqual(cfg.exclude.bannedTerms, ["NASAMS"]);
  assert.deepEqual(normalizeExclude(undefined), { sourceIds: [], visualIds: [], bannedTerms: [], reason: "" });
  assert.throws(() => normalizeExclude({ visualIds: ["v"] }), /exclude\.reason/);
  assert.throws(() => normalizeExclude({ bannedTerms: "NASAMS" }), /exclude\.bannedTerms/);
  assert.throws(() => normalizeExclude({ sourceIds: [""] }), /exclude\.sourceIds/);
});

test("template: toàn bộ kịch bản (không agy) không chứa NASAMS ở lời đọc/phụ đề/thẻ/hình", async () => {
  const f = await withTrap();
  try {
    const brief = await loadApprovedBrief({ file: f.file, schemaPath: SCHEMA, exclude: EX });
    const { script, errors } = await buildScript({ brief, format: "long", agy: null });
    assert.deepEqual(errors.filter((e) => e.code === "banned"), []);
    assert.equal(findBannedTerm(JSON.stringify(script), EX.bannedTerms), null);
  } finally { await f.done(); }
});

test("validateScript: chặn chuỗi cấm ở text, phụ đề, overlay, thẻ (code=banned)", async () => {
  const f = await withTrap();
  try {
    const brief = await loadApprovedBrief({ file: f.file, schemaPath: SCHEMA, exclude: EX });
    const { script } = await buildScript({ brief, format: "long", agy: null });
    const bad = structuredClone(script);
    bad.segments[3].text += " NASAMS";
    bad.segments[4].subtitle_chunks[0] = "nasams";
    bad.topics[0].card.title = "Tin NASAMS";
    const { errors } = validateScript(bad, { brief, format: "long" });
    const at = errors.filter((e) => e.code === "banned").map((e) => e.at);
    assert.ok(at.includes("$.segments[3].text") && at.includes("$.segments[4].subtitle_chunks[0]") && at.includes("$.topics[0].card.title"), at.join(","));
  } finally { await f.done(); }
});

test("agy vi phạm (nhắc NASAMS) → tin đó dùng template, reason=banned, tin khác vẫn llm", async () => {
  const FAKE = `${FX}fake-agy.mjs`;
  const f = await withTrap();
  const dir = await mkdtemp(path.join(os.tmpdir(), "fake-agy-"));
  try {
    const brief = await loadApprovedBrief({ file: f.file, schemaPath: SCHEMA, exclude: EX });
    const env = { ...process.env, FAKE_AGY_SEQ: "nasams,ok", FAKE_AGY_STATE: path.join(dir, "n") };
    const run = (p, o) => runAgy(p, { ...o, env });
    const { script } = await buildScript({ brief, format: "short", agy: { concurrency: 1, bin: process.execPath, binArgs: [FAKE], run } });
    assert.equal(script.topics[0].script_mode, "template");
    assert.equal(script.topics[0].reason, "banned");
    assert.match(script.agy.calls[0].attempts[0].message, /NASAMS/);
    assert.ok(script.topics.slice(1).every((t) => t.script_mode === "llm"));
    assert.equal(findBannedTerm(JSON.stringify(script.segments), EX.bannedTerms), null);
    assert.equal(checkAgyTopic([{ text: "ok", overlay: { lines: ["NASAMS"] } }], brief.topics[0], [], "long", new Set(), ["NASAMS"]).reason, "banned");
  } finally { await f.done(); await rm(dir, { recursive: true, force: true }); }
});

test("displayAuthor: tác giả là URL/tên miền được đổi thành tên hiển thị, tên thường giữ nguyên", async () => {
  const { displayAuthor, toScriptVisual } = await import("../src/script/format.mjs");
  assert.equal(displayAuthor("http://kremlin.ru/"), "Kremlin.ru");
  assert.equal(displayAuthor("https://mfa.gov.ua"), "Bộ Ngoại giao Ukraine");
  assert.equal(displayAuthor("council.gov.ru"), "Hội đồng Liên bang Nga");
  assert.equal(displayAuthor("Nguyễn Văn A"), "Nguyễn Văn A");
  assert.equal(displayAuthor("en.kremlin.ru"), "en.kremlin.ru", "domain lạ giữ nguyên, không bịa tên");
  assert.equal(displayAuthor("https://www.example.org/"), "example.org");
  const v = toScriptVisual({ id: "x", kind: "image", match: "event", author: "council.gov.ru", license: "CC BY 4.0", source_page: "https://c", depicts: "d" });
  assert.equal(v.credit_text, "Ảnh: Hội đồng Liên bang Nga · CC BY 4.0");
  assert.equal(v.author_raw, "council.gov.ru");
});
