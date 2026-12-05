/**
 * Dịch vụ canvas: dự án + điều phối chạy workflow Kịch bản → Đọc lời → Ảnh/nguồn → Dựng video M1 → Xuất MP4.
 * - Node "sync" chạy ngay trong tiến trình server (nhẹ); node "task" (VieNeu, Remotion) đi qua spawnTask = hàng đợi chung, GPU tuần tự.
 * - Máy trạng thái theo sự kiện taskEvents "end": request /run trả ngay, giao diện không bị khoá.
 * - Trạng thái từng node nằm trong project.json (nodes.<id>.status: wait|run|done|error|skip) để mở lại dự án vẫn thấy.
 */
import fs, { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { isTaskActive, removeQueued, queue as taskQueue, spawnTask, stopTask, task as liveTask } from "../../lib/tasks.mjs";
import { CanvasError } from "./doc-builder.mjs";
import { DISABLED_NODES, NODE_BY_ID, PIPELINE, nodeDefs } from "./nodes/index.mjs";
import { VOICE_RE } from "./nodes/tts.mjs";
import { fromJunoScript } from "./juno-import.mjs";
import { JUNO_RATE } from "../../../packages/politics-daily/src/script-video/timing.mjs";
import { DEFAULT_SETTINGS, createProject, hasSource, isImageName, listAssets, listProjects, projectDir, readProject, readScript, readSource, removeProject, saveProject, sniffImage, writeScript, writeSource } from "./repo.mjs";
import { SAMPLE_SCRIPT, makeSampleImages } from "./samples.mjs";

const STAGE_TYPES = { tts: "canvas_tts", render: "script_to_video" };
const MAX_IMAGE_BYTES = 6_000_000;
const MAX_B64_CHARS = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/; // kiểm sau khi bỏ khoảng trắng; không có \s lồng nhau nên không ReDoS

/** Lấy mã lỗi từ dòng `@@ERROR {...}` trong log tác vụ; không có thì E_EXIT_<mã thoát>. */
export function errorFromLogs(logs, exitCode) {
  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const at = String(logs[i]).indexOf("@@ERROR ");
    if (at < 0) continue;
    try { const e = JSON.parse(logs[i].slice(at + 8)); return { code: String(e.code || "E_RUN"), message: String(e.message || "Lỗi không rõ"), details: e.details ?? [] }; } catch { /* dòng hỏng */ }
  }
  return { code: `E_EXIT_${exitCode ?? "STOP"}`, message: exitCode == null || exitCode === 130 ? "Tiến trình bị dừng." : `Tiến trình kết thúc với mã ${exitCode}.`, details: [] };
}
function resultFromLogs(logs) {
  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const at = String(logs[i]).indexOf("@@RESULT ");
    if (at < 0) continue;
    try { return JSON.parse(logs[i].slice(at + 9)); } catch { /* dòng hỏng */ }
  }
  return null;
}

