/**
 * Lõi media (không import adapter/script/news): nhận danh sách tư liệu {id, kind, file_url, author, license, ...},
 * chặn nguồn cấm, kiểm giấy phép + ghi công, tải về cache theo ngày, resize ảnh, trả credits cho credits.json/build-report.json.
 * `exclude_assets: [{id, reason}]` do người gọi truyền (không ghi cứng id trong mã); phần tử bị loại ghi kèm lý do.
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { access, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { checkLicense } from "./license.mjs";

export class MediaError extends Error {
  /** @param {"E_SOURCE_BLOCKED"|"E_LICENSE"|"E_CREDIT_MISSING"|"E_DOWNLOAD"|"E_ASSET"|"E_MEDIA"} code */
  constructor(code, message, { assetId, details } = {}) {
    super(message);
    this.name = "MediaError";
    this.code = code;
    this.assetId = assetId;
    this.details = details ?? [];
  }
}

const UA = "OpenReupPoliticsDaily/0.1 (internal news-video builder)";
const exists = (p) => access(p).then(() => true, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha1 = (s) => createHash("sha1").update(s).digest("hex").slice(0, 16);
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ""; } };
const extOf = (u) => { try { return path.extname(decodeURIComponent(new URL(u).pathname)).toLowerCase(); } catch { return ""; } };

export async function loadMediaConfig(file = new URL("../../config/media.json", import.meta.url)) {
  return JSON.parse(await readFile(file, "utf8"));
}

/** Chặn host ngoài danh sách cho phép hoặc nằm trong danh sách cấm. Ném E_SOURCE_BLOCKED. */
export function checkSource(url, cfg, assetId) {
  const host = hostOf(url);
  if (!host || !/^https:\/\//i.test(url)) throw new MediaError("E_SOURCE_BLOCKED", `Nguồn không phải URL https hợp lệ: ${url}`, { assetId });
  if (new RegExp(cfg.bannedHosts, "i").test(host)) throw new MediaError("E_SOURCE_BLOCKED", `Nguồn bị cấm (${host})`, { assetId });
  if (!cfg.allowedHosts.includes(host)) throw new MediaError("E_SOURCE_BLOCKED", `Host ngoài danh sách cho phép (${host})`, { assetId });
}

/** Bản thu nhỏ chuẩn của Wikimedia (bước kích thước chuẩn như 1920): nhẹ hơn, ít bị giới hạn tốc độ hơn tệp gốc. Null nếu URL không phải tệp gốc. */
export function thumbUrl(url, width) {
  const m = /^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons)\/([0-9a-f]\/[0-9a-f]{2})\/([^/]+)$/.exec(url);
  return m ? `${m[1]}/thumb/${m[2]}/${m[3]}/${width}px-${m[3]}` : null;
}

/** "Ảnh: Tác giả · Giấy phép" (dùng cho credits.json; thẻ hiển thị do lớp thẻ dựng theo spec Designer). */
export const creditText = (c) => `Ảnh: ${c.author} · ${c.license}`;

/** Mặc định: giữ nguyên tên tác giả. Bên gọi truyền `present` để credits.json dùng đúng chuỗi hiển thị trên hình (xem presentCredit ở script/format). */
const defaultPresent = (c) => ({ author: c.author, credit_text: creditText(c) });
const ID_RE = /^[a-z0-9-]+$/;

