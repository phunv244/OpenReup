import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { RenderError, remotionCacheRoot, renderScenesVideo, resolveBrowser } from "../src/video/render.mjs";

const doc = { schema: "openreup.scenes/1", aspect: "16:9", kind: "news", date: "2026-12-03", voice: "v", scenes: [] };
const call = (d, o) => renderScenesVideo(d, { topics: {}, date: "03/12/2026", outroSources: [] }, { audio: "/a.wav", outRoot: "/tmp/pd-render-args", jobId: "ok1", ...o });
const code = async (p) => p.then(() => null, (e) => (e instanceof RenderError ? e.code : `other:${e.message}`));

test("renderScenesVideo: jobId có ../ bị chặn trước mọi I/O", async () => {
  assert.equal(await code(call(doc, { jobId: "../../../tmp/evil" })), "E_ARG");
  assert.equal(await code(call(doc, { jobId: "a/b" })), "E_ARG");
  assert.equal(await code(call(doc, { jobId: "" })), "E_ARG");
});

test("renderScenesVideo: date/kind sai bị chặn", async () => {
  assert.equal(await code(call({ ...doc, date: "../2026" })), "E_ARG");
  assert.equal(await code(call({ ...doc, kind: "../x" })), "E_ARG");
});

test("renderScenesVideo: tài liệu không hợp lệ → E_DOC; range âm → E_RANGE", async () => {
  assert.equal(await code(call({ ...doc, voice: "" })), "E_DOC");
});

test("renderScenesVideo: jobId thiếu/không phải chuỗi → E_ARG (không thành chuỗi \"undefined\")", async () => {
  assert.equal(await code(call(doc, { jobId: undefined })), "E_ARG");
  assert.equal(await code(call(doc, { jobId: null })), "E_ARG");
  assert.equal(await code(call(doc, { jobId: 123 })), "E_ARG");
});

test("renderScenesVideo: range âm / không tăng / không nguyên → E_RANGE (doc hợp lệ)", async () => {
  const scenes = [{ id: "s1", type: "card", narration: "x", duration_sec: 3, tts_sec: 3, card: { kind: "outro", title: "x" }, overlay: { type: "none" }, credit: { credit_text: "Đồ họa: OpenReup" }, meta: { audio_start: 0, segments: [{ id: "a", text: "x", duration: 3 }] } }];
  const d = { ...doc, scenes };
  for (const range of [[-1, 2], [0, 0], [2, 1], [0.5, 2], [0, Infinity]]) assert.equal(await code(call(d, { range })), "E_RANGE", JSON.stringify(range));
});

test("resolveBrowser: biến sai/thư mục → E_ARG; cache theo cwd (như Remotion) / cache gói → truyền tệp; không có → cảnh báo tải", async () => {
  const yes = async () => true, no = async () => false;
  await assert.rejects(resolveBrowser({ env: { POLITICS_DAILY_CHROME: "chrome" }, exists: yes, isFile: yes }), { code: "E_ARG" });
  await assert.rejects(resolveBrowser({ env: { POLITICS_DAILY_CHROME: "/nope/chrome" }, exists: no, isFile: no }), { code: "E_ARG" });
  await assert.rejects(resolveBrowser({ env: { POLITICS_DAILY_CHROME: "/usr/bin" }, exists: yes, isFile: no }), { code: "E_ARG", message: /không phải thư mục/ });
  const ok = await resolveBrowser({ env: { POLITICS_DAILY_CHROME: "/usr/bin/chrome" }, exists: yes, isFile: yes });
  assert.deepEqual([ok.source, ok.browserExecutable, ok.warnings.length], ["env", "/usr/bin/chrome", 0]);
  const dl = await resolveBrowser({ env: {}, cwd: "/x/y", pkgCacheDir: "/p/.remotion", exists: no, isFile: no });
  assert.deepEqual([dl.source, dl.browserExecutable, dl.warnings.map((w) => w.code)], ["remotion", null, ["browser_download"]]);
  // cache của Remotion tính từ cwd: thấy thì im lặng, không ép tệp
  const seen = [];
  const cwdHit = await resolveBrowser({ env: {}, cwd: process.cwd(), exists: async (f) => { seen.push(f); return true; }, isFile: no });
  assert.deepEqual([cwdHit.source, cwdHit.browserExecutable, cwdHit.warnings.length], ["remotion", null, 0]);
  assert.ok(seen[0].endsWith(path.join("node_modules", ".remotion", "chrome-headless-shell")));
  // cwd khác gói (không thấy cache Remotion) nhưng gói có cache → truyền browserExecutable
  const own = await resolveBrowser({ env: {}, cwd: "/x/y", pkgCacheDir: "/p/.remotion", exists: async (f) => f.startsWith("/p/"), isFile: async (f) => f.startsWith("/p/") });
  assert.equal(own.source, "package-cache");
  assert.ok(own.browserExecutable.startsWith("/p/.remotion/chrome-headless-shell/"));
});

test("remotionCacheRoot: lên tới package.json gần nhất; không có thì <cwd>/.remotion", () => {
  assert.equal(remotionCacheRoot("/a/b/c", { hasPackageJson: (d) => d === "/a" }), "/a/node_modules/.remotion");
  assert.equal(remotionCacheRoot("/a/b/c", { hasPackageJson: () => false }), "/a/b/c/.remotion");
});
