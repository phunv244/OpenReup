/** F3 (Tester, 69409cc): GET /api/functions/calls/:id không lộ traceback Python / đường dẫn home của lỗi script_to_video. */
import assert from "node:assert/strict";
import os from "node:os";
import { test } from "node:test";
import { setupApp } from "./helpers.mjs";

const { cleanup } = await setupApp();
const { errorText } = await import("../routes/functions.mjs");
const { VIDEO_FUNCTIONS } = await import("../modules/video/functions.mjs");

const home = os.homedir();
const trace = `Traceback (most recent call last):\n  File "${home}/.local/lib/python3.12/site-packages/edge_tts/communicate.py", line 588, in stream\naiohttp.client_exceptions.WSServerHandshakeError: 403, message='Invalid response status'`;
const logsRaw = ["[14:21:04] Bắt đầu", ...trace.split("\n")];
const logsJson = [`[14:21:04] @@ERROR ${JSON.stringify({ code: "E_RUN", message: `edge-tts lỗi câu s1#0: ${trace}`, details: [] })}`];

test("script_to_video khai safeError", () => {
  assert.equal(VIDEO_FUNCTIONS.find((f) => f.name === "script_to_video").safeError, true);
});

test("errorText safe: traceback dạng dòng thô và dạng JSON của @@ERROR đều bị lược, home thành ~", () => {
  for (const logs of [logsRaw, logsJson]) {
    const t = errorText(1, logs, undefined, { safe: true });
    assert.match(t, /^Tiến trình thoát với mã 1\./);
    assert.doesNotMatch(t, /Traceback \(most recent|File "|\.local\/lib\/python/);
    assert.ok(!t.includes(home), "lộ thư mục home");
  }
  assert.match(errorText(1, logsJson, undefined, { safe: true }), /"code":"E_RUN"/, "giữ mã lỗi");
});

test("errorText không safe giữ nguyên hành vi cũ (traceback đầy đủ cho hàm khác)", () => {
  assert.match(errorText(1, logsRaw), /Traceback \(most recent call last\)/);
});

test.after(cleanup);
