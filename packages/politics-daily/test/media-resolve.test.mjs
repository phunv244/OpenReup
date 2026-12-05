import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MediaError, assessAsset, checkSource, loadMediaConfig, resolveAssets } from "../src/media/resolve.mjs";
import { toExcludeAssets } from "../src/adapter/research-brief.mjs";
import { displayAuthor, presentCredit, toScriptVisual } from "../src/script/format.mjs";

const cfg = await loadMediaConfig();
const W = "https://upload.wikimedia.org/wikipedia/commons/0/08/";
const asset = (id, over = {}) => ({ id, kind: "image", file_url: `${W}${id}.jpg`, source_page: `https://commons.wikimedia.org/wiki/File:${id}.jpg`, author: "State Emergency Service", license: "CC BY 4.0", license_url: "https://creativecommons.org/licenses/by/4.0", width: 1600, ...over });
const fakeRes = (body = "x") => ({ ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => Buffer.from(body) });
const fakeResize = async (buf, out) => { await writeFile(out, buf); return { width: 2496, height: 1404 }; };
async function env() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pd-media-"));
  return { cacheDir: path.join(dir, "cache"), mediaDir: path.join(dir, "media"), done: () => rm(dir, { recursive: true, force: true }) };
}

test("checkSource: chỉ host Wikimedia; YouTube, Reuters, Getty, host lạ, http bị chặn", () => {
  checkSource("https://upload.wikimedia.org/a.jpg", cfg);
  for (const u of ["https://www.youtube.com/watch?v=1", "https://youtu.be/x", "https://www.reuters.com/a.jpg", "https://media.gettyimages.com/a.jpg", "https://example.org/a.jpg", "http://upload.wikimedia.org/a.jpg", "not-a-url"]) {
    assert.throws(() => checkSource(u, cfg, "a"), (e) => e instanceof MediaError && e.code === "E_SOURCE_BLOCKED", u);
  }
});

test("assessAsset: giấy phép NC/ND bị từ chối, thiếu tác giả, đuôi tệp lạ, credit_text đúng dạng", () => {
  const ok = assessAsset(asset("a"), cfg).credit;
  assert.equal(ok.credit_text, "Ảnh: State Emergency Service · CC BY 4.0");
  assert.equal(ok.label, "Ảnh tư liệu");
  assert.throws(() => assessAsset(asset("a", { license: "CC BY-NC 4.0" }), cfg), (e) => e.code === "E_LICENSE");
  assert.throws(() => assessAsset(asset("a", { author: "unknown" }), cfg), (e) => e.code === "E_CREDIT_MISSING");
  assert.throws(() => assessAsset(asset("a", { file_url: `${W}a.tif` }), cfg), (e) => e.code === "E_ASSET");
  assert.throws(() => assessAsset(asset("a", { kind: "video" }), cfg), (e) => e.code === "E_ASSET", "video phải có đuôi video");
  const pd = assessAsset(asset("p", { license: "Public domain", license_url: null }), cfg).credit;
  assert.ok(pd.license_url, "PD có url dự phòng");
});

test("assessAsset: id phải khớp ^[a-z0-9-]+$ vì dùng làm tên tệp (id ../escape bị chặn, không ghi ra ngoài mediaDir)", async () => {
  for (const id of ["../escape", "a/b", "A", "a b", "a.jpg", "a\\b", ""]) {
    assert.throws(() => assessAsset(asset(id), cfg), (e) => e.code === "E_ASSET", JSON.stringify(id));
  }
  assessAsset(asset("img-ukraine-russia-strikes-dec2-05"), cfg);
  const e = await env();
  try {
    await assert.rejects(resolveAssets([asset("../escape")], { ...e, config: cfg, strict: true, fetchImpl: async () => fakeRes(), resizeImpl: fakeResize }), (x) => x.code === "E_MEDIA");
    assert.ok(!(await readdir(path.dirname(e.mediaDir))).includes("escape.jpg"));
  } finally { await e.done(); }
});

test("credits.json dùng cùng chuỗi tác giả với thẻ trên hình (presentCredit/displayAuthor); author_raw giữ nguyên", () => {
  const raw = "https://www.kremlin.ru/";
  const a = asset("k", { author: raw, kind: "video", file_url: `${W}k.webm` });
  const c = assessAsset(a, cfg, { present: presentCredit }).credit;
  const onImage = toScriptVisual({ ...a, match: "event" });
  assert.equal(c.author, displayAuthor(raw));
  assert.equal(c.author, "Kremlin.ru");
  assert.equal(c.author_raw, raw);
  assert.equal(c.credit_text, "Video: Kremlin.ru · CC BY 4.0");
  assert.equal(assessAsset(asset("i", { author: raw }), cfg, { present: presentCredit }).credit.credit_text, toScriptVisual({ ...asset("i", { author: raw }), match: "event" }).credit_text);
  assert.ok(onImage.author === c.author);
  assert.equal(assessAsset(asset("u", { author: "https://en.kremlin.ru/" }), cfg, { present: presentCredit }).credit.author, "en.kremlin.ru");
});

