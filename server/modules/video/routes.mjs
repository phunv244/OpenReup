/** HTTP routes của module video (/api/video/*). */
import crypto from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DOWNLOADS_DIR, ROOT } from "../../config.mjs";
import { isTaskActive, spawnTask } from "../../lib/tasks.mjs";

export const CLI = path.join(ROOT, "packages", "politics-daily", "src", "script-video", "cli.mjs");
const JOB_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ARG_KEYS = ["doc", "doc_path", "aspect", "voice", "rate", "pacing", "concurrency"];

export default async function videoRoutes(app) {
  app.post("/api/video/script", async (req, reply) => {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    if ((body.doc == null) === (body.doc_path == null)) return reply.code(400).send({ ok: false, error: "ERR_VALIDATION_FAILED: cần đúng một trong doc hoặc doc_path." });
    if (body.job_id != null && !(typeof body.job_id === "string" && JOB_ID.test(body.job_id))) return reply.code(400).send({ ok: false, error: "ERR_VALIDATION_FAILED: job_id chỉ gồm A-Z a-z 0-9 _ - (≤ 64 ký tự)." });
    const jobId = body.job_id ?? `s2v-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    const dir = path.join(DOWNLOADS_DIR, "_s2v", "jobs", jobId);
    // Trùng job đang chạy/chờ: báo 409 TRƯỚC khi ghi, để input.json của job đó giữ nguyên. Từ đây tới spawnTask không có await nên không có request chen vào giữa.
    if (isTaskActive("script_to_video", jobId)) return reply.code(409).send({ ok: false, error: "Tác vụ này đang chạy hoặc đã có trong hàng đợi.", job_id: jobId });
    const input = path.join(dir, "input.json");
    // Job đã xong (hoặc đã từng chạy) còn input.json: không ghi đè, báo 409 để người gọi đổi job_id. `wx` chặn thêm ghi đè nếu hai tiến trình server cùng chạy.
    if (existsSync(input)) return reply.code(409).send({ ok: false, error: "job_id này đã được dùng (input.json còn trong thư mục job); đổi job_id.", job_id: jobId });
    mkdirSync(dir, { recursive: true });
    writeFileSync(input, JSON.stringify({ ...Object.fromEntries(ARG_KEYS.filter((k) => body[k] != null).map((k) => [k, body[k]])), job_id: jobId }), { flag: "wx" });
    const r = spawnTask("script_to_video", process.execPath, [CLI, input, DOWNLOADS_DIR, DOWNLOADS_DIR], jobId);
    return reply.code(r.ok === false ? 409 : 200).send({ ...r, job_id: jobId });
  });
}
