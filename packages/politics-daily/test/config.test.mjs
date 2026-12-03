import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DEFAULT_CONFIG, loadRenderConfig, requireBriefPaths, resolveEdgeBin } from "../src/config.mjs";

const valid = { voice: "v", rate: "+0%", edgeTtsBin: "/không/tồn/tại/edge-tts", ttsConcurrency: 2, briefDir: "/b", briefSchemaPath: "/s.json", cacheTtlDays: 7 };
const write = async (obj) => { const f = path.join(await mkdtemp(path.join(tmpdir(), "pd-cfg-")), "render.json"); await writeFile(f, JSON.stringify(obj)); return f; };

test("config mặc định trong repo hợp lệ", async () => {
  const cfg = await loadRenderConfig();
  assert.equal(cfg.voice, "vi-VN-HoaiMyNeural");
  assert.ok(cfg.ttsConcurrency >= 1);
});

test("config thiếu trường hoặc sai kiểu thì báo rõ tên trường", async () => {
  await assert.rejects(loadRenderConfig(await write({ ...valid, voice: undefined })), /"voice"/);
  await assert.rejects(loadRenderConfig(await write({ ...valid, ttsConcurrency: "2" })), /"ttsConcurrency"/);
  await assert.rejects(loadRenderConfig("/không/có/tệp.json"), /Không đọc được config/);
});

/** Chạy fn với biến môi trường đặt tạm, rồi trả lại đúng giá trị cũ (kể cả khi chưa đặt). */
async function withEnv(vars, fn) {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return await fn(); }
  finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}

test("edge-tts: đường dẫn config nếu tồn tại, không thì PATH; env ghi đè và được trả lại giá trị cũ", async () => {
  assert.equal(resolveEdgeBin(valid), "edge-tts");
  assert.equal(resolveEdgeBin({ ...valid, edgeTtsBin: process.execPath }), process.execPath);
  const before = process.env.EDGE_TTS_BIN;
  await withEnv({ EDGE_TTS_BIN: process.execPath }, async () => assert.equal((await loadRenderConfig(await write(valid))).edgeTtsBin, process.execPath));
  assert.equal(process.env.EDGE_TTS_BIN, before, "test phải trả lại EDGE_TTS_BIN như cũ");
  // Cả khi EDGE_TTS_BIN đã có sẵn trước test:
  await withEnv({ EDGE_TTS_BIN: "/giá/trị/cũ" }, async () => {
    await withEnv({ EDGE_TTS_BIN: process.execPath }, async () => {});
    assert.equal(process.env.EDGE_TTS_BIN, "/giá/trị/cũ");
  });
});

test("config mặc định không còn đường dẫn tuyệt đối của máy (/var/www/html, /home)", async () => {
  assert.doesNotMatch(await readFile(DEFAULT_CONFIG, "utf8"), /\/var\/www\/html|\/home\//);
  assert.equal(JSON.parse(await readFile(DEFAULT_CONFIG, "utf8")).edgeTtsBin, "edge-tts");
});

test("briefDir/briefSchemaPath: ${RESEARCH_DIR} lấy từ môi trường, đường dẫn tương đối tính từ thư mục config", async () => {
  await withEnv({ RESEARCH_DIR: "/tmp/rs" }, async () => {
    const cfg = await loadRenderConfig(DEFAULT_CONFIG);
    assert.equal(cfg.briefDir, "/tmp/rs/03-reports/politics-daily");
    assert.equal(cfg.briefSchemaPath, "/tmp/rs/04-library/politics-daily-brief.schema.json");
    assert.deepEqual(cfg.unresolved, []);
    assert.deepEqual(requireBriefPaths(cfg), { briefDir: cfg.briefDir, schemaPath: cfg.briefSchemaPath });
  });
  const f = await write({ ...valid, briefDir: "../b", briefSchemaPath: "s.json" });
  const cfg = await loadRenderConfig(f);
  assert.equal(cfg.briefDir, path.resolve(path.dirname(f), "../b"));
  assert.equal(cfg.briefSchemaPath, path.join(path.dirname(f), "s.json"));
});

test("thiếu RESEARCH_DIR: nạp config vẫn được nhưng đọc bản tin báo lỗi rõ tên biến", async () => {
  await withEnv({ RESEARCH_DIR: undefined }, async () => {
    const cfg = await loadRenderConfig(DEFAULT_CONFIG);
    assert.equal(cfg.briefDir, null);
    assert.deepEqual(cfg.unresolved, ["RESEARCH_DIR", "RESEARCH_DIR", "RESEARCH_DIR"]); // briefDir, briefSchemaPath, geoVnmDir
    assert.equal(cfg.geoVnmDir, null);
    assert.throws(() => requireBriefPaths(cfg), /RESEARCH_DIR/);
  });
});