test("resolveAssets: tải, resize, cache theo ngày (lần 2 không tải lại), credits kèm nhãn; video giữ tệp gốc", async () => {
  const e = await env();
  try {
    let calls = 0;
    const fetchImpl = async () => { calls++; return fakeRes(); };
    const assets = [asset("a"), asset("b", { license: "Public domain", author: "NASA" }), asset("v", { kind: "video", file_url: `${W}v.webm` })];
    const r1 = await resolveAssets(assets, { ...e, config: cfg, fetchImpl, resizeImpl: fakeResize });
    assert.equal(calls, 3);
    assert.deepEqual([...r1.files.keys()].sort(), ["a", "b", "v"]);
    assert.deepEqual((await readdir(e.mediaDir)).sort(), ["a.jpg", "b.jpg", "v.webm"]);
    assert.equal(r1.credits.find((c) => c.id === "v").kind, "video");
    assert.ok(r1.credits.every((c) => c.label === "Ảnh tư liệu" && c.credit_text.startsWith("Ảnh: ")));
    assert.equal(r1.report.requested, 3); assert.equal(r1.report.resolved, 3);
    await resolveAssets(assets, { ...e, config: cfg, fetchImpl, resizeImpl: fakeResize });
    assert.equal(calls, 3, "lần 2 dùng cache");
  } finally { await e.done(); }
});

test("exclude_assets: bỏ tư liệu kèm lý do, không tải; id không có trong đầu vào vẫn ghi (requested = 66 + 2)", async () => {
  const e = await env();
  try {
    const urls = [];
    const fetchImpl = async (u) => { urls.push(u); return fakeRes(); };
    const assets = [asset("keep"), asset("drop")];
    const ex = [{ id: "drop", reason: "một nguồn" }, { id: "gone", reason: "một nguồn" }];
    const r = await resolveAssets(assets, { ...e, config: cfg, fetchImpl, resizeImpl: fakeResize, exclude_assets: ex });
    assert.equal(urls.length, 1); assert.ok(!urls[0].includes("drop"));
    assert.deepEqual([...r.files.keys()], ["keep"]);
    assert.equal(r.report.requested, 3); assert.equal(r.report.resolved, 1);
    assert.deepEqual(r.report.excluded, [{ id: "drop", reason: "một nguồn", in_input: true }, { id: "gone", reason: "một nguồn", in_input: false }]);
    assert.ok(!r.credits.some((c) => c.id === "drop"));
    await assert.rejects(resolveAssets(assets, { ...e, config: cfg, fetchImpl, resizeImpl: fakeResize, exclude_assets: [{ id: "x", reason: " " }] }), (er) => er.code === "E_ASSET");
  } finally { await e.done(); }
});

test("strict: một tư liệu hỏng làm job lỗi sau khi xử lý hết; strict=false trả problems", async () => {
  const e = await env();
  try {
    const assets = [asset("ok"), asset("nc", { license: "CC BY-NC 4.0" }), asset("yt", { file_url: "https://www.youtube.com/a.jpg" })];
    const opts = { ...e, config: cfg, fetchImpl: async () => fakeRes(), resizeImpl: fakeResize };
    await assert.rejects(resolveAssets(assets, opts), (er) => er.code === "E_MEDIA" && er.details.length === 2);
    const r = await resolveAssets(assets, { ...opts, strict: false });
    assert.deepEqual(r.report.problems.map((p) => [p.id, p.code]), [["nc", "E_LICENSE"], ["yt", "E_SOURCE_BLOCKED"]]);
    assert.equal(r.report.resolved, 1);
  } finally { await e.done(); }
});

test("download: HTTP 404 và tệp quá lớn thành problems E_DOWNLOAD, không treo", async () => {
  const e = await env();
  try {
    const big = { ok: true, status: 200, headers: { get: (k) => (k === "content-length" ? String(cfg.maxBytes + 1) : null) }, arrayBuffer: async () => Buffer.from("x") };
    const fetchImpl = async (u) => (u.includes("big") ? big : { ok: false, status: 404, headers: { get: () => null } });
    const r = await resolveAssets([asset("big"), asset("nf")], { ...e, config: cfg, fetchImpl, resizeImpl: fakeResize, strict: false });
    assert.deepEqual(r.report.problems.map((p) => p.code), ["E_DOWNLOAD", "E_DOWNLOAD"]);
  } finally { await e.done(); }
});

