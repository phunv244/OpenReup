/** POST /api/video/script: gửi trùng job_id khi job còn chạy/chờ phải bị 409 và KHÔNG ghi đè input.json của job đó. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { setupApp } from "./helpers.mjs";

const { app, dir, cleanup } = await setupApp();
const { spawnTask, stopTask, queue } = await import("../lib/tasks.mjs");
after(async () => { queue.length = 0; stopTask(); await cleanup(); });

const post = (body) => app.inject({ method: "POST", url: "/api/video/script", payload: body });
const inputOf = (id) => path.join(dir, "downloads", "_s2v", "jobs", id, "input.json");

test("job_id trùng với job đang chờ: 409, input.json cũ giữ nguyên; job_id khác vẫn nhận", async () => {
  // chiếm hàng đợi để job video phải xếp hàng (không chạy CLI thật)
  assert.equal(spawnTask("test_block", process.execPath, ["-e", "setTimeout(()=>{},60000)"]).ok, true);
  const a = await post({ doc: { kind: "history", scenes: [] }, job_id: "dup-a" });
  assert.equal(a.statusCode, 200);
  assert.equal(a.json().queued, true);
  const before = fs.readFileSync(inputOf("dup-a"), "utf8");

  const again = await post({ doc: { kind: "video", scenes: [{ id: "khac" }] }, job_id: "dup-a" });
  assert.equal(again.statusCode, 409);
  assert.equal(fs.readFileSync(inputOf("dup-a"), "utf8"), before, "input.json của job đang chờ bị ghi đè");

  const b = await post({ doc: { kind: "history", scenes: [] }, job_id: "dup-b" });
  assert.equal(b.statusCode, 200);
  assert.ok(JSON.parse(fs.readFileSync(inputOf("dup-b"), "utf8")).doc);
  assert.equal(JSON.parse(fs.readFileSync(inputOf("dup-a"), "utf8")).doc.kind, "history");
});

test("job_id của job đã xong (input.json còn, không còn trong hàng đợi): 409, không ghi đè", async () => {
  const id = "done-a", file = inputOf(id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"doc":{"kind":"history"},"job_id":"done-a"}');
  const r = await post({ doc: { kind: "video", scenes: [{ id: "moi" }] }, job_id: id });
  assert.equal(r.statusCode, 409);
  assert.equal(fs.readFileSync(file, "utf8"), '{"doc":{"kind":"history"},"job_id":"done-a"}');
  const fresh = await post({ doc: { kind: "history", scenes: [] }, job_id: "done-b" }); // đối chứng: id chưa dùng vẫn nhận
  assert.equal(fresh.statusCode, 200);
});
