/** Đọc config dựng (giọng, tốc độ, edge-tts, thư mục brief). Không viết cứng đường dẫn máy trong mã. */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_CONFIG = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "config", "render.json");

const REQUIRED = { voice: "string", rate: "string", edgeTtsBin: "string", ttsConcurrency: "number", briefDir: "string", briefSchemaPath: "string", cacheTtlDays: "number" };

/** Thứ tự: tham số `file` > biến POLITICS_DAILY_CONFIG > config/render.json. Biến EDGE_TTS_BIN ghi đè edgeTtsBin. */
export async function loadRenderConfig(file = process.env.POLITICS_DAILY_CONFIG || DEFAULT_CONFIG) {
  let cfg;
  try { cfg = JSON.parse(await readFile(file, "utf8")); }
  catch (e) { throw new Error(`Không đọc được config dựng ${file}: ${e.message}`); }
  for (const [k, type] of Object.entries(REQUIRED)) {
    if (typeof cfg[k] !== type || (type === "string" && !cfg[k])) throw new Error(`Config dựng ${file}: thiếu hoặc sai kiểu "${k}" (cần ${type})`);
  }
  if (process.env.EDGE_TTS_BIN) cfg = { ...cfg, edgeTtsBin: process.env.EDGE_TTS_BIN };
  return cfg;
}

/** Dùng đường dẫn trong config nếu tồn tại, không thì gọi `edge-tts` trong PATH. */
export function resolveEdgeBin(cfg) {
  return cfg.edgeTtsBin && existsSync(cfg.edgeTtsBin) ? cfg.edgeTtsBin : "edge-tts";
}
