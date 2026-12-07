/** HTTP /api/canvas/* và giao diện /canvas/. Route chỉ đọc request, gọi service. */
import { readFile } from "node:fs/promises";
import path from "node:path";
import send from "@fastify/send";
import fastifyStatic from "@fastify/static";
import { fileURLToPath } from "node:url";

const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "ui");
const LOCATE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "json-locate.mjs");
const IMAGE_ROUTE_LIMIT = 12_000_000; // ảnh 6 MB → base64 ≈ 8 MB; chừa chỗ để service trả E_IMAGE_BIG thay vì 413 chung của Fastify

export default async function canvasRoutes(app, _ctx, svc) {
  /** Lỗi nghiệp vụ (CanvasError có mã E_*) trả nguyên; lỗi lạ chỉ trả thông điệp chung, chi tiết vào log (không lộ đường dẫn/hệ thống). */
  const wrap = (fn) => async (req, reply) => {
    try { return await fn(req, reply); } catch (e) {
      const known = typeof e.code === "string" && e.code.startsWith("E_");
      const code = e.statusCode >= 400 ? e.statusCode : 500;
      if (!known && code >= 500) { req.log.error(e); return reply.code(500).send({ ok: false, error: "Lỗi nội bộ.", code: "E_INTERNAL" }); }
      return reply.code(code).send({ ok: false, error: e.message, code: known ? e.code : "E_REQUEST", ...(e.details?.length ? { details: e.details } : {}) });
    }
  };

  // Giao diện canvas: tệp tĩnh trong ui/ (không cần build Next). decorateReply:false để không đè reply.sendFile của web/out.
  await app.register(fastifyStatic, { root: UI_DIR, prefix: "/canvas/", decorateReply: false, cacheControl: true, maxAge: 0 });
  // Thuật toán dò lỗi JSON dùng chung với server: giao diện import đúng tệp này (không có bản chép).
  app.get("/canvas/json-locate.mjs", async (_req, reply) => reply.type("text/javascript; charset=utf-8").header("cache-control", "no-cache").send(await readFile(LOCATE_FILE, "utf8")));
  app.get("/canvas", async (_req, reply) => reply.redirect("/canvas/"));

  app.get("/api/canvas/nodes", async () => ({ ok: true, nodes: svc.nodeDefs() }));
  app.get("/api/canvas/projects", async () => ({ ok: true, projects: svc.list() }));
  app.post("/api/canvas/projects", wrap(async (req) => svc.create({ name: req.body?.name, sample: Boolean(req.body?.sample) })));
  app.get("/api/canvas/projects/:id", wrap(async (req) => svc.view(req.params.id)));
  app.put("/api/canvas/projects/:id/script", wrap(async (req) => svc.saveScript(req.params.id, req.body?.text)));
  app.post("/api/canvas/projects/import", {
    bodyLimit: 1_000_000,
    errorHandler: (err, _req, reply) => err.code === "FST_ERR_CTP_BODY_TOO_LARGE"
      ? reply.code(413).send({ ok: false, error: "Tệp JSON quá lớn (tối đa 1 MB).", code: "E_JUNO_BIG" })
      : err.code === "FST_ERR_CTP_INVALID_JSON_BODY" || err.statusCode === 400
        ? reply.code(400).send({ ok: false, error: "Nội dung gửi lên không phải JSON hợp lệ.", code: "E_JUNO_JSON" })
        : reply.code(err.statusCode >= 400 ? err.statusCode : 500).send({ ok: false, error: err.statusCode >= 400 ? err.message : "Lỗi nội bộ.", code: "E_REQUEST" }),
  }, wrap(async (req) => svc.importJuno(req.body ?? {})));
  app.put("/api/canvas/projects/:id/settings", wrap(async (req) => svc.saveSettings(req.params.id, req.body ?? {})));
  app.post("/api/canvas/projects/:id/assets", {
    bodyLimit: IMAGE_ROUTE_LIMIT,
    errorHandler: (err, _req, reply) => err.code === "FST_ERR_CTP_BODY_TOO_LARGE"
      ? reply.code(413).send({ ok: false, error: "Ảnh quá lớn (tối đa 6 MB).", code: "E_IMAGE_BIG" })
      : reply.code(err.statusCode >= 400 ? err.statusCode : 500).send({ ok: false, error: err.statusCode >= 400 ? err.message : "Lỗi nội bộ.", code: "E_REQUEST" }),
  }, wrap(async (req) => svc.addImage(req.params.id, req.body ?? {})));
  app.post("/api/canvas/projects/:id/assets/sample", wrap(async (req) => svc.addSampleImages(req.params.id)));
  app.delete("/api/canvas/projects/:id/assets/:name", wrap(async (req) => svc.removeImage(req.params.id, req.params.name)));
  app.post("/api/canvas/projects/:id/run", wrap(async (req) => svc.run(req.params.id, { from: req.body?.from, to: req.body?.to })));
  app.post("/api/canvas/projects/:id/stop", wrap(async (req) => svc.stop(req.params.id)));

  // Ảnh/video của dự án (có Range để tua video xem trước).
  app.route({ method: ["GET", "HEAD"], url: "/api/canvas/projects/:id/file/*", handler: wrap(async (req, reply) => {
    const { dir, name } = svc.filePath(req.params.id, req.params["*"]);
    const { statusCode, headers, stream, type } = await send(req.raw, encodeURIComponent(name), { root: dir, dotfiles: "allow" });
    if (type !== "file") return reply.code(404).send({ ok: false, error: "Không thấy tệp.", code: "E_FILE_NOT_FOUND" });
    return reply.code(statusCode).headers({ ...headers, "x-content-type-options": "nosniff" }).send(stream);
  }) });
}
