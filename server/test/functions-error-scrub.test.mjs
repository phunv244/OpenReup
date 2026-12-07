/** F3: lỗi trả qua /api/functions không lộ traceback hay đường dẫn máy; logFile giữ đủ; E_TTS_OFFLINE vs E_TTS_ENGINE vẫn phân biệt. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { setupApp } from "./helpers.mjs";

const { dir, cleanup } = await setupApp();
after(cleanup);

const TRACE = [
  "Traceback (most recent call last):",
  '  File "/home/phu/OpenReup/pipeline/canvas_tts.py", line 48, in main',
  '    engine = load("/var/www/html/myTool/OpenReup/models/x.onnx")',
  '  File "/tmp/reup-abc/work/tts.py", line 9, in load',
  "RuntimeError: không mở được /home/phu/.cache/huggingface/hub/vieneu",
];
const err = (code, message) => `@@ERROR ${JSON.stringify({ code, message })}`;

/** Chạy 1 hàm tác vụ giả qua route thật, kết thúc với logs cho trước; trả body lần gọi + nhật ký. */
async function failWith(logs) {
  const Fastify = (await import("fastify")).default;
  const { default: functionRoutes } = await import("../routes/functions.mjs");
  const { taskEvents } = await import("../lib/tasks.mjs");
  const fake = { name: "fake_task", description: "x", parameters: {}, required: [], task: true, run: async () => ({ task_id: "t-f3" }), module: "fake" };
  const app = Fastify();
  await functionRoutes(app, [fake], (em, ev, fn) => em.on(ev, fn));
  const res = await app.inject({ method: "POST", url: "/api/functions/call", payload: { name: "fake_task", arguments: {}, wait_sec: 0 } });
  const id = res.json().call_id ?? res.json().id;
  taskEvents.emit("end", { task_id: "t-f3", exit_code: 1, logs });
  const body = (await app.inject({ method: "GET", url: `/api/functions/calls/${id}` })).body;
  await app.close();
  return { body, call: JSON.parse(body) };
}

test("F3-1: body không có Traceback, /home/, /var/www/, /tmp/; còn mã E_* và câu tiếng Việt; logFile giữ đủ traceback", async () => {
  const { body, call } = await failWith([...TRACE, err("E_TTS_ENGINE", "Không nạp được model VieNeu: /home/phu/.cache/huggingface/x: lỗi onnx")]);
  assert.equal(call.status, "error", body);
  for (const bad of ["Traceback", "/home/", "/var/www/", "/tmp/"]) assert.ok(!body.includes(bad), `body còn "${bad}": ${body}`);
  assert.match(call.error, /E_TTS_ENGINE/);
  assert.match(call.error, /Tiến trình thoát với mã 1/);
  const log = fs.readFileSync(path.join(dir, call.log_file), "utf8");
  assert.match(log, /Traceback \(most recent call last\)/);
  assert.match(log, /\/home\/phu\/OpenReup/);
});

test("F3-1b: lỗi Python thường (không @@ERROR) chỉ còn dòng lỗi cuối, đã bỏ đường dẫn", async () => {
  const { body, call } = await failWith(TRACE);
  for (const bad of ["Traceback", "/home/", "/var/www/", "/tmp/", "File \""]) assert.ok(!body.includes(bad), `body còn "${bad}": ${body}`);
  assert.match(call.error, /RuntimeError: không mở được/);
});

test("F3-2: E_TTS_OFFLINE và E_TTS_ENGINE vẫn khác nhau trong body", async () => {
  const off = await failWith([err("E_TTS_OFFLINE", "Chưa có model VieNeu trong cache máy (chạy offline): /home/phu/.cache/m")]);
  const eng = await failWith([err("E_TTS_ENGINE", "Không nạp được model VieNeu: /home/phu/.cache/m: lỗi")]);
  assert.match(off.call.error, /E_TTS_OFFLINE/);
  assert.match(eng.call.error, /E_TTS_ENGINE/);
  assert.notEqual(off.call.error, eng.call.error);
  assert.doesNotMatch(off.call.error, /E_TTS_ENGINE/);
});

test("F3: đường dẫn trong repo thành tương đối, ngoài repo thành …/<tên tệp>", async () => {
  const { scrubPaths } = await import("../routes/functions.mjs");
  assert.equal(scrubPaths(`lỗi ở ${path.resolve(import.meta.dirname, "..", "..")}/server/x.mjs`), "lỗi ở server/x.mjs");
  assert.equal(scrubPaths("mở /home/phu/.cache/hf/model.onnx lỗi"), "mở …/model.onnx lỗi");
});
