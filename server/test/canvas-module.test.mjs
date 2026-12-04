/** Module canvas: bộ tách câu khớp M1, dựng doc cảnh, API dự án, node chưa bật, chống đi ra ngoài thư mục dự án. Không chạy VieNeu/Remotion thật. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { setupApp } from "./helpers.mjs";

const { app, cleanup } = await setupApp();
after(cleanup);
const { splitSentences, parseScript, buildSceneDoc, sentencesOf, CanvasError } = await import("../modules/canvas/doc-builder.mjs");
const { splitSentences: m1Split } = await import("../../packages/politics-daily/src/script-video/narrate.mjs");

const j = async (method, url, payload) => { const r = await app.inject({ method, url, payload }); return { status: r.statusCode, body: r.json() }; };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64").toString("base64");

test("splitSentences giống hệt bộ tách của M1 (khoá cache TTS phụ thuộc vào đây)", () => {
  for (const t of ["Xin chào. Bạn khoẻ không? Tốt!", "Một câu không dấu chấm", "A…  B.\n\nC  d. E", "", "  Hết.  "]) assert.deepEqual(splitSentences(t), m1Split(t));
});

test("parseScript: tiêu đề # và đoạn cách nhau dòng trống", () => {
  const r = parseScript("# Tên\n\nĐoạn một. Câu hai.\n\nĐoạn ba.");
  assert.equal(r.title, "Tên");
  assert.equal(r.paragraphs.length, 2);
});

test("buildSceneDoc: lỗi có mã khi thiếu chữ/ảnh, đủ thì mỗi đoạn một cảnh", () => {
  assert.throws(() => buildSceneDoc([], ["a.png"], { voice: "x" }), (e) => e instanceof CanvasError && e.code === "E_SCRIPT_EMPTY");
  assert.throws(() => buildSceneDoc(["Một."], [], { voice: "x" }), (e) => e.code === "E_NO_IMAGES");
  const paras = ["Câu một. Câu hai.", "Câu ba."];
  const doc = buildSceneDoc(paras, ["/x/a.png", "/x/b.png"], { voice: "x" });
  assert.equal(doc.scenes.length, 2);
  assert.equal(sentencesOf(paras).length, 3);
});

test("API: tạo dự án mẫu → thư mục có input/assets/output + project.json, mở lại được", async () => {
  const c = await j("POST", "/api/canvas/projects", { name: "Thử nghiệm", sample: true });
  assert.equal(c.status, 200);
  const id = c.body.project.id;
  assert.match(id, /^thu-nghiem-\d{8}-\d{6}$/);
  assert.ok(c.body.script.length > 50);
  assert.equal(c.body.assets.length, 4);
  const list = await j("GET", "/api/canvas/projects");
  assert.ok(list.body.projects.some((p) => p.id === id));
  const again = await j("GET", `/api/canvas/projects/${id}`);
  assert.ok(!again.body.project.nodes.script || again.body.project.nodes.script.status === "wait");
  const { projectDir } = await import("../modules/canvas/repo.mjs");
  for (const f of ["input", "assets", "output", "project.json"]) assert.ok(existsSync(path.join(projectDir(id), f)), f);
  assert.equal(again.body.busy, false);
});

test("API: node chưa bật không chạy được (400 E_NODE_DISABLED), node lạ 400", async () => {
  const id = (await j("POST", "/api/canvas/projects", { name: "Khoá", sample: true })).body.project.id;
  for (const n of ["muse", "gemini", "login", "publish", "paid"]) {
    const r = await j("POST", `/api/canvas/projects/${id}/run`, { from: n, to: n });
    assert.equal(r.status, 400); assert.equal(r.body.code, "E_NODE_DISABLED");
  }
  assert.equal((await j("POST", `/api/canvas/projects/${id}/run`, { from: "zzz" })).body.code, "E_NODE_UNKNOWN");
  const nodes = (await j("GET", "/api/canvas/nodes")).body.nodes;
  assert.equal(nodes.filter((n) => !n.enabled).length, 5);
});

test("API: chạy từ giữa khi bước trước chưa xong → E_PREREQ; kịch bản trống/ giọng sai/ ảnh sai bị từ chối", async () => {
  const id = (await j("POST", "/api/canvas/projects", { name: "Kiểm" })).body.project.id;
  assert.equal((await j("POST", `/api/canvas/projects/${id}/run`, { from: "render" })).body.code, "E_PREREQ");
  assert.equal((await j("PUT", `/api/canvas/projects/${id}/settings`, { voice: "edge:abc" })).body.code, "E_VOICE");
  assert.equal((await j("POST", `/api/canvas/projects/${id}/assets`, { name: "a.exe", data_base64: PNG })).body.code, "E_IMAGE_TYPE");
  assert.equal((await j("POST", `/api/canvas/projects/${id}/assets`, { name: "a.png", data_base64: "" })).body.code, "E_IMAGE_EMPTY");
  const up = await j("POST", `/api/canvas/projects/${id}/assets`, { name: "Ảnh 1.png", data_base64: PNG });
  assert.equal(up.body.assets.length, 1);
  const run = await j("POST", `/api/canvas/projects/${id}/run`, { from: "script", to: "script" }); // script rỗng → lỗi có mã, không treo
  assert.equal(run.status, 200);
  const v = (await j("GET", `/api/canvas/projects/${id}`)).body;
  assert.equal(v.project.nodes.script.status, "error");
  assert.equal(v.project.nodes.script.error.code, "E_SCRIPT_EMPTY");
  assert.equal((await j("DELETE", `/api/canvas/projects/${id}/assets/${encodeURIComponent(up.body.assets[0].name)}`)).body.assets.length, 0);
});

test("API: chống đi ra ngoài thư mục dự án (mã dự án, đường dẫn tệp)", async () => {
  const id = (await j("POST", "/api/canvas/projects", { name: "An toàn", sample: true })).body.project.id;
  assert.equal((await j("GET", "/api/canvas/projects/..%2F..%2Fetc")).status, 400);
  for (const p of ["assets/../project.json", "input/script.txt", "..%2F..%2Fproject.json", "%2Fetc%2Fpasswd"]) {
    const r = await app.inject({ method: "GET", url: `/api/canvas/projects/${id}/file/${p}` });
    assert.ok(r.statusCode === 400 || r.statusCode === 404, `${p} → ${r.statusCode}`);
  }
  const ok = await app.inject({ method: "GET", url: `/api/canvas/projects/${id}/file/assets/mau-1.png` });
  assert.equal(ok.statusCode, 200);
});

test("UI tĩnh phục vụ ở /canvas/ và /canvas chuyển hướng", async () => {
  const r = await app.inject({ method: "GET", url: "/canvas/" });
  assert.equal(r.statusCode, 200);
  assert.match(r.body, /canvas\.js/);
  assert.equal((await app.inject({ method: "GET", url: "/canvas" })).statusCode, 302);
});

const upload = (id, name, buf) => j("POST", `/api/canvas/projects/${id}/assets`, { name, data_base64: buf.toString("base64") });

test("ảnh: >6 MB trả E_IMAGE_BIG (không bị body limit 413 chung chặn), đúng 6 MB còn nhận", async () => {
  const id = (await j("POST", "/api/canvas/projects", { name: "Ảnh lớn" })).body.project.id;
  const head = Buffer.from(PNG, "base64");
  for (const bytes of [6_100_000, 7_000_000, 9_000_000]) {
    const r = await upload(id, "big.png", Buffer.concat([head, Buffer.alloc(bytes - head.length)]));
    assert.equal(r.status, 413, String(bytes)); assert.equal(r.body.code, "E_IMAGE_BIG", String(bytes));
  }
  assert.equal((await upload(id, "ok.png", Buffer.concat([head, Buffer.alloc(5_900_000)]))).status, 200);
});

test("ảnh: kiểm magic bytes, từ chối tệp giả/base64 hỏng/tên chỉ có đuôi; chấp nhận png/jpg/webp thật", async () => {
  const id = (await j("POST", "/api/canvas/projects", { name: "Ảnh giả" })).body.project.id;
  for (const [name, buf] of [["evil.png", Buffer.from("<html><script>alert(1)</script></html>")], ["x.jpg", Buffer.from("hello")], ["y.webp", Buffer.from("RIFF0000WAVE")]]) {
    const r = await upload(id, name, buf);
    assert.equal(r.status, 400, name); assert.equal(r.body.code, "E_IMAGE_TYPE", name);
  }
  assert.equal((await j("POST", `/api/canvas/projects/${id}/assets`, { name: "a.png", data_base64: "%%%%not base64!!" })).body.code, "E_IMAGE_TYPE");
  assert.equal((await upload(id, ".png", Buffer.from(PNG, "base64"))).body.code, "E_IMAGE_TYPE");
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]), webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]);
  assert.equal((await upload(id, "a.png", Buffer.from(PNG, "base64"))).status, 200);
  assert.equal((await upload(id, "b.jpg", jpg)).status, 200);
  assert.equal((await upload(id, "c.webp", webp)).status, 200);
  assert.equal((await j("GET", `/api/canvas/projects/${id}`)).body.assets.length, 3, "tệp giả không được ghi vào assets/");
  const f = await app.inject({ method: "GET", url: `/api/canvas/projects/${id}/file/assets/a.png` });
  assert.equal(f.headers["x-content-type-options"], "nosniff");
});

test("dự án mẫu không phụ thuộc ffmpeg: PNG dự phòng hợp lệ", async () => {
  const { gradientPng } = await import("../modules/canvas/samples.mjs");
  const { sniffImage } = await import("../modules/canvas/repo.mjs");
  const png = gradientPng("0x1e3a5f", "0x5fd8c4", 64, 36);
  assert.equal(sniffImage(png), "png");
  assert.equal(png.readUInt32BE(16), 64); assert.equal(png.readUInt32BE(20), 36);
});

test("đang chạy: sửa kịch bản bị chặn E_BUSY (tránh lệch cache TTS → edge-tts qua mạng); dừng xong thì sửa được", async () => {
  const { createCanvasService } = await import("../modules/canvas/service.mjs");
  const svc = createCanvasService({ onTaskEnd: () => {} }); // không nghe sự kiện end → lượt chạy ở lại trạng thái chạy, xác định
  const id = (await svc.create({ name: "Khoá sửa" })).project.id;
  svc.saveScript(id, "Một câu để đọc.");
  svc.run(id, { from: "script", to: "tts" });
  try {
    assert.throws(() => svc.saveScript(id, "Câu khác."), (e) => e.code === "E_BUSY" && e.statusCode === 409);
    assert.throws(() => svc.run(id, {}), (e) => e.code === "E_BUSY");
  } finally { svc.stop(id); }
});

test("chạy cả workflow khi chưa có ảnh bị chặn ngay ở Start (E_NO_IMAGES), không tốn TTS", async () => {
  const id = (await j("POST", "/api/canvas/projects", { name: "Thiếu ảnh" })).body.project.id;
  await j("PUT", `/api/canvas/projects/${id}/script`, { text: "Một câu." });
  const r = await j("POST", `/api/canvas/projects/${id}/run`, {});
  assert.equal(r.status, 400); assert.equal(r.body.code, "E_NO_IMAGES");
  assert.equal((await j("GET", `/api/canvas/projects/${id}`)).body.project.run, null);
});

test("lỗi lạ trả 500 chung, không lộ thông điệp hệ thống; name sai kiểu 400", async () => {
  const id = (await j("POST", "/api/canvas/projects", { name: "Lỗi lạ" })).body.project.id;
  const r = await j("PUT", `/api/canvas/projects/${id}/settings`, { name: { toString: 1 } });
  assert.equal(r.status, 400); assert.equal(r.body.code, "E_ARG");
  const bad = await j("PUT", `/api/canvas/projects/${id}/settings`, { voice: { toString: 1 } });
  assert.ok(bad.status < 500, JSON.stringify(bad.body));
});

test("heal: dự án 'running' còn sót sau restart được đánh dấu E_INTERRUPTED ngay ở danh sách", async () => {
  const { createCanvasService } = await import("../modules/canvas/service.mjs");
  const { readProject, saveProject } = await import("../modules/canvas/repo.mjs");
  const id = (await j("POST", "/api/canvas/projects", { name: "Treo" })).body.project.id;
  const p = readProject(id); p.run = { id: "r1", status: "running" }; saveProject(p);
  createCanvasService({ onTaskEnd: () => {} }); // mô phỏng server khởi động lại
  assert.equal(readProject(id).run.error.code, "E_INTERRUPTED");
  assert.equal((await j("GET", "/api/canvas/projects")).body.projects.find((x) => x.id === id).run_status, "error");
});

test("tạo dự án mẫu lỗi ảnh: không để lại dự án dở dang, trả E_SAMPLE", async () => {
  const { createCanvasService } = await import("../modules/canvas/service.mjs");
  const before = (await j("GET", "/api/canvas/projects")).body.projects.length;
  const svc = createCanvasService({ onTaskEnd: () => {}, makeImages: async () => { throw new Error("spawn /secret/path ENOENT"); } });
  await assert.rejects(svc.create({ name: "Mẫu hỏng", sample: true }), (e) => e.code === "E_SAMPLE" && !/secret/.test(e.message));
  assert.equal((await j("GET", "/api/canvas/projects")).body.projects.length, before);
});

test("N1: base64 100k khoảng trắng + '!' không gây ReDoS: 400 E_IMAGE_TYPE dưới 1 s; base64 có xuống dòng vẫn nhận", async () => {
  const id = (await j("POST", "/api/canvas/projects", { name: "ReDoS" })).body.project.id;
  const t0 = Date.now();
  const r = await j("POST", `/api/canvas/projects/${id}/assets`, { name: "a.png", data_base64: " ".repeat(100_000) + "!" });
  assert.equal(r.status, 400); assert.equal(r.body.code, "E_IMAGE_TYPE");
  assert.ok(Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
  const wrapped = PNG.replace(/(.{20})/g, "$1\n");
  assert.equal((await j("POST", `/api/canvas/projects/${id}/assets`, { name: "b.png", data_base64: wrapped })).status, 200);
});

test("N2: thêm ảnh khi dự án đang chạy bị chặn E_BUSY (như xoá ảnh)", async () => {
  const { createCanvasService } = await import("../modules/canvas/service.mjs");
  const svc = createCanvasService({ onTaskEnd: () => {} });
  const id = (await svc.create({ name: "Khoá ảnh" })).project.id;
  svc.saveScript(id, "Một câu để đọc.");
  svc.run(id, { from: "script", to: "tts" });
  try {
    assert.throws(() => svc.addImage(id, { name: "a.png", data_base64: PNG }), (e) => e.code === "E_BUSY" && e.statusCode === 409);
    assert.throws(() => svc.removeImage(id, "a.png"), (e) => e.code === "E_BUSY");
  } finally { svc.stop(id); }
  // dự án rảnh vẫn thêm được ảnh (đường API ở các test trên)
});
