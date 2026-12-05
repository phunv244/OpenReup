/** Lưu dự án canvas: data/projects/<slug>-<thời gian>/{input,assets,output,project.json}. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { STORY_PROJECTS_DIR } from "../../config.mjs";
import { CanvasError, SCRIPT_TOTAL_MAX } from "./doc-builder.mjs";

export const SCHEMA = "openreup.canvas/1";
export const ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const IMG_RE = /\.(png|jpe?g|webp)$/i;
export const DEFAULT_SETTINGS = Object.freeze({ voice: "vieneu:Hải Đăng", rate: "+0%", aspect: "16:9" });

export const slugify = (s) => String(s || "du-an").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "du-an";
const stamp = (d = new Date()) => { const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

export const projectDir = (id) => {
  if (!ID_RE.test(String(id))) throw new CanvasError("E_PROJECT_ID", "Mã dự án không hợp lệ.", 400);
  return path.join(STORY_PROJECTS_DIR, id);
};
const jsonFile = (id) => path.join(projectDir(id), "project.json");

/** Ghi nguyên tử (tệp tạm + rename) để project.json không hỏng khi server dừng giữa chừng. */
export function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, file);
}

export function createProject(name) {
  const slug = slugify(name);
  let id = `${slug}-${stamp()}`;
  for (let n = 2; existsSync(projectDir(id)); n += 1) id = `${slug}-${stamp()}-${n}`;
  const dir = projectDir(id);
  for (const sub of ["input", "assets", "output"]) mkdirSync(path.join(dir, sub), { recursive: true });
  const now = new Date().toISOString();
  const project = { schema: SCHEMA, id, name: String(name || "Dự án mới").trim().slice(0, 80) || "Dự án mới", slug, created_at: now, updated_at: now, settings: { ...DEFAULT_SETTINGS }, nodes: {}, run: null, output: null };
  writeJson(jsonFile(id), project);
  writeFileSync(path.join(dir, "input", "script.txt"), "");
  return project;
}

export function readProject(id) {
  const f = jsonFile(id);
  if (!existsSync(f)) throw new CanvasError("E_PROJECT_NOT_FOUND", "Không thấy dự án.", 404);
  try { return JSON.parse(readFileSync(f, "utf8")); } catch { throw new CanvasError("E_PROJECT_CORRUPT", "project.json hỏng.", 500); }
}

export function saveProject(project) {
  project.updated_at = new Date().toISOString();
  writeJson(jsonFile(project.id), project);
  return project;
}

export function listProjects() {
  if (!existsSync(STORY_PROJECTS_DIR)) return [];
  return readdirSync(STORY_PROJECTS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && ID_RE.test(d.name) && existsSync(path.join(STORY_PROJECTS_DIR, d.name, "project.json")))
    .map((d) => { try { const p = readProject(d.name); return { id: p.id, name: p.name, created_at: p.created_at, updated_at: p.updated_at, run_status: p.run?.status ?? null, has_output: Boolean(p.output) }; } catch { return null; } })
    .filter(Boolean).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
}

export const readScript = (id) => { const f = path.join(projectDir(id), "input", "script.txt"); return existsSync(f) ? readFileSync(f, "utf8") : ""; };
export function writeScript(id, text) {
  if (typeof text !== "string") throw new CanvasError("E_ARG", "text phải là chuỗi.", 400);
  if (text.length > SCRIPT_TOTAL_MAX) throw new CanvasError("E_SCRIPT_LONG", "Kịch bản quá dài (tối đa 200 000 ký tự).", 413);
  writeFileSync(path.join(projectDir(id), "input", "script.txt"), text);
}

const sourceFile = (id) => path.join(projectDir(id), "input", "source.json");
export const hasSource = (id) => existsSync(sourceFile(id));
/** Kịch bản JSON của Juno đã nạp (nguyên bản), hoặc null nếu dự án dùng chữ thường. */
export function readSource(id) { return hasSource(id) ? JSON.parse(readFileSync(sourceFile(id), "utf8")) : null; }
export const writeSource = (id, json) => writeJson(sourceFile(id), json);

export function listAssets(id) {
  const dir = path.join(projectDir(id), "assets");
  return existsSync(dir) ? readdirSync(dir).filter((n) => IMG_RE.test(n)).sort().map((name) => ({ name, bytes: statSync(path.join(dir, name)).size })) : [];
}
export const isImageName = (n) => IMG_RE.test(n) && !path.basename(n).startsWith(".");
/** Loại ảnh theo magic bytes (không tin đuôi tệp): "png" | "jpg" | "webp" | null. */
export function sniffImage(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}
export const removeProject = (id) => rmSync(projectDir(id), { recursive: true, force: true });
