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

/** Gọi 1 hàm tác vụ giả qua route thật; finish() chạy sau khi gọi (để phát sự kiện giả); def ghi thêm vào khai báo hàm; trả body lần gọi. */
async function callTask(run, { waitSec = 0, finish, def } = {}) {
  const Fastify = (await import("fastify")).default;
  const { default: functionRoutes } = await import("../routes/functions.mjs");
  const fake = { name: "fake_task", description: "x", parameters: {}, required: [], task: true, run, module: "fake", ...def };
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
async function failProcess(cmd, args, def) {
  const { spawnTask } = await import("../lib/tasks.mjs");
  const out = await callTask(async () => spawnTask("fake", cmd, args), { waitSec: 30, def });
  assert.equal(out.call.status, "error", out.body);
  for (const bad of ["Traceback", "/home/", "/srv/", "/tmp/", "File \\\"", "Tiến trình kết thúc", "Bắt đầu:"]) assert.ok(!out.body.includes(bad), `body còn "${bad}": ${out.body}`);
  return { ...out, log: fs.readFileSync(path.join(dir, out.call.log_file), "utf8") };
}
const failScript = (js, def) => failProcess(process.execPath, ["-e", js], def);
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

// BUG-2: stderr thật của edge-tts khi proxy không tồn tại (2 khối Traceback), chỉ đổi thư mục nhà.
const EDGE_STDERR = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "edge-tts-offline.stderr.txt"), "utf8");
const EDGE_COMMAND = "Command failed: /home/user/.local/bin/edge-tts --voice vi-VN-NamMinhNeural --text Đây là câu thử lỗi đọc. --write-media /tmp/x/a.mp3";
const EDGE_ERROR = `edge-tts lỗi câu s1#0: ${EDGE_COMMAND}\n${EDGE_STDERR}`;
const EDGE_CAUSE = /aiohttp\.client_exceptions\.ClientProxyConnectionError: Cannot connect to host 127\.0\.0\.1:9 [^\n]*/.exec(EDGE_STDERR)[0];
const EDGE_SHORT = [
  "edge-tts lỗi câu s1#0: Command failed: …/edge-tts --voice vi-VN-NamMinhNeural --text Đây là câu thử lỗi đọc. --write-media …/a.mp3",
  EDGE_CAUSE,
].join("\n");
const assertNoTrace = (text) => {
  for (const bad of ["Traceback", 'File "', 'File \\"', "^^^^", "/home/"]) assert.ok(!text.includes(bad), `còn "${bad}": ${text}`);
};

test("BUG-2: @@ERROR của script_to_video mang stderr edge-tts thật → mã, câu tiếng Việt, dòng nguyên nhân", async () => {
  const { errorPayload } = await import("../../packages/politics-daily/src/script-video/input.mjs");
  const line = `@@ERROR ${JSON.stringify(errorPayload(new Error(EDGE_ERROR)))}`;
  const { body, call, log } = await failScript(stderrThenExit([line]));
  assertNoTrace(body);
  assert.equal(call.error, `Tiến trình thoát với mã 1.\nE_RUN: ${EDGE_SHORT}`);
  assert.match(log, /Traceback \(most recent call last\)/);
});

test("BUG-2: @@ERROR có message mở đầu bằng traceback (canvas_tts str(e)) → còn mã và dòng ngoại lệ", async () => {
  const { call } = await failScript(stderrThenExit([err("E_TTS_ENGINE", TRACE.join("\n"))]));
  assert.equal(call.error, "Tiến trình thoát với mã 1.\nE_TTS_ENGINE: RuntimeError: không mở được …/vieneu");
});

test("BUG-2: tác vụ nền không có @@ERROR, in stderr edge-tts thật → một dòng ngoại lệ", async () => {
  const { body, call } = await failScript(`process.stderr.write(${JSON.stringify(EDGE_STDERR)}); process.exitCode = 1;`);
  assertNoTrace(body);
  assert.equal(call.error, `Tiến trình thoát với mã 1.\n${EDGE_CAUSE}`);
});

