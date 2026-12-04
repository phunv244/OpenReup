/** HTTP /api/canvas/* và giao diện /canvas/. Route chỉ đọc request, gọi service. */
import path from "node:path";
import send from "@fastify/send";
import fastifyStatic from "@fastify/static";
import { fileURLToPath } from "node:url";

const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "ui");
const wrap = (fn) => async (req, reply) => {
  try { return await fn(req, reply); } catch (e) {
    const code = e.statusCode >= 400 ? e.statusCode : 500;
    return reply.code(code).send({ ok: false, error: e.message, code: e.code ?? "E_INTERNAL", ...(e.details?.length ? { details: e.details } : {}) });
  }
};

export default async function canvasRoutes(app, _ctx, svc) {
  // Giao diện canvas: tệp tĩnh trong ui/ (không cần build Next). decorateReply:false để không đè reply.sendFile của web/out.
  await app.register(fastifyStatic, { root: UI_DIR, prefix: "/canvas/", decorateReply: false, cacheControl: true, maxAge: 0 });
  app.get("/canvas", async (_req, reply) => reply.redirect("/canvas/"));

  app.get("/api/canvas/nodes", async () => ({ ok: true, nodes: svc.nodeDefs() }));
  app.get("/api/canvas/projects", async () => ({ ok: true, projects: svc.list() }));
  app.post("/api/canvas/projects", wrap(async (req) => svc.create({ name: req.body?.name, sample: Boolean(req.body?.sample) })));
  app.get("/api/canvas/projects/:id", wrap(async (req) => svc.view(req.params.id)));
  app.put("/api/canvas/projects/:id/script", wrap(async (req) => svc.saveScript(req.params.id, req.body?.text)));
  app.put("/api/canvas/projects/:id/settings", wrap(async (req) => svc.saveSettings(req.params.id, req.body ?? {})));
  app.post("/api/canvas/projects/:id/assets", wrap(async (req) => svc.addImage(req.params.id, req.body ?? {})));
  app.post("/api/canvas/projects/:id/assets/sample", wrap(async (req) => svc.addSampleImages(req.params.id)));
  app.delete("/api/canvas/projects/:id/assets/:name", wrap(async (req) => svc.removeImage(req.params.id, req.params.name)));
  app.post("/api/canvas/projects/:id/run", wrap(async (req) => svc.run(req.params.id, { from: req.body?.from, to: req.body?.to })));
  app.post("/api/canvas/projects/:id/stop", wrap(async (req) => svc.stop(req.params.id)));

  // Ảnh/video của dự án (có Range để tua video xem trước).
  app.route({ method: ["GET", "HEAD"], url: "/api/canvas/projects/:id/file/*", handler: wrap(async (req, reply) => {
    const { dir, name } = svc.filePath(req.params.id, req.params["*"]);
    const { statusCode, headers, stream, type } = await send(req.raw, encodeURIComponent(name), { root: dir, dotfiles: "allow" });
    if (type !== "file") return reply.code(404).send({ ok: false, error: "Không thấy tệp.", code: "E_FILE_NOT_FOUND" });
    return reply.code(statusCode).headers(headers).send(stream);
  }) });
}
