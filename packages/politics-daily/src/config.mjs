/** Đọc config dựng (giọng, tốc độ, edge-tts, thư mục brief). Không viết cứng đường dẫn máy trong mã. */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_CONFIG = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "config", "render.json");

const REQUIRED = { voice: "string", rate: "string", edgeTtsBin: "string", ttsConcurrency: "number", briefDir: "string", briefSchemaPath: "string", cacheTtlDays: "number" };

/** Danh sách loại trừ nội dung (tin một nguồn…). Thiếu → rỗng; sai kiểu → lỗi rõ. */
export function normalizeExclude(ex = {}, file = "config") {
  const out = {};
  for (const k of ["sourceIds", "visualIds", "bannedTerms"]) {
    const v = ex?.[k] ?? [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !x.trim())) throw new Error(`Config dựng ${file}: exclude.${k} phải là mảng chuỗi không rỗng`);
    out[k] = v.map((x) => x.trim());
  }
  // Lý do loại trừ (ghi vào credits.json/build-report.json); bắt buộc khi có gì bị loại.
  const reason = typeof ex?.reason === "string" ? ex.reason.trim() : "";
  if ((out.sourceIds.length || out.visualIds.length) && !reason) throw new Error(`Config dựng ${file}: exclude.reason bắt buộc khi có sourceIds/visualIds`);
  out.reason = reason;
  return out;
}

const PATH_FIELDS = ["briefDir", "briefSchemaPath"];
/** Đường dẫn không bắt buộc: có trong config thì cũng mở rộng `${VAR}` (geoVnmDir: bộ Natural Earth góc nhìn Việt Nam). */
const OPTIONAL_PATH_FIELDS = ["geoVnmDir"];

/** Mở rộng `${VAR}` bằng biến môi trường; biến chưa đặt thì trả null (báo muộn, đúng chỗ cần dùng, xem requireBriefPaths). */
function expandEnv(value) {
  let missing = false;
  const out = value.replace(/\$\{([A-Z_][A-Z0-9_]*)\}/g, (_, name) => { if (!process.env[name]) { missing = name; return ""; } return process.env[name]; });
  return missing ? { missing } : out;
}

/**
 * Thứ tự: tham số `file` > biến POLITICS_DAILY_CONFIG > config/render.json. Biến EDGE_TTS_BIN ghi đè edgeTtsBin.
 * briefDir/briefSchemaPath: `${RESEARCH_DIR}` lấy từ môi trường; đường dẫn tương đối tính từ thư mục chứa config.
 * Biến chưa đặt → trường đó là null và tên biến nằm trong `cfg.unresolved`.
 */
export async function loadRenderConfig(file = process.env.POLITICS_DAILY_CONFIG || DEFAULT_CONFIG) {
  let cfg;
  try { cfg = JSON.parse(await readFile(file, "utf8")); }
  catch (e) { throw new Error(`Không đọc được config dựng ${file}: ${e.message}`); }
  for (const [k, type] of Object.entries(REQUIRED)) {
    if (typeof cfg[k] !== type || (type === "string" && !cfg[k])) throw new Error(`Config dựng ${file}: thiếu hoặc sai kiểu "${k}" (cần ${type})`);
  }
  cfg = { ...cfg, exclude: normalizeExclude(cfg.exclude, file), unresolved: [] };
  for (const k of [...PATH_FIELDS, ...OPTIONAL_PATH_FIELDS.filter((x) => typeof cfg[x] === "string")]) {
    const v = expandEnv(cfg[k]);
    if (typeof v === "object") { cfg.unresolved.push(v.missing); cfg[k] = null; }
    else cfg[k] = path.resolve(path.dirname(file), v);
  }
  if (process.env.EDGE_TTS_BIN) cfg = { ...cfg, edgeTtsBin: process.env.EDGE_TTS_BIN };
  return cfg;
}

/** Dùng đường dẫn trong config nếu tồn tại, không thì gọi `edge-tts` trong PATH. */
export function resolveEdgeBin(cfg) {
  return cfg.edgeTtsBin && existsSync(cfg.edgeTtsBin) ? cfg.edgeTtsBin : "edge-tts";
}

/** Ném lỗi rõ khi cần đọc bản tin Research mà chưa cấu hình đường dẫn (thiếu biến môi trường). */
export function requireBriefPaths(cfg) {
  if (!cfg.briefDir || !cfg.briefSchemaPath) throw new Error(`Chưa cấu hình thư mục bản tin Research: đặt biến môi trường ${[...new Set(cfg.unresolved)].join(", ") || "RESEARCH_DIR"} hoặc sửa briefDir/briefSchemaPath trong config.`);
  return { briefDir: cfg.briefDir, schemaPath: cfg.briefSchemaPath };
}