test("BUG-2: dub_video, lỗi script tự ghi (job.error) là traceback, kể cả bị cắt 500 ký tự", async () => {
  const js = `process.stdout.write(${JSON.stringify(`[Lỗi] ${EDGE_ERROR}\n`)}); process.exitCode = 1;`;
  const full = await failScript(js, { fail: () => EDGE_ERROR });
  assertNoTrace(full.body);
  assert.equal(full.call.error, `Tiến trình thoát với mã 1.\n${EDGE_SHORT}\n${EDGE_CAUSE}`);
  // pipeline/dub_video.py lưu str(exc)[:500]: traceback cụt, không còn dòng ngoại lệ.
  const cut = await failScript(js, { fail: () => EDGE_ERROR.slice(0, 500) });
  assertNoTrace(cut.body);
  assert.equal(cut.call.error, `Tiến trình thoát với mã 1.\n${EDGE_SHORT.split("\n")[0]}\n${EDGE_CAUSE}`);
});

test("BUG-2: Threads in @@RESULT ok:false → mã, câu lỗi và nguyên nhân của backend cuối, không phải dòng JSON thô", async () => {
  const result = {
    ok: false,
    success: false,
    error: {
      code: "ERR_TTS_SYNTHESIS_FAILED",
      message: 'All TTS backends failed for segment "post_p1"',
      details: { segmentId: "post_p1", fallbackHistory: [{ backend: "vieneu_onnx", reason: "x" }, { backend: "edge_tts", reason: `${EDGE_COMMAND}\n${EDGE_STDERR}` }] },
    },
  };
  const { body, call, log } = await failScript(`process.stdout.write(${JSON.stringify(`@@RESULT ${JSON.stringify(result)}\n`)}); process.exitCode = 1;`);
  assertNoTrace(body);
  assert.equal(call.error, `Tiến trình thoát với mã 1.\nERR_TTS_SYNTHESIS_FAILED: All TTS backends failed for segment "post_p1"\nedge_tts: ${EDGE_CAUSE}`);
  assert.match(log, /fallbackHistory/);
});

test("BUG-2: hàm đồng bộ, hàm nolog và lỗi đọc kết quả tác vụ cũng không trả traceback", async () => {
  const boom = async () => {
    throw new Error(EDGE_ERROR);
  };
  for (const def of [{ task: false }, { task: false, nolog: true }]) {
    const Fastify = (await import("fastify")).default;
    const { default: functionRoutes } = await import("../routes/functions.mjs");
    const app = Fastify();
    await functionRoutes(app, [{ name: "fake_sync", description: "x", parameters: {}, required: [], run: boom, module: "fake", ...def }], () => {});
    const res = await app.inject({ method: "POST", url: "/api/functions/call", payload: { name: "fake_sync", arguments: {} } });
    assertNoTrace(res.body);
    assert.equal(res.json().error, EDGE_SHORT);
    await app.close();
  }
  const { taskEvents } = await import("../lib/tasks.mjs");
  const { body, call } = await callTask(async () => ({ task_id: "t-result" }), {
    def: {
      result: () => {
        throw new Error(EDGE_ERROR);
      },
    },
    finish: () => taskEvents.emit("end", { task_id: "t-result", exit_code: 0, logs: [] }),
  });
  assertNoTrace(body);
  assert.equal(call.error, `Tác vụ xong nhưng không đọc được kết quả: ${EDGE_SHORT}`);
});

test("BUG-2: message nhiều dòng không có traceback giữ nguyên; SyntaxError không có dòng Traceback vẫn bỏ khung File", async () => {
  const { stripTrace } = await import("../lib/util.mjs");
  const plain = "E_DOC: Tài liệu cảnh sai\n- cảnh s1 thiếu lời đọc\n- File ảnh không tồn tại";
  assert.equal(stripTrace(plain), plain);
  const syntax = 'Command failed: python x.py\n  File "/home/user/x.py", line 1\n    def (:\n        ^\nSyntaxError: invalid syntax';
  assert.equal(stripTrace(syntax), "Command failed: python x.py\nSyntaxError: invalid syntax");
});
