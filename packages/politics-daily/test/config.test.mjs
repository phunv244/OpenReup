import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadRenderConfig, resolveEdgeBin } from "../src/config.mjs";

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

test("edge-tts: đường dẫn config nếu tồn tại, không thì PATH; env ghi đè", async () => {
  assert.equal(resolveEdgeBin(valid), "edge-tts");
  assert.equal(resolveEdgeBin({ ...valid, edgeTtsBin: process.execPath }), process.execPath);
  process.env.EDGE_TTS_BIN = process.execPath;
  try { assert.equal((await loadRenderConfig(await write(valid))).edgeTtsBin, process.execPath); }
  finally { delete process.env.EDGE_TTS_BIN; }
});
