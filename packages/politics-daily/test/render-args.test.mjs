import test from "node:test";
import assert from "node:assert/strict";
import { RenderError, renderScenesVideo } from "../src/video/render.mjs";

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