test("cảnh báo low_res khi width nhỏ hơn minWidth; id trùng bị chặn", async () => {
  const e = await env();
  try {
    const opts = { ...e, config: cfg, fetchImpl: async () => fakeRes(), resizeImpl: fakeResize };
    const r = await resolveAssets([asset("small", { width: 640 })], opts);
    assert.deepEqual(r.report.warnings, [{ id: "small", warning: "low_res:640px" }]);
    await assert.rejects(resolveAssets([asset("d"), asset("d")], opts), /trùng/);
  } finally { await e.done(); }
});

test("toExcludeAssets: brief.exclude → [{id, reason}] lấy lý do từ config; lõi media không import adapter/script", async () => {
  assert.deepEqual(toExcludeAssets({ reason: "R", removed: { visuals: ["a", "b"] } }), [{ id: "a", reason: "R" }, { id: "b", reason: "R" }]);
  assert.deepEqual(toExcludeAssets(undefined), []);
  const src = await readFile(new URL("../src/media/resolve.mjs", import.meta.url), "utf8");
  assert.ok(!/from "\.\.\/(adapter|script|news)\//.test(src));
});

test("thumbUrl + resolveAssets: ảnh lớn tải bản thu nhỏ trước, lỗi thì quay về tệp gốc", async () => {
  const { thumbUrl } = await import("../src/media/resolve.mjs");
  assert.equal(thumbUrl("https://upload.wikimedia.org/wikipedia/commons/0/08/A_b.jpg", 1920), "https://upload.wikimedia.org/wikipedia/commons/thumb/0/08/A_b.jpg/1920px-A_b.jpg");
  assert.equal(thumbUrl("https://example.org/a.jpg", 1920), null);
  const e = await env();
  try {
    const urls = [];
    const c2 = { ...cfg, retries: 1 };
    const fetchImpl = async (u) => { urls.push(u); return u.includes("/thumb/") ? { ok: false, status: 404, headers: { get: () => null } } : fakeRes(); };
    const r = await resolveAssets([asset("big", { width: 4000 }), asset("small", { width: 1600 })], { ...e, config: c2, fetchImpl, resizeImpl: fakeResize });
    assert.equal(r.report.resolved, 2);
    assert.ok(urls.some((u) => u.includes("/thumb/") && u.includes("big")), "thử thumb cho ảnh lớn");
    assert.ok(!urls.some((u) => u.includes("/thumb/") && u.includes("small")), "ảnh nhỏ tải gốc");
  } finally { await e.done(); }
});

test("ảnh Wikimedia chỉ tải một lần: dựng lại với mạng bị chặn vẫn ra đủ tệp và credit (cache theo URL)", async () => {
  const e = await env();
  try {
    let calls = 0;
    const online = async () => { calls += 1; return fakeRes("ảnh-1"); };
    const first = await resolveAssets([asset("a"), asset("b")], { ...e, config: { ...cfg, delayMs: 0 }, fetchImpl: online, resizeImpl: fakeResize });
    assert.ok(calls >= 2, "lần đầu có tải");
    const before = calls;
    const offline = async () => { throw new Error("mạng bị chặn"); };
    const second = await resolveAssets([asset("a"), asset("b")], { ...e, config: { ...cfg, delayMs: 0 }, fetchImpl: offline, resizeImpl: async () => { throw new Error("không được resize lại"); } });
    assert.equal(calls, before, "lần hai không gọi mạng");
    assert.deepEqual([...second.files.keys()].sort(), ["a", "b"]);
    for (const f of second.files.values()) assert.equal(await readFile(f, "utf8"), "ảnh-1");
    assert.deepEqual(second.credits.map((c) => c.credit_text), first.credits.map((c) => c.credit_text));
    // đổi URL thì là ảnh khác → phải tải lại, và khi mạng chặn thì báo lỗi rõ (E_MEDIA), không dùng nhầm cache
    await assert.rejects(resolveAssets([asset("c")], { ...e, config: { ...cfg, delayMs: 0, retries: 1 }, fetchImpl: offline, resizeImpl: fakeResize }), (x) => x.code === "E_MEDIA");
  } finally { await e.done(); }
});
