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
