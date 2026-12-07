/** F3: lỗi trả qua /api/functions không lộ traceback hay đường dẫn máy; logFile giữ đủ; E_TTS_OFFLINE vs E_TTS_ENGINE vẫn phân biệt. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { setupApp } from "./helpers.mjs";

// Python giả cho hàm đồng bộ: traceback dài hơn chỗ cắt 200/300 ký tự rồi mới tới dòng nguyên nhân.
const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "reup-f3py-"));
const fakePy = path.join(binDir, "python");
const SYNC_TRACE = [
  "Traceback (most recent call last):",
  ...Array.from({ length: 4 }, (_, i) => `  File "/home/user/OpenReup/pipeline/asr.py", line ${i + 1}, in step_${i}\n    step_${i + 1}()`),
  "ModuleNotFoundError: No module named 'sherpa_onnx' (/srv/app/OpenReup/.venv/lib/site.py)",
  "",
].join("\n");
fs.writeFileSync(fakePy, `#!${process.execPath}\nprocess.stderr.write(${JSON.stringify(SYNC_TRACE)});\nprocess.exitCode = 1;\n`, { mode: 0o755 });

// agy giả: list_options hỏi nhiều nguồn cùng lúc, chỉ Python được phép hỏng.
const fakeAgy = path.join(binDir, "agy");
fs.writeFileSync(fakeAgy, `#!${process.execPath}\nprocess.stdout.write("m\\tM\\n");\n`, { mode: 0o755 });

const { app: studio, dir, cleanup } = await setupApp({ REUP_PYTHON: fakePy, AGY_BIN: fakeAgy });
after(async () => {
  await cleanup();
  fs.rmSync(binDir, { recursive: true, force: true });
});

const TRACE = [
  "Traceback (most recent call last):",
  '  File "/home/user/OpenReup/pipeline/canvas_tts.py", line 48, in main',
  '    engine = load("/srv/app/OpenReup/models/x.onnx")',
  '  File "/tmp/reup-abc/work/tts.py", line 9, in load',
  "RuntimeError: không mở được /home/user/.cache/huggingface/hub/vieneu",
];
const err = (code, message) => `@@ERROR ${JSON.stringify({ code, message })}`;

/** Gọi 1 hàm tác vụ giả qua route thật; finish() chạy sau khi gọi (để phát sự kiện giả); trả body lần gọi. */
async function callTask(run, { waitSec = 0, finish } = {}) {
  const Fastify = (await import("fastify")).default;
  const { default: functionRoutes } = await import("../routes/functions.mjs");
  const fake = { name: "fake_task", description: "x", parameters: {}, required: [], task: true, run, module: "fake" };
  const app = Fastify();
  await functionRoutes(app, [fake], (em, ev, fn) => em.on(ev, fn));
  const res = await app.inject({ method: "POST", url: "/api/functions/call", payload: { name: "fake_task", arguments: {}, wait_sec: waitSec } });
  const id = res.json().call_id ?? res.json().id;
  finish?.();
  const body = (await app.inject({ method: "GET", url: `/api/functions/calls/${id}` })).body;
  await app.close();
  return { body, call: JSON.parse(body) };
}

/** Kết thúc tác vụ giả với logs cho trước. */
async function failWith(logs) {
  const { taskEvents } = await import("../lib/tasks.mjs");
  return callTask(async () => ({ task_id: "t-f3" }), { finish: () => taskEvents.emit("end", { task_id: "t-f3", exit_code: 1, logs }) });
}

/** Chạy tiến trình thật qua lib/tasks.mjs, để nhật ký đúng định dạng thật (tiền tố giờ, dòng mở/kết của bộ chạy). */
async function failProcess(cmd, args) {
  const { spawnTask } = await import("../lib/tasks.mjs");
  const out = await callTask(async () => spawnTask("fake", cmd, args), { waitSec: 30 });
  assert.equal(out.call.status, "error", out.body);
  for (const bad of ["Traceback", "/home/", "/srv/", "/tmp/", "File \\\"", "Tiến trình kết thúc", "Bắt đầu:"]) assert.ok(!out.body.includes(bad), `body còn "${bad}": ${out.body}`);
  return { ...out, log: fs.readFileSync(path.join(dir, out.call.log_file), "utf8") };
}
const failScript = (js) => failProcess(process.execPath, ["-e", js]);
const stderrThenExit = (lines) => `process.stderr.write(${JSON.stringify(`${lines.join("\n")}\n`)}); process.exitCode = 1;`;

test("F3-1: body không có Traceback, /home/, /var/www/, /tmp/; còn mã E_* và câu tiếng Việt; logFile giữ đủ traceback", async () => {
  const { body, call } = await failWith([...TRACE, err("E_TTS_ENGINE", "Không nạp được model VieNeu: /home/user/.cache/huggingface/x: lỗi onnx")]);
  assert.equal(call.status, "error", body);
  for (const bad of ["Traceback", "/home/", "/srv/", "/var/www/", "/tmp/"]) assert.ok(!body.includes(bad), `body còn "${bad}": ${body}`);
  assert.match(call.error, /E_TTS_ENGINE/);
  assert.match(call.error, /Tiến trình thoát với mã 1/);
  const log = fs.readFileSync(path.join(dir, call.log_file), "utf8");
  assert.match(log, /Traceback \(most recent call last\)/);
  assert.match(log, /\/home\/user\/OpenReup/);
});