/** Kiểm một tư liệu và dựng bản ghi credit. Ném MediaError (E_ASSET/E_SOURCE_BLOCKED/E_LICENSE/E_CREDIT_MISSING). */
export function assessAsset(a, cfg, { present = defaultPresent } = {}) {
  const id = a?.id;
  if (!id || typeof id !== "string") throw new MediaError("E_ASSET", "Tư liệu thiếu id", { assetId: id });
  if (!ID_RE.test(id)) throw new MediaError("E_ASSET", `id tư liệu chỉ gồm a-z, 0-9, "-" (nhận "${id}"): id được dùng làm tên tệp`, { assetId: id });
  if (!["image", "video"].includes(a.kind)) throw new MediaError("E_ASSET", `kind phải là image|video (nhận ${a.kind})`, { assetId: id });
  if (!a.file_url) throw new MediaError("E_ASSET", "Thiếu file_url", { assetId: id });
  checkSource(a.file_url, cfg, id);
  if (a.source_page) checkSource(a.source_page, cfg, id);
  const ext = extOf(a.file_url);
  if (!(a.kind === "image" ? cfg.imageExt : cfg.videoExt).includes(ext)) throw new MediaError("E_ASSET", `Đuôi tệp "${ext}" không được hỗ trợ cho ${a.kind}`, { assetId: id });
  const lic = checkLicense({ LicenseShortName: { value: a.license }, LicenseUrl: { value: a.license_url }, Artist: { value: a.author } });
  if (!lic.ok) throw new MediaError("E_LICENSE", `Giấy phép không được nhận (${lic.reason})`, { assetId: id });
  const author = String(a.author ?? "").trim();
  if (!author || /^unknown$/i.test(author)) throw new MediaError("E_CREDIT_MISSING", "Thiếu tác giả để ghi công", { assetId: id });
  const credit = {
    id, kind: a.kind, match: a.match ?? null, label: cfg.label, author, author_raw: a.author_raw ?? a.author, license: lic.license, license_url: lic.licenseUrl,
    requires_attribution: lic.requiresAttribution, source_page: a.source_page ?? null, file_url: a.file_url,
    attribution_line: a.attribution_line ?? null, taken_at: a.taken_at ?? a.taken_at_text ?? null,
  };
  Object.assign(credit, present(credit)); // author hiển thị + credit_text; author_raw giữ nguyên
  return { credit, ext };
}

