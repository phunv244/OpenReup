/** F3 (Tester, 69409cc): GET /api/functions/calls/:id không lộ traceback Python / đường dẫn home của lỗi script_to_video. */
import assert from "node:assert/strict";
import os from "node:os";
import { test } from "node:test";
import { setupApp } from "./helpers.mjs";

const { app, cleanup } = await setupApp();
const { callLogText, errorText } = await import("../routes/functions.mjs");
const { redactError } = await import("../lib/redact-error.mjs");
const { spawnTask, taskEvents } = await import("../lib/tasks.mjs");
const { TASK_FUNCTIONS } = await import("../modules/tasks/functions.mjs");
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

const errLine = (o) => `[14:21:04] @@ERROR ${JSON.stringify(o)}`;
const parseErr = (t) => JSON.parse(t.split("\n").find((l) => l.includes("@@ERROR ")).split("@@ERROR ")[1]);

test("m-1: traceback thô đứng trước dòng @@ERROR → dòng @@ERROR vẫn còn và parse được", () => {
  const logs = ["[14:21:03] chạy", ...trace.split("\n"), errLine({ code: "E_RUN", message: `lỗi ${home}/x`, details: [] })];
  const t = errorText(1, logs, undefined, { safe: true });
  const e = parseErr(t);
  assert.equal(e.code, "E_RUN");
  assert.equal(e.message, "lỗi ~/x");
  assert.doesNotMatch(t, /Traceback \(most recent|File "/);
});

test("m-1: traceback nằm trong details → @@ERROR vẫn là JSON hợp lệ, không lộ home", () => {
  const logs = [errLine({ code: "E_FILE", message: "m", details: [{ path: `${home}/a.jpg`, reason: trace }, { n: 1 }] })];
  const t = errorText(1, logs, undefined, { safe: true });
  const e = parseErr(t);
  assert.equal(e.details[0].path, "~/a.jpg");
  assert.match(e.details[0].reason, /^\[traceback đã lược\]/);
  assert.deepEqual(e.details[1], { n: 1 });
  assert.ok(!t.includes(home));
});

test("N-1: @@RESULT/@@PROGRESS chứa traceback vẫn là JSON hợp lệ, dòng kế tiếp giữ nguyên từng byte", () => {
  const next = "[14:19:35] Tiến trình kết thúc (exit code: 1).";
  for (const tag of ["RESULT", "PROGRESS", "ERROR"]) {
    const o = { ok: false, error: { code: "X", message: "m", details: { fallbackHistory: [{ reason: `Command failed: ${home}/py\n${trace}\nfoo`, path: `${home}/a` }] } }, n: 3 };
    const logs = [`[14:19:35] @@${tag} ${JSON.stringify(o)}`, next];
    const out = redactError(logs.join("\n"), home).split("\n");
    assert.equal(out.length, 2, tag);
    assert.equal(out[1], next, `${tag}: dòng kế tiếp bị đổi`);
    const j = JSON.parse(out[0].split(`@@${tag} `)[1]);
    assert.equal(j.n, 3);
    assert.equal(j.error.details.fallbackHistory[0].path, "~/a");
    assert.match(j.error.details.fallbackHistory[0].reason, /^Command failed: ~\/py\n\[traceback đã lược\]$/);
    assert.ok(!out[0].includes(home));
  }
});

test("N-1: chữ \"Traceback\" giữa dòng thường không mở khối traceback (chỉ dòng bắt đầu bằng nó)", () => {
  const logs = ["[14:00:00] ghi chú: Traceback (most recent call last): chỉ là chữ", "[14:00:01]   thụt vào, phải giữ", "[14:00:02] hết"];
  assert.deepEqual(redactError(logs.join("\n"), home).split("\n"), logs);
});

test("m-2: chỉ thay home khi là đoạn đường dẫn trọn vẹn (/home/phuong không bị đổi)", () => {
  assert.equal(redactError("/home/phuong/x và /home/phu/x và /home/phu", "/home/phu"), "/home/phuong/x và ~/x và ~");
  assert.equal(redactError(`mở "/home/phu": lỗi, /home/phu-x`, "/home/phu"), `mở "~": lỗi, /home/phu-x`);
});

test("m-3: GET /api/task, get_task và file log của lần gọi đều lược traceback + home", async () => {
  const script = `console.log(${JSON.stringify(`mở ${home}/video.mp4`)});` + trace.split("\n").map((l) => `console.log(${JSON.stringify(l)})`).join(";");
  const r = spawnTask("test_redact", process.execPath, ["-e", script]);
  assert.ok(r.ok && !r.queued, JSON.stringify(r));
  await new Promise((resolve) => taskEvents.on("end", function f(ev) { if (ev.task_id === r.task_id) { taskEvents.off("end", f); resolve(); } }));
  const viaRoute = (await app.inject({ method: "GET", url: "/api/task" })).json();
  const viaFn = await TASK_FUNCTIONS.find((f) => f.name === "get_task").run({ log_lines: 50 });
  for (const logs of [viaRoute.logs, viaFn.logs]) {
    const t = logs.join("\n");
    assert.match(t, /mở ~\/video\.mp4/);
    assert.doesNotMatch(t, /Traceback \(most recent|File "|\.local\/lib\/python/);
    assert.ok(!t.includes(home), "lộ home");
  }
  assert.ok(!callLogText(logsRaw, true).includes(home) && !/Traceback \(most/.test(callLogText(logsRaw, true)), "file log safeError");
  assert.match(callLogText(logsRaw, false), /Traceback \(most recent call last\)/, "hàm không safe giữ log đầy đủ");
  assert.ok(!redactError(`Error: x\n    at ${home}/server/a.mjs:1:1`).includes(home), "e.stack");
});

test.after(cleanup);