test("F3-1b: lỗi Python thường (không @@ERROR) chỉ còn dòng lỗi cuối, đã bỏ đường dẫn", async () => {
  const { body, call } = await failWith(TRACE);
  for (const bad of ["Traceback", "/home/", "/srv/", "/var/www/", "/tmp/", "File \""]) assert.ok(!body.includes(bad), `body còn "${bad}": ${body}`);
  assert.match(call.error, /RuntimeError: không mở được/);
});

test("F3-2: E_TTS_OFFLINE và E_TTS_ENGINE vẫn khác nhau trong body", async () => {
  const off = await failWith([err("E_TTS_OFFLINE", "Chưa có model VieNeu trong cache máy (chạy offline): /home/user/.cache/m")]);
  const eng = await failWith([err("E_TTS_ENGINE", "Không nạp được model VieNeu: /home/user/.cache/m: lỗi")]);
  assert.match(off.call.error, /E_TTS_OFFLINE/);
  assert.match(eng.call.error, /E_TTS_ENGINE/);
  assert.notEqual(off.call.error, eng.call.error);
  assert.doesNotMatch(off.call.error, /E_TTS_ENGINE/);
});

test("F3: đường dẫn trong repo thành tương đối, ngoài repo thành …/<tên tệp>", async () => {
  const { scrubPaths } = await import("../routes/functions.mjs");
  assert.equal(scrubPaths(`lỗi ở ${path.resolve(import.meta.dirname, "..", "..")}/server/x.mjs`), "lỗi ở server/x.mjs");
  assert.equal(scrubPaths("mở /home/user/.cache/hf/model.onnx lỗi"), "mở …/model.onnx lỗi");
});

test("F3: che cả /media và /data, không cắt nhầm đường dẫn tương đối", async () => {
  const { scrubPaths } = await import("../routes/functions.mjs");
  assert.equal(scrubPaths("mở /media/user/usb/y.wav lỗi"), "mở …/y.wav lỗi");
  assert.equal(scrubPaths("'/data/app/db.sqlite' khoá, file:///data/x.log"), "'…/db.sqlite' khoá, file://…/x.log");
  for (const rel of ["data/function_logs/call_7.log", "./data/x.log", "server/data/x.log", "packages/social-media/a.png", "thư_mục/data/x"]) assert.equal(scrubPaths(rel), rel);
});

test("BUG-1: không khởi chạy được tiến trình → còn dòng ENOENT, đã che đường dẫn", async () => {
  const { call, log } = await failProcess("/srv/app/khong-co/python", ["asr.py"]);
  assert.match(call.error, /\nKhông khởi chạy được tiến trình: spawn …\/python ENOENT$/);
  assert.match(log, /^\[[^\]]+\] Tiến trình kết thúc \(exit code: -\d+\)\.$/m);
});

test("BUG-1: traceback Python trong nhật ký thật → đúng dòng ngoại lệ, kể cả thông báo nhiều dòng", async () => {
  const one = await failScript(stderrThenExit(TRACE));
  assert.equal(one.call.error, "Tiến trình thoát với mã 1.\nRuntimeError: không mở được …/vieneu");
  assert.match(one.log, /\] Traceback \(most recent call last\)/);
  const many = await failScript(stderrThenExit([...TRACE, "Xem thêm tài liệu để khắc phục."]));
  assert.equal(many.call.error, one.call.error);
});

test("BUG-1: script Node chết vì lỗi chưa bắt → dòng Error, không phải dòng phiên bản Node", async () => {
  const { call } = await failScript(`throw new Error("hỏng tệp /home/user/x/y.json")`);
  assert.equal(call.error, "Tiến trình thoát với mã 1.\nError: hỏng tệp …/y.json");
});

test("BUG-1: dòng lỗi thường và mã @@ERROR giữ nguyên; không in gì thì chỉ còn dòng thoát", async () => {
  const plain = await failScript(stderrThenExit(["[Lỗi] hết dung lượng"]));
  assert.equal(plain.call.error, "Tiến trình thoát với mã 1.\n[Lỗi] hết dung lượng");
  const coded = await failScript(stderrThenExit([err("E_TTS_ENGINE", "Không nạp được model"), "dọn tệp tạm"]));
  assert.equal(coded.call.error, "Tiến trình thoát với mã 1.\nE_TTS_ENGINE: Không nạp được model");
  const silent = await failScript("process.exitCode = 3");
  assert.equal(silent.call.error, "Tiến trình thoát với mã 3.");
});

test("T10: hàm đồng bộ lỗi từ Python → dòng nguyên nhân, không traceback hay đường dẫn máy", async () => {
  const res = await studio.inject({ method: "POST", url: "/api/functions/call", payload: { name: "list_options", arguments: {} } });
  assert.equal(res.json().status, "error", res.body);
  assert.equal(res.json().error, "Không đọc được danh sách mô hình: ModuleNotFoundError: No module named 'sherpa_onnx' (…/site.py)");
  const { resourceRepo } = await import("../modules/resources/repo.mjs");
  const voice = await resourceRepo.runVoiceTool(["preview"], 10_000);
  assert.match(voice.error, /^ModuleNotFoundError: No module named 'sherpa_onnx'/);
});