async function download(url, { fetchImpl, retries, maxBytes, timeoutMs = 60_000 }) {
  let last;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetchImpl(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 429 || res.status >= 500) {
        const wait = Number(res.headers?.get?.("retry-after")) || 3 * (i + 1);
        last = `HTTP ${res.status}`;
        await sleep(Math.min(wait, 120) * 1000);
        continue;
      }
      if (!res.ok) throw new MediaError("E_DOWNLOAD", `HTTP ${res.status}`);
      const len = Number(res.headers?.get?.("content-length"));
      if (len > maxBytes) throw new MediaError("E_DOWNLOAD", `Tệp ${len} byte vượt giới hạn ${maxBytes}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > maxBytes) throw new MediaError("E_DOWNLOAD", `Tệp ${buf.length} byte vượt giới hạn ${maxBytes}`);
      return buf;
    } catch (e) {
      if (e instanceof MediaError) throw e;
      last = e.message;
      await sleep(1000 * (i + 1));
    }
  }
  throw new MediaError("E_DOWNLOAD", `Tải thất bại sau ${retries} lần: ${last}`);
}

/** Resize cover mặc định bằng ffmpeg (đã là phụ thuộc của bước dựng; không thêm thư viện). Cắt giữa khung. */
export async function ffmpegCover(buf, out, { width, height }) {
  const tmp = `${out}.src`;
  await writeFile(tmp, buf);
  try {
    await new Promise((resolve, reject) => {
      const args = ["-v", "error", "-y", "-i", tmp, "-vf", `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`, "-frames:v", "1", "-q:v", "2", "-f", "image2", out];
      execFile(process.env.FFMPEG_BIN || "ffmpeg", args, { timeout: 60_000 }, (err, _o, stderr) => (err ? reject(new MediaError("E_DOWNLOAD", `ffmpeg resize lỗi: ${String(stderr || err.message).slice(0, 200)}`)) : resolve()));
    });
  } finally { await rm(tmp, { force: true }); }
  return { width, height };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

/**
 * @param {object[]} assets
 * @param {{cacheDir:string, mediaDir:string, config?:object, exclude_assets?:{id:string,reason:string}[], size?:{width:number,height:number},
 *          strict?:boolean, fetchImpl?:Function, resizeImpl?:Function}} opts
 *   `size` mặc định 2496x1404 (1,3x khung 16:9 để Ken Burns không vỡ). `strict` (mặc định true): có tư liệu bị từ chối/tải lỗi thì ném E_MEDIA sau khi xử lý hết.
 * @returns {Promise<{files:Map<string,string>, credits:object[], report:object}>}
 */
export async function resolveAssets(assets, opts) {
  const { cacheDir, mediaDir, exclude_assets = [], size = { width: 2496, height: 1404 }, strict = true, fetchImpl = fetch, resizeImpl = ffmpegCover, present } = opts;
  const cfg = opts.config ?? await loadMediaConfig();
  for (const e of exclude_assets) if (!e?.id || !String(e.reason ?? "").trim()) throw new MediaError("E_ASSET", "exclude_assets: mỗi phần tử cần {id, reason} không rỗng", { assetId: e?.id });
  const reasonOf = new Map(exclude_assets.map((e) => [e.id, e.reason]));
  const ids = new Set(assets.map((a) => a?.id));
  const dup = assets.map((a) => a?.id).filter((id, i, l) => l.indexOf(id) !== i);
  if (dup.length) throw new MediaError("E_ASSET", `id tư liệu trùng: ${[...new Set(dup)].join(", ")}`);

  await mkdir(mediaDir, { recursive: true });
  const todo = assets.filter((a) => !reasonOf.has(a.id));
  const excluded = exclude_assets.map((e) => ({ id: e.id, reason: e.reason, in_input: ids.has(e.id) }));

  const results = await mapLimit(todo, cfg.concurrency ?? 2, async (a) => {
    try {
      const { credit, ext } = assessAsset(a, cfg, { present });
      const key = sha1(a.file_url);
      const cached = path.join(cacheDir, a.kind === "image" ? `${key}-${size.width}x${size.height}.jpg` : `${key}${ext}`);
      await mkdir(cacheDir, { recursive: true });
      let dims = null;
      if (!(await exists(cached))) {
        const thumb = a.kind === "image" && cfg.thumbWidth && !(a.width <= cfg.thumbWidth) ? thumbUrl(a.file_url, cfg.thumbWidth) : null;
        let buf;
        if (thumb) buf = await download(thumb, { fetchImpl, retries: 2, maxBytes: cfg.maxBytes }).catch(() => null);
        buf ??= await download(a.file_url, { fetchImpl, retries: cfg.retries ?? 4, maxBytes: cfg.maxBytes });
        await sleep(cfg.delayMs ?? 0); // lịch sự với Wikimedia: tránh 429
        if (a.kind === "image") dims = await resizeImpl(buf, cached, { ...size, position: a.position });
        else await writeFile(cached, buf);
      }
      const file = `${a.id}${a.kind === "image" ? ".jpg" : ext}`;
      const dest = path.join(mediaDir, file);
      await copyFile(cached, dest);
      const warnings = [];
      if (a.kind === "image" && Number.isInteger(a.width) && a.width < (cfg.minWidth ?? 1000)) warnings.push(`low_res:${a.width}px`);
      return { ok: true, id: a.id, dest, credit: { ...credit, file, ...(dims ? { out_width: dims.width, out_height: dims.height } : {}), ...(warnings.length ? { warnings } : {}) } };
    } catch (e) {
      return { ok: false, id: a.id, problem: { id: a.id, code: e.code ?? "E_DOWNLOAD", reason: e.message } };
    }
  });

  const used = results.filter((r) => r.ok);
  const problems = results.filter((r) => !r.ok).map((r) => r.problem);
  const report = {
    requested: assets.length + excluded.filter((e) => !e.in_input).length,
    resolved: used.length,
    excluded,
    problems,
    warnings: used.flatMap((r) => (r.credit.warnings ?? []).map((w) => ({ id: r.id, warning: w }))),
  };
  if (strict && problems.length) throw new MediaError("E_MEDIA", `${problems.length} tư liệu bị từ chối/tải lỗi: ${problems.slice(0, 5).map((p) => `${p.id} [${p.code}] ${p.reason}`).join("; ")}`, { details: problems });
  return { files: new Map(used.map((r) => [r.id, r.dest])), credits: used.map((r) => r.credit), report };
}
