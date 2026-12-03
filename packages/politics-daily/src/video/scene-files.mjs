/**
 * Gắn tệp thật vào cảnh image/video: tìm `<meta.visual_ref>.<đuôi>` trong các thư mục media đã tải/cắt.
 * Không đổi `doc` gốc; cảnh không có tệp được liệt kê ở `missing` (người gọi quyết định lỗi hay dùng thẻ thay thế).
 */
import { access } from "node:fs/promises";
import path from "node:path";

export const FILE_EXT = Object.freeze({ image: [".jpg", ".jpeg", ".png", ".webp"], video: [".mp4"] });
const REF = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

async function find(dirs, ref, exts) {
  for (const d of dirs) for (const e of exts) {
    const f = path.join(d, ref + e);
    try { await access(f); return f; } catch { /* thử tiếp */ }
  }
  return null;
}

/** @returns {Promise<{ doc: object, attached: number, missing: { scene_id: string, ref: string|null, reason: string }[] }>} */
export async function attachSceneFiles(doc, { mediaDirs }) {
  if (!Array.isArray(mediaDirs) || !mediaDirs.length) throw Object.assign(new Error("scene-files: thiếu mediaDirs"), { code: "E_ARG" });
  const dirs = mediaDirs.map((d) => path.resolve(d)), missing = [];
  let attached = 0;
  const scenes = [];
  for (const s of doc.scenes) {
    const exts = FILE_EXT[s.type];
    if (!exts) { scenes.push(s); continue; }
    const ref = s.meta?.visual_ref ?? null;
    if (typeof ref !== "string" || !REF.test(ref)) { missing.push({ scene_id: s.id, ref, reason: "visual_ref thiếu hoặc có ký tự không hợp lệ" }); scenes.push(s); continue; }
    const file = await find(dirs, ref, exts);
    if (!file) { missing.push({ scene_id: s.id, ref, reason: `không thấy ${ref}${exts[0]}… trong mediaDirs` }); scenes.push(s); continue; }
    attached++;
    scenes.push({ ...s, file });
  }
  return { doc: { ...doc, scenes }, attached, missing };
}