export function createCanvasService({ onTaskEnd, makeImages = makeSampleImages } = {}) {
  /** projectId → { order: [node], i, runId, stop: bool, wait: {type,target} | null } */
  const active = new Map();

  const node = (p, id) => (p.nodes[id] ??= { status: "wait" });
  const ctxOf = (p) => ({ dir: projectDir(p.id), project: p, script: readScript(p.id), state: p });

  /** Đánh dấu dự án đang "chạy" nhưng không còn tác vụ nào (server khởi động lại) là lỗi, không để treo vĩnh viễn. */
  function heal(p) {
    if (p.run?.status === "running" && !active.has(p.id)) {
      p.run = { ...p.run, status: "error", ended_at: new Date().toISOString(), error: { code: "E_INTERRUPTED", message: "Lần chạy bị gián đoạn (server khởi động lại). Bấm Chạy để chạy lại." } };
      for (const n of Object.values(p.nodes)) if (n.status === "run") n.status = "error", n.error = p.run.error;
      saveProject(p);
    }
    return p;
  }

  // Server vừa khởi động: không có lượt chạy nào còn sống, mọi dự án "running" là tàn dư → đánh dấu E_INTERRUPTED ngay (không đợi mở dự án).
  const healAll = () => { for (const s of listProjects()) if (s.run_status === "running") { try { heal(readProject(s.id)); } catch { /* dự án hỏng: bỏ qua */ } } };
  healAll();

  function view(id) {
    const p = heal(readProject(id));
    const a = active.get(id);
    const live = a?.wait && liveTask.proc && liveTask.target === a.wait.target ? { pct: liveTask.progress.pct, label: liveTask.progress.label, node: a.order[a.i]?.id } : null;
    const queued = a?.wait ? taskQueue.findIndex((q) => q.target === a.wait.target) + 1 : 0;
    return { ok: true, project: p, script: readScript(id), assets: listAssets(id), source: hasSource(id), source_images: hasSource(id) ? (readSource(id)?.scenes?.length ?? 0) : 0, live, queue_position: queued || null, busy: Boolean(a) };
  }

  function fail(p, nodeId, err) {
    const e = { code: err.code ?? "E_RUN", message: err.message ?? String(err), details: err.details ?? [] };
    if (nodeId) Object.assign(node(p, nodeId), { status: "error", error: e, ended_at: new Date().toISOString() });
    p.run = { ...p.run, status: "error", ended_at: new Date().toISOString(), error: { ...e, node: nodeId } };
    active.delete(p.id);
    saveProject(p);
  }

  function finish(p) {
    p.run = { ...p.run, status: "done", ended_at: new Date().toISOString(), error: null };
    active.delete(p.id);
    saveProject(p);
  }

  /** Chạy node thứ a.i trở đi; dừng lại khi gặp node "task" (đợi sự kiện end) hoặc hết. */
  function advance(id) {
    const a = active.get(id);
    if (!a) return;
    let p = readProject(id);
    while (a.i < a.order.length) {
      if (a.stop) return fail(p, a.order[a.i].id, { code: "E_STOPPED", message: "Đã dừng theo yêu cầu." });
      const def = a.order[a.i], st = node(p, def.id);
      Object.assign(st, { status: "run", started_at: new Date().toISOString(), ended_at: null, error: null });
      saveProject(p);
      try {
        if (def.kind === "sync") {
          const r = def.run(ctxOf(p));
          Object.assign(st, { status: "done", ended_at: new Date().toISOString(), detail: r.detail ?? {} });
          if (r.output) p.output = r.output;
          saveProject(p);
          a.i += 1;
          continue;
        }
        const sp = def.spawn({ ...ctxOf(p), runId: a.runId });
        sp.prepare?.(fs);
        const target = `${id}:${def.id}`;
        if (isTaskActive(sp.type, target)) throw new CanvasError("E_BUSY", "Bước này đang chạy hoặc đã trong hàng đợi.", 409);
        const r = spawnTask(sp.type, sp.cmd, sp.args, target);
        if (r.ok === false) throw new CanvasError("E_QUEUE", r.error, 409);
        a.wait = { type: sp.type, target, taskId: r.task_id };
        st.queued = Boolean(r.queued);
        saveProject(p);
        return;
      } catch (e) {
        return fail(p, def.id, e);
      }
    }
    finish(p);
  }

  /** Tác vụ kết thúc → ghi kết quả node, chạy tiếp hoặc báo lỗi. */
  function onEnd(ev) {
    for (const [id, a] of active) {
      if (!a.wait || a.wait.target !== ev.target || a.wait.type !== ev.type) continue;
      const def = a.order[a.i], p = readProject(id);
      a.wait = null;
      if (a.stop) return fail(p, def.id, { code: "E_STOPPED", message: "Đã dừng theo yêu cầu." });
      if (ev.exit_code !== 0) return fail(p, def.id, errorFromLogs(ev.logs, ev.exit_code));
      const st = node(p, def.id);
      Object.assign(st, { status: "done", ended_at: new Date().toISOString(), queued: false, detail: def.done(resultFromLogs(ev.logs)) });
      saveProject(p);
      a.i += 1;
      return advance(id);
    }
  }
  onTaskEnd?.(onEnd);

  return {
    nodeDefs, view,
    list() { healAll(); return listProjects(); },
    async create({ name, sample = false } = {}) {
      const p = createProject(name);
      if (!sample) return view(p.id);
      try {
        writeScript(p.id, SAMPLE_SCRIPT);
        await makeImages(path.join(projectDir(p.id), "assets"));
      } catch (e) {
        removeProject(p.id); // không để lại dự án dở dang (kịch bản mẫu, 0 ảnh)
        throw new CanvasError("E_SAMPLE", "Không tạo được dự án mẫu (ảnh mẫu lỗi).", 500);
      }
      return view(p.id);
    },
    saveScript(id, text) {
      readProject(id);
      if (active.has(id)) throw new CanvasError("E_BUSY", "Đang chạy, chưa sửa kịch bản được (tránh lệch lời đọc đã làm).", 409);
      if (hasSource(id)) throw new CanvasError("E_SOURCE_LOCKED", "Dự án nạp từ JSON: chữ lấy từ tệp JSON, không sửa tại đây. Nạp JSON đã sửa thành dự án mới.", 409);
      writeScript(id, text); const p = readProject(id); saveProject(p); return view(id); },
    /** Nạp kịch bản JSON của Juno: kiểm hết đầu vào (adapter + quy tắc bước dựng) rồi TẠO DỰ ÁN MỚI, ghi input/source.json; không đụng dự án đang mở/output cũ. Trả thêm `warnings` (vd. ghi công đã rút gọn). */
    importJuno(body = {}) {
      const raw = body.json ?? body;
      const { doc, warnings, speechRate } = fromJunoScript(raw); // lỗi → ném trước khi tạo thư mục nào
      const json = typeof raw === "string" ? JSON.parse(raw) : raw;
      const p = createProject(String(typeof body.name === "string" && body.name.trim() ? body.name : doc.title).slice(0, 80));
      try {
        writeSource(p.id, json);
        p.settings = { ...DEFAULT_SETTINGS, ...p.settings, rate: speechRate ?? JUNO_RATE }; saveProject(p); // VieNeu đọc nhanh: bản tin Juno mặc định chậm 10 %
        writeScript(p.id, `# ${doc.title}\n\n${doc.scenes.map((s) => s.narration).join("\n\n")}\n`);
      } catch (e) { removeProject(p.id); throw e; }
      return { ...view(p.id), warnings };
    },
    saveSettings(id, body = {}) {
      const p = readProject(id);
      if (active.has(id)) throw new CanvasError("E_BUSY", "Đang chạy, chưa đổi cài đặt được.", 409);
      const voice = body.voice ?? p.settings.voice;
      if (typeof voice !== "string" || !VOICE_RE.test(voice.normalize("NFC"))) throw new CanvasError("E_VOICE", "Giọng phải dạng vieneu:<tên> (VieNeu cục bộ).", 400);
      const rate = body.rate ?? p.settings.rate ?? DEFAULT_SETTINGS.rate;
      if (typeof rate !== "string" || !/^[+-]\d{1,3}%$/.test(rate) || Math.abs(Number(rate.slice(0, -1))) > 50) throw new CanvasError("E_RATE", "Tốc độ đọc phải dạng \"-10%\" hoặc \"+5%\" (trong ±50%).", 400);
      p.settings = { ...DEFAULT_SETTINGS, ...p.settings, voice: voice.normalize("NFC"), rate };
      if (body.name != null) {
        if (typeof body.name !== "string") throw new CanvasError("E_ARG", "name phải là chuỗi.", 400);
        p.name = body.name.trim().slice(0, 80) || p.name;
      }
      saveProject(p);
      return view(id);
    },
    async addSampleImages(id) {
      readProject(id);
      await makeSampleImages(path.join(projectDir(id), "assets"));
      return view(id);
    },
    addImage(id, { name, data_base64 }) {
      readProject(id);
      if (active.has(id)) throw new CanvasError("E_BUSY", "Đang chạy, chưa thêm ảnh được.", 409);
      const base = path.basename(String(name || "")).normalize("NFC").replace(/[^\p{L}\p{N}._-]+/gu, "-");
      if (!isImageName(base)) throw new CanvasError("E_IMAGE_TYPE", "Chỉ nhận ảnh .png .jpg .jpeg .webp.", 400);
      const b64 = typeof data_base64 === "string" ? data_base64.replace(/\s+/g, "") : "";
      if (b64.length > MAX_B64_CHARS) throw new CanvasError("E_IMAGE_BIG", "Ảnh quá lớn (tối đa 6 MB).", 413);
      if (!B64_RE.test(b64)) throw new CanvasError("E_IMAGE_TYPE", "Dữ liệu ảnh không phải base64 hợp lệ.", 400);
      const buf = Buffer.from(b64, "base64");
      if (!buf.length) throw new CanvasError("E_IMAGE_EMPTY", "Tệp ảnh rỗng.", 400);
      if (buf.length > MAX_IMAGE_BYTES) throw new CanvasError("E_IMAGE_BIG", "Ảnh quá lớn (tối đa 6 MB).", 413);
      if (!sniffImage(buf)) throw new CanvasError("E_IMAGE_TYPE", "Nội dung không phải ảnh PNG/JPEG/WebP.", 400);
      const dir = path.join(projectDir(id), "assets");
      let file = path.join(dir, base);
      for (let n = 2; existsSync(file); n += 1) file = path.join(dir, `${path.parse(base).name}-${n}${path.extname(base)}`);
      writeFileSync(file, buf);
      return view(id);
    },
    removeImage(id, name) {
      readProject(id);
      if (active.has(id)) throw new CanvasError("E_BUSY", "Đang chạy, chưa xoá ảnh được.", 409);
      const file = path.join(projectDir(id), "assets", path.basename(String(name)));
      if (!isImageName(file) || !existsSync(file)) throw new CanvasError("E_IMAGE_NOT_FOUND", "Không thấy ảnh.", 404);
      fs.rmSync(file);
      return view(id);
    },
    /** from/to: id node đầu/cuối của lượt chạy (mặc định cả workflow). Node chưa bật → 400. */
    run(id, { from, to } = {}) {
      const p = readProject(id);
      for (const nid of [from, to].filter(Boolean)) {
        const dis = DISABLED_NODES.find((n) => n.id === nid);
        if (dis) throw new CanvasError("E_NODE_DISABLED", `${dis.label}: ${dis.reason}`, 400);
        if (!NODE_BY_ID.has(nid)) throw new CanvasError("E_NODE_UNKNOWN", `Không có node "${nid}".`, 400);
      }
      if (active.has(id)) throw new CanvasError("E_BUSY", "Dự án này đang chạy.", 409);
      const i0 = from ? PIPELINE.findIndex((n) => n.id === from) : 0, i1 = to ? PIPELINE.findIndex((n) => n.id === to) : PIPELINE.length - 1;
      if (i0 < 0 || i1 < i0) throw new CanvasError("E_RANGE", "Khoảng node không hợp lệ.", 400);
      const order = PIPELINE.slice(i0, i1 + 1);
      // Kiểm trước khi tốn vài phút TTS: chạy qua node Ảnh/nguồn mà chưa có ảnh nào.
      if (order.some((n) => n.id === "assets") && !hasSource(id) && !listAssets(id).length) throw new CanvasError("E_NO_IMAGES", "Dự án chưa có ảnh: thêm ít nhất 1 ảnh (hoặc ảnh mẫu) trước khi chạy.", 400);
      // Chạy từ giữa chừng: các node đứng trước phải đã xong.
      for (const prev of PIPELINE.slice(0, i0)) if (p.nodes[prev.id]?.status !== "done") throw new CanvasError("E_PREREQ", `Cần chạy xong "${prev.label}" trước.`, 400);
      for (const n of PIPELINE.slice(i0)) p.nodes[n.id] = { status: "wait" };
      if (i0 === 0) p.output = null;
      const runId = `r${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`;
      p.run = { id: runId, status: "running", started_at: new Date().toISOString(), ended_at: null, from: order[0].id, to: order.at(-1).id, error: null };
      saveProject(p);
      active.set(id, { order, i: 0, runId, stop: false, wait: null });
      advance(id);
      return view(id);
    },
    stop(id) {
      const a = active.get(id);
      if (!a) return view(id);
      a.stop = true;
      if (a.wait) {
        const q = taskQueue.find((x) => x.target === a.wait.target);
        if (q) removeQueued(q.id); // chưa chạy: bỏ khỏi hàng đợi → "end" phát ra, onEnd xử lý
        else if (liveTask.proc && liveTask.target === a.wait.target) stopTask();
      } else advance(id);
      return view(id);
    },
    filePath(id, rel) {
      readProject(id);
      const dir = projectDir(id), full = path.resolve(dir, String(rel));
      const r = path.relative(dir, full);
      if (!r || r.startsWith("..") || path.isAbsolute(r) || !/^(assets|output)\//.test(r.split(path.sep).join("/"))) throw new CanvasError("E_FILE", "Đường dẫn không hợp lệ.", 400);
      if (!existsSync(full)) throw new CanvasError("E_FILE_NOT_FOUND", "Không thấy tệp.", 404);
      return { dir: path.dirname(full), name: path.basename(full) };
    },
  };
}
