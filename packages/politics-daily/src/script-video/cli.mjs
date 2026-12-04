#!/usr/bin/env node
/**
 * node cli.mjs <input.json> [outRoot] [allowedDir...] — chạy script_to_video; in @@PROGRESS/@@RESULT/@@ERROR cho hàng đợi tác vụ của server.
 * outRoot mặc định ./downloads; allowedDir = thư mục tệp cục bộ/doc_path được phép.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { scriptToVideo } from "./run.mjs";

const file = process.argv[2];
if (!file) { console.error("usage: cli.mjs <input.json>"); process.exit(2); }
try {
  const raw = JSON.parse(await readFile(file, "utf8"));
  const outRoot = path.resolve(process.argv[3] ?? "downloads");
  const allowedDirs = process.argv.slice(4);
  console.log(`@@PROGRESS ${JSON.stringify({ pct: 1, label: "Bắt đầu dựng video từ kịch bản", eta: null, stage: 1 })}`);
  const result = await scriptToVideo(raw, { outRoot, allowedDirs, edgeBin: process.env.EDGE_TTS_BIN || undefined });
  console.log(`SAVED_FILE:::${path.join(path.basename(outRoot), path.relative(outRoot, result.mp4))}`);
  console.log(`@@PROGRESS ${JSON.stringify({ pct: 100, label: "Xong", eta: 0, stage: 1 })}`);
  console.log(`@@RESULT ${JSON.stringify(result)}`);
} catch (e) {
  console.error(`@@ERROR ${JSON.stringify({ code: e.code ?? "E_RUN", message: e.message, details: (e.details ?? []).slice(0, 10) })}`);
  process.exit(1);
}
