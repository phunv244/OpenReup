/**
 * K4: nhật ký tác vụ (last_task.log) phải ghi xong trước khi phát "end".
 * Lệnh ghi bất đồng bộ còn treo lúc "end" có thể tạo lại file trong khi after(cleanup) đang xóa thư mục -> ENOTEMPTY trên CI.
 * Test thay fs.appendFile bằng bản ghi trễ để lỗi xảy ra chắc chắn trên mã cũ; khôi phục sau khi mọi lệnh ghi trễ xong.
 */
import "./isolate.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { after, test } from "node:test";

const { TASK_LOG } = await import("../config.mjs");
const { spawnTask, taskEvents } = await import("../lib/tasks.mjs");

const realAppendFile = fs.appendFile;
const pending = new Set();
fs.appendFile = (...args) => {
  const p = new Promise((resolve) =>
    setTimeout(() => {
      const cb = args.at(-1);
      realAppendFile(...args.slice(0, -1), (err) => (pending.delete(p), resolve(), typeof cb === "function" && cb(err)));
    }, 30)
  );
  pending.add(p);
};
after(async () => {
  while (pending.size) await Promise.all(pending);
  fs.appendFile = realAppendFile;
});

/** Chạy 1 tác vụ node in các dòng cho trước; trả nội dung nhật ký đọc NGAY trong listener "end". */
function runAndReadLog(lines) {
  return new Promise((resolve, reject) => {
    const res = spawnTask("test_log", process.execPath, ["-e", lines.map((l) => `console.log(${JSON.stringify(l)})`).join(";")]);
    if (!res.ok || res.queued) return reject(new Error(`không chạy ngay được: ${JSON.stringify(res)}`));
    const onEnd = (ev) => {
      if (ev.task_id !== res.task_id) return;
      taskEvents.off("end", onEnd);
      resolve(fs.readFileSync(TASK_LOG, "utf8"));
    };
    taskEvents.on("end", onEnd);
  });
}

test("dòng cuối 'Tiến trình kết thúc' đã nằm trong last_task.log ngay khi phát end", async () => {
  const log = await runAndReadLog(["dong-1", "dong-2"]);
  assert.match(log, /Tiến trình kết thúc \(exit code: 0\)\./);
});

test("hai tác vụ liên tiếp: đúng thứ tự dòng, nhật ký tác vụ sau không lẫn dòng tác vụ trước", async () => {
  await runAndReadLog(["task-A-1", "task-A-2"]);
  const log = await runAndReadLog(["task-B-1", "task-B-2"]);
  const lines = log.trimEnd().split("\n").map((l) => l.replace(/^\[[^\]]*\] /, ""));
  assert.ok(!lines.some((l) => l.includes("task-A")), `lẫn dòng tác vụ trước:\n${log}`);
  assert.match(lines[0], /^Bắt đầu: /);
  assert.deepEqual(lines.slice(1), ["task-B-1", "task-B-2", "Tiến trình kết thúc (exit code: 0)."]);
});
