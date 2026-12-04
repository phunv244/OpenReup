/**
 * script_to_video: biến tham chiếu hình thành tệp cục bộ trước khi validate/dựng.
 *  - image/video có URL Wikimedia → resolveAssets (kiểm nguồn + giấy phép, cache, cắt khung ngang); clip .webm/.ogv… → mp4 H.264 qua prepareBroll;
 *  - image/video là tệp cục bộ (trong allowedDirs) → dùng thẳng, clip không phải .mp4 cũng được chuyển;
 *  - map → renderMapSvg(map.spec) → PNG → map.file, credit Natural Earth.
 * Không ghi đè doc gốc.
 */
import { constants as fsc } from "node:fs";
import { access, copyFile, mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { prepareBroll } from "../media/broll.mjs";
import { CREDIT_TEXT, MAP_STYLE, loadGeo, loadGeoVnm, rasterizeSvg, renderMapSvg } from "../media/map.mjs";
import { resolveAssets } from "../media/resolve.mjs";
import { ScriptVideoError } from "./input.mjs";

export const isUrl = (s) => /^https?:\/\//i.test(String(s));
const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";

/** Kiểm sớm (trước TTS/media): mọi image/video cục bộ phải có tệp thật. Thiếu → E_FILE, details[] = [{ scene_id, visual_ref, path, reason }]. */
export async function checkLocalFiles(doc) {
  const missing = [];
  for (const s of doc.scenes) {
    if ((s?.type !== "image" && s?.type !== "video") || typeof s.image !== "string" || isUrl(s.image)) continue;
    try {
      const p = path.resolve(s.image);
      if (!(await stat(p)).isFile()) throw Object.assign(new Error("không phải tệp"), { code: "ENOTFILE" });
      await access(p, fsc.R_OK); // chmod 000: stat qua nhưng ffmpeg đọc không được → nổ muộn sau TTS
    }
    catch (e) { missing.push({ scene_id: s.id, visual_ref: s.meta?.visual_ref ?? s.id, path: s.image, reason: e.code === "ENOENT" ? "không tồn tại" : e.code === "ENOTFILE" ? "không phải tệp" : `không đọc được (${e.code ?? "lỗi"})` }); }
  }
  if (missing.length) throw new ScriptVideoError("E_FILE", `tệp cục bộ không dùng được: ${missing.slice(0, 5).map((m) => `${m.scene_id} ${m.path} (${m.reason})`).join("; ")}`, missing);
}

/** Chuyển clip sang mp4 trong `mediaDir`; bỏ qua nếu bản mp4 đã có và mới hơn nguồn (cache theo mtime). Lỗi → E_FILE kèm visual_ref. */
export async function normalizeClip(src, { mediaDir, ref, allowedDirs = [], convert = prepareBroll }) {
  if (path.extname(src).toLowerCase() === ".mp4") return src;
  const out = path.join(mediaDir, `${ref}.mp4`);
  const fresh = await Promise.all([stat(out), stat(src)]).then(([o, s]) => o.mtimeMs >= s.mtimeMs, () => false);
  if (fresh) return out;
  try { await convert(src, out, { allowedDir: [mediaDir, ...allowedDirs.map((d) => path.resolve(d))], aspect: "16:9" }); } catch (e) { throw new ScriptVideoError("E_FILE", `không chuyển được clip ${ref} sang mp4: ${e.message}`, [{ visual_ref: ref }]); }
  return out;
}

/**
 * @param {object} doc
 * @param {{ workDir: string, cacheDir?: string, allowedDirs?: string[], geoVnmDir?: string, deps?: { resolve?: Function, rasterize?: Function, convert?: Function, geo?: object, geoVnm?: object } }} o
 * @returns {Promise<{ doc: object, credits: object[], warnings: object[], allowedDirs: string[], timings: { media: number, map: number } }>}
 */
export async function prepareMedia(doc, { workDir, cacheDir = path.join(workDir, "cache"), allowedDirs = [], geoVnmDir, deps = {} }) {
  const mediaDir = path.join(workDir, "media"), mapDir = path.join(workDir, "maps");
  await mkdir(mediaDir, { recursive: true });
  const warnings = [], credits = [], files = new Map(), timings = { media: 0, map: 0 };
  const resolve = deps.resolve ?? resolveAssets;

  let t = performance.now();
  const assets = [];
  doc.scenes.forEach((s, i) => {
    if ((s.type !== "image" && s.type !== "video") || !isUrl(s.image)) return;
    const c = s.credit ?? {};
    assets.push({ id: `${String(i).padStart(3, "0")}-${slug(s.id)}`, kind: s.type, file_url: s.image, license: c.license, license_url: c.license_url, author: c.author, source_page: c.source_page, _scene: s.id });
  });
  if (assets.length) {
    const r = await resolve(assets.map(({ _scene, ...a }) => a), { cacheDir, mediaDir, strict: true });
    for (const a of assets) files.set(a._scene, r.files.get(a.id));
    credits.push(...r.credits.map((c) => ({ ...c, scene_id: assets.find((a) => a.id === c.id)?._scene })));
    warnings.push(...r.report.warnings.map((w) => ({ code: "media_warning", scene_id: assets.find((a) => a.id === w.id)?._scene, message: w.warning })));
  }
  const scenes = [];
  for (const s of doc.scenes) {
    if (s.type !== "image" && s.type !== "video") { scenes.push(s); continue; }
    let file = files.get(s.id) ?? (isUrl(s.image) ? null : path.resolve(s.image));
    if (!file) throw new ScriptVideoError("E_MEDIA", `cảnh ${s.id}: không có tệp sau khi tải`);
    if (s.type === "video") file = await normalizeClip(file, { mediaDir, ref: `${slug(s.id)}-${slug(path.basename(file, path.extname(file)))}`, allowedDirs, convert: deps.convert });
    if (!isUrl(s.image)) credits.push({ scene_id: s.id, file, ...(s.credit ?? {}) });
    scenes.push({ ...s, file });
  }
  timings.media = +((performance.now() - t) / 1000).toFixed(1);

  t = performance.now();
  const hasMap = scenes.some((s) => s.type === "map");
  let geo = deps.geo, geoVnm = deps.geoVnm, vnmError = null;
  if (hasMap) {
    geo ??= await loadGeo();
    if (!geoVnm) { try { geoVnm = await loadGeoVnm(geoVnmDir); } catch (e) { vnmError = e; } }
    await mkdir(mapDir, { recursive: true });
  }
  const rasterize = deps.rasterize ?? rasterizeSvg;
  const out = [];
  for (const s of scenes) {
    if (s.type !== "map") { out.push(s); continue; }
    if (!s.map?.spec || typeof s.map.spec !== "object") throw new ScriptVideoError("E_DOC", `cảnh ${s.id}: cảnh map cần map.spec {title, points, ...}`);
    let rendered;
    try { rendered = renderMapSvg(s.map.spec, { geo, geoVnm, vnmError, style: MAP_STYLE }); }
    catch (e) { throw new ScriptVideoError(e.code ?? "E_MAP", `cảnh ${s.id}: ${e.message}`); }
    const base = slug(s.id), svgFile = path.join(mapDir, `${base}.svg`), pngFile = path.join(mediaDir, `${base}-map.png`);
    await writeFile(svgFile, rendered.svg);
    await rasterize(svgFile, pngFile);
    warnings.push(...(rendered.warnings ?? []).map((w) => ({ ...w, scene_id: s.id })));
    const credit = { license: "Natural Earth (public domain)", credit_text: CREDIT_TEXT, ...(s.credit ?? {}) };
    credits.push({ scene_id: s.id, file: pngFile, ...credit });
    out.push({ ...s, map: { ...s.map, file: pngFile }, credit });
  }
  timings.map = +((performance.now() - t) / 1000).toFixed(1);
  return { doc: { ...doc, scenes: out }, credits, warnings, allowedDirs: [mediaDir, ...allowedDirs.map((d) => path.resolve(d))], timings };
}
