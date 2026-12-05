/**
 * D8: dựng video 16:9 1920×1080 từ cảnh `openreup.scenes/1` bằng Remotion (hình/clip/bản đồ + lớp phủ SVG), rồi ghép master_audio bằng FFmpeg.
 * Đầu ra chỉ thêm: <outRoot>/<type>/<date>-<jobId>/ (mkdir không đệ quy, tồn tại là lỗi). Remotion nạp muộn để unit test/CI không cần node_modules.
 * Cảnh phải có tệp cục bộ: image/video/map qua `scene.file` hoặc `scene.map.file` (bên gọi phân giải URL → tệp, D9).
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { access, constants, copyFile, stat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { FPS, planOverlays } from "./overlay-plan.mjs";
import { KINDS } from "./scene-schema.mjs";
import { validateScenes } from "./validate.mjs";

const run = promisify(execFile);
const ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "remotion", "index.jsx");
export const VIDEO_BITRATE = "3500k"; // Designer/PM: 3–4 Mbps
const STILL_MAX_W = 1920;
/** Đo trên máy 8 nhân (tải nền ~13): concurrency 2 → 3,3× thời lượng; 4 → 2,3×; 6 → 2,2× nhưng RAM +0,6 GB. */
export const DEFAULT_CONCURRENCY = 4;

const PKG_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const SHELL_EXE = path.join("linux64", "chrome-headless-shell-linux64", "chrome-headless-shell");
const fileExists = (f, mode) => access(f, mode).then(() => true, () => false);
const isRegularFile = (f) => stat(f).then((s) => s.isFile(), () => false);

/** Thư mục cache của Remotion tính từ `cwd` đúng như @remotion/renderer: lên tới package.json gần nhất → `<đó>/node_modules/.remotion`; không có thì `<cwd>/.remotion`. */
export function remotionCacheRoot(cwd = process.cwd(), { hasPackageJson = (d) => existsSync(path.join(d, "package.json")) } = {}) {
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    if (hasPackageJson(dir)) return path.join(dir, "node_modules", ".remotion");
    if (path.dirname(dir) === dir) return path.join(cwd, ".remotion");
  }
}

/**
 * Trình duyệt dựng: `POLITICS_DAILY_CHROME` (đường dẫn tuyệt đối tới tệp chạy được, không phải thư mục) > cache Remotion tính từ cwd
 * > cache của chính gói này (truyền `browserExecutable` khi cwd khác gói nên Remotion không thấy cache) > tải mới.
 * Biến đặt sai → E_ARG (không âm thầm rơi về bản tải về). Không có cache nào → cảnh báo `browser_download`: lần dựng đầu sẽ tải Chrome Headless Shell từ mạng.
 */
export async function resolveBrowser({ env = process.env, cwd = process.cwd(), pkgCacheDir = path.join(PKG_ROOT, "node_modules", ".remotion"), exists = fileExists, isFile = isRegularFile } = {}) {
  const exe = env.POLITICS_DAILY_CHROME;
  if (exe) {
    if (!path.isAbsolute(exe)) throw new RenderError("E_ARG", `POLITICS_DAILY_CHROME phải là đường dẫn tuyệt đối, nhận "${exe}"`);
    if (!(await isFile(exe))) throw new RenderError("E_ARG", `POLITICS_DAILY_CHROME phải là tệp (không phải thư mục) và tồn tại: ${exe}`);
    if (!(await exists(exe, constants.X_OK))) throw new RenderError("E_ARG", `POLITICS_DAILY_CHROME không chạy được: ${exe}`);
    return { browserExecutable: exe, source: "env", warnings: [] };
  }
  if (await exists(path.join(remotionCacheRoot(cwd), "chrome-headless-shell"), constants.R_OK)) return { browserExecutable: null, source: "remotion", warnings: [] };
  const own = path.join(pkgCacheDir, "chrome-headless-shell", SHELL_EXE);
  if (await isFile(own) && await exists(own, constants.X_OK)) return { browserExecutable: own, source: "package-cache", warnings: [] };
  return { browserExecutable: null, source: "remotion", warnings: [{ code: "browser_download", message: "chưa có Chrome Headless Shell trong cache Remotion; Remotion sẽ tải ở lần dựng này (cần mạng). Muốn cố định: đặt POLITICS_DAILY_CHROME" }] };
}

export class RenderError extends Error {
  constructor(code, message, details = []) { super(message); this.name = "RenderError"; this.code = code; this.details = details; }
}

/** RSS (MB) lớn nhất của cây tiến trình hiện tại, lấy mẫu mỗi `ms`. Gọi `stop()` để nhận đỉnh. */
export function sampleTreeRss(ms = 500) {
  const m = sampleTreeMem(ms);
  return { async stop() { return (await m.stop()).rssMB; } };
}

/**
 * Đo RAM của cả cây tiến trình hiện tại, lấy mẫu mỗi `ms`. Mỗi mẫu cộng VmRSS + VmSwap của từng tiến trình rồi mới lấy đỉnh (đỉnh của tổng, không phải tổng hai đỉnh).
 * stop() (gọi lại được) trả { rssMB (đỉnh RSS), swapMB (đỉnh swap của cây), rssSwapMB (đỉnh của RSS+swap), swapDeltaMB (swap hệ thống dùng thêm so với lúc bắt đầu, đỉnh), samples, warning }.
 * `deps` (ps, read, pid) chỉ để test. Đo hỏng (thiếu `ps` hoặc /proc) thì samples = 0 và `warning` có nội dung: bên gọi phải báo, không được coi 0 MB là số thật.
 */
export function sampleTreeMem(ms = 500, { ps = async () => (await run("ps", ["-e", "-o", "pid=,ppid=,rss="])).stdout, read = (f) => readFile(f, "utf8"), pid: rootPid = process.pid } = {}) {
  const peak = { rss: 0, swap: 0, sum: 0, delta: 0 };
  let stopped = false, samples = 0, failure = null, swap0 = null, final = null;
  const sysSwapMB = async () => {
    const m = await read("/proc/meminfo");
    return (Number(/SwapTotal:\s+(\d+)/.exec(m)?.[1]) - Number(/SwapFree:\s+(\d+)/.exec(m)?.[1])) / 1024;
  };
  const swapKb = async (pid) => {
    try { return Number(/VmSwap:\s+(\d+)/.exec(await read(`/proc/${pid}/status`))?.[1] ?? 0); } catch { return 0; } // tiến trình đã thoát giữa hai lần đọc
  };
  const sample = async () => {
    const stdout = await ps();
    const rows = stdout.trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
    const kids = new Map(); for (const [pid, ppid] of rows) { if (!kids.has(ppid)) kids.set(ppid, []); kids.get(ppid).push(pid); }
    const rssOf = new Map(rows.map((r) => [r[0], r[2]]));
    if (!rssOf.has(rootPid)) throw new Error("ps không liệt kê tiến trình hiện tại");
    const pids = [rootPid], stack = [rootPid];
    while (stack.length) for (const k of kids.get(stack.pop()) ?? []) { stack.push(k); pids.push(k); }
    let rssKb = 0, swapTotalKb = 0;
    for (const pid of pids) { rssKb += rssOf.get(pid) ?? 0; swapTotalKb += await swapKb(pid); }
    const sys = await sysSwapMB(); // ném lỗi nếu không có /proc/meminfo
    swap0 ??= sys;
    return { rss: rssKb / 1024, swap: swapTotalKb / 1024, delta: Math.max(0, sys - swap0) };
  };
  const take = async () => {
    try {
      const m = await sample(); samples++;
      peak.rss = Math.max(peak.rss, m.rss); peak.swap = Math.max(peak.swap, m.swap); peak.sum = Math.max(peak.sum, m.rss + m.swap); peak.delta = Math.max(peak.delta, m.delta);
    } catch (e) { failure ??= e.message; }
  };
  const loop = (async () => { while (!stopped) { await take(); await new Promise((r) => setTimeout(r, ms)); } })();
  return {
    async stop() {
      if (final) return final;
      stopped = true; await loop; await take();
      const r = Math.round;
      return (final = { rssMB: r(peak.rss), swapMB: r(peak.swap), rssSwapMB: r(peak.sum), swapDeltaMB: r(peak.delta), samples, warning: samples === 0 ? `không đo được RAM (${failure ?? "không có mẫu"}); cần \`ps\` và /proc` : null });
    },
  };
}

/** Thư mục ra của một job: <outRoot>/<kind>/<date>-<jobId>. */
export const outDirOf = (outRoot, kind, date, jobId) => path.join(path.resolve(outRoot), kind, `${date}-${jobId}`);

const hash8 = (s) => createHash("sha1").update(s).digest("hex").slice(0, 10);

/** Ghi SVG/tệp tư liệu vào publicDir và đổi tham chiếu trong kế hoạch thành đường dẫn tương đối của publicDir. */
async function stagePublic(plan, publicDir, warnings = []) {
  await mkdir(path.join(publicDir, "svg"), { recursive: true });
  await mkdir(path.join(publicDir, "media"), { recursive: true });
  const written = new Set(), copied = new Map();
  for (const s of plan.scenes) {
    if (s.file && s.type === "video") {
      // Clip → chuỗi JPEG đúng số khung của cảnh: OffthreadVideo đo được ~1,2 s/khung (22× thời lượng, 4,6 GB RAM), chuỗi ảnh nhanh như ảnh tĩnh.
      const dir = `frames/${s.id}`;
      const clipSec = Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", s.file])).stdout);
      if (Number.isFinite(clipSec) && clipSec < s.frames / FPS - 0.05) warnings.push({ code: "clip_short", scene_id: s.id, message: `clip ${clipSec.toFixed(2)} s ngắn hơn cảnh ${(s.frames / FPS).toFixed(2)} s; khung cuối được giữ` });
      await mkdir(path.join(publicDir, dir), { recursive: true });
      await run("ffmpeg", ["-v", "error", "-y", "-i", s.file, "-t", String(s.frames / FPS), "-vf", `fps=${FPS},scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080`, "-q:v", "3", path.join(publicDir, dir, "%05d.jpg")], { maxBuffer: 1 << 24 });
      s.frameDir = dir; s.frameCount = (await readdir(path.join(publicDir, dir))).length;
      if (s.frameCount === 0) throw new RenderError("E_FILE", `clip ${s.id} không giải được khung nào`);
      s.file = null;
    } else if (s.file) {
      if (!copied.has(s.file)) {
        const isStill = s.type !== "video" && /\.(jpe?g|png|webp)$/i.test(s.file);
        // Ảnh tĩnh rộng hơn khung được thu về 1920 px (đo: giảm ~10% thời gian, ~200 MB RAM); clip video giữ nguyên.
        const name = `media/${hash8(s.file)}${isStill ? ".jpg" : path.extname(s.file)}`;
        if (isStill) await run("ffmpeg", ["-v", "error", "-y", "-i", s.file, "-vf", `scale='min(${STILL_MAX_W},iw)':-2`, "-q:v", "3", path.join(publicDir, name)]);
        else await copyFile(s.file, path.join(publicDir, name));
        copied.set(s.file, name);
      }
      s.file = copied.get(s.file);
    }
    for (const l of s.layers) {
      const name = `svg/${hash8(l.svg)}.svg`;
      if (!written.has(name)) { await writeFile(path.join(publicDir, name), l.svg); written.add(name); }
      l.svg = name;
    }
  }
  return { svgFiles: written.size, mediaFiles: copied.size };
}

/**
 * @param {object} doc  openreup.scenes/1
 * @param {object} ctx  như planOverlays
 * `validateOpts` (vd. { pacing }) chuyển cho validateScenes; `planner(doc, ctx)` thay planOverlays (mặc định giữ nguyên hành vi tin tức).
 * `memSampler` (kết quả sampleTreeMem) do bên gọi sở hữu và dừng: có thì không mở sampler thứ hai (một vòng `ps -e` cho cả cây); báo cáo lấy số từ bên gọi.
 * @param {{ audio: string, outRoot: string, jobId: string, range?: [number, number], concurrency?: number, bitrate?: string, scale?: number }} o
 *   `range` = [từ, đến) theo chỉ số cảnh; `scale` (mặc định 1) chỉ để thử nhanh.
 */
export async function renderScenesVideo(doc, ctx, { audio, outRoot, jobId, range, concurrency = DEFAULT_CONCURRENCY, bitrate = VIDEO_BITRATE, scale = 1, allowedDirs = [], keepWork = false, validateOpts = {}, planner = planOverlays, memSampler = null, fade = null }) {
  if (typeof jobId !== "string" || !/^[A-Za-z0-9_-]+$/.test(jobId)) throw new RenderError("E_ARG", `jobId không hợp lệ "${jobId}" (chỉ A-Z a-z 0-9 _ -)`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(doc?.date))) throw new RenderError("E_ARG", `date phải YYYY-MM-DD, nhận "${doc?.date}"`);
  if (!KINDS.includes(doc?.kind)) throw new RenderError("E_ARG", `kind phải thuộc ${KINDS.join("|")}, nhận "${doc?.kind}"`);
  if (!outRoot || !audio) throw new RenderError("E_ARG", "thiếu outRoot hoặc audio");
  const outDir = outDirOf(outRoot, doc.kind, doc.date, jobId);
  if (!path.resolve(outDir).startsWith(path.resolve(outRoot) + path.sep)) throw new RenderError("E_ARG", "outDir nằm ngoài outRoot");
  const vr = validateScenes(doc, { actualDurations: true, allowedDirs, ...validateOpts });
  if (vr.errors.length) throw new RenderError("E_DOC", `tài liệu cảnh lỗi: ${vr.errors.slice(0, 5).map((e) => `${e.scene_id ?? "-"} ${e.code} ${e.message}`).join("; ")}`, vr.errors);
  if (range && !(Number.isInteger(range[0]) && Number.isInteger(range[1]) && range[0] >= 0 && range[1] > range[0])) throw new RenderError("E_RANGE", `range không hợp lệ: ${JSON.stringify(range)}`);
  const t0 = performance.now(), timings = {}, mark = (k, t) => { timings[k] = +((performance.now() - t) / 1000).toFixed(1); };
  const full = planner(doc, ctx);
  const [a, b] = range ?? [0, full.scenes.length];
  const scenes = full.scenes.slice(a, b);
  const ids = new Set(scenes.map((s) => s.id));
  const planErrors = full.errors.filter((e) => e.scene_id === null || ids.has(e.scene_id));
  if (planErrors.length) throw new RenderError("E_PLAN", `${planErrors.length} lỗi lớp phủ: ${planErrors.slice(0, 5).map((e) => `${e.scene_id ?? "-"} ${e.code} ${e.message}`).join("; ")}`, planErrors);
  if (!scenes.length) throw new RenderError("E_RANGE", `range ${a}-${b} không có cảnh nào (tổng ${full.scenes.length})`);
  const missing = scenes.filter((s) => s.type !== "card" && !s.file).map((s) => s.id);
  if (missing.length) throw new RenderError("E_FILE", `cảnh thiếu tệp cục bộ: ${missing.join(", ")}`, missing);

  const base = scenes[0].from;
  const plan = { fps: FPS, totalFrames: scenes.reduce((n, s) => n + s.frames, 0), scenes: scenes.map((s) => ({ ...s, from: s.from - base, layers: s.layers.map((l) => ({ ...l })) })) };
  const startSec = (doc.scenes[a].meta?.audio_start ?? 0), durSec = plan.totalFrames / FPS;
  // Mờ đầu/cuối (tuỳ chọn): hình mờ từ/về đen trong Remotion, tiếng afade ở bước ghép. Không đặt → đường cũ, không đổi lệnh.
  const fin = Math.min(Math.round((fade?.inSec ?? 0) * FPS), plan.totalFrames), fout = Math.min(Math.round((fade?.outSec ?? 0) * FPS), plan.totalFrames);
  if (fin || fout) plan.fade = { in: fin, out: fout };
  const afade = [fin ? `afade=t=in:st=0:d=${(fin / FPS).toFixed(3)}` : null, fout ? `afade=t=out:st=${(durSec - fout / FPS).toFixed(3)}:d=${(fout / FPS).toFixed(3)}` : null].filter(Boolean).join(",");

  const browserInfo = await resolveBrowser(); // trước mọi ghi đĩa: biến sai thì không để lại thư mục rỗng
  await mkdir(path.dirname(outDir), { recursive: true });
  await mkdir(outDir); // không đệ quy: đã tồn tại → lỗi, không ghi đè
  const work = path.join(outDir, "_work"), publicDir = path.join(work, "public");
  let t = performance.now();
  const warnings = [];
  warnings.push(...browserInfo.warnings);
  warnings.push(...(full.warnings ?? []).filter((w) => w.scene_id === null || ids.has(w.scene_id)));
  const staged = await stagePublic(plan, publicDir, warnings);
  await writeFile(path.join(outDir, "plan.json"), JSON.stringify(plan));
  mark("stage", t);

  const rss = memSampler ?? sampleTreeMem();
  const silent = path.join(work, "video-silent.mp4"), finalMp4 = path.join(outDir, "video.mp4");
  try {
    t = performance.now();
    const { bundle } = await import("@remotion/bundler");
    const { openBrowser, renderMedia, selectComposition } = await import("@remotion/renderer");
    const serveUrl = await bundle({ entryPoint: ENTRY, publicDir, outDir: path.join(work, "bundle"), enableCaching: false, onProgress: () => {} });
    mark("bundle", t);
    t = performance.now();
    const browser = await openBrowser("chrome", { chromeMode: "headless-shell", ...(browserInfo.browserExecutable ? { browserExecutable: browserInfo.browserExecutable } : {}) });
    try {
      const inputProps = { plan };
      const composition = await selectComposition({ serveUrl, id: "NewsLong", inputProps, puppeteerInstance: browser });
      await renderMedia({ composition, serveUrl, codec: "h264", outputLocation: silent, inputProps, videoBitrate: bitrate, concurrency, x264Preset: "fast", pixelFormat: "yuv420p", scale, puppeteerInstance: browser, overwrite: false, muted: true, onProgress: () => {} });
    } finally { await browser.close({ silent: true }); }
    mark("render", t);
    t = performance.now();
    await run("ffmpeg", ["-y", "-v", "error", "-i", silent, "-ss", startSec.toFixed(6), "-t", durSec.toFixed(6), "-i", audio, "-map", "0:v", "-map", "1:a", ...(afade ? ["-af", afade] : []), "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", finalMp4], { maxBuffer: 1 << 26 });
    mark("mux", t);
  } finally {
    var peakMem = memSampler ? null : await rss.stop();
    if (!keepWork) await rm(work, { recursive: true, force: true });
  }
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration,bit_rate:stream=codec_name,width,height", "-of", "json", finalMp4]);
  const probe = JSON.parse(stdout);
  timings.total = +((performance.now() - t0) / 1000).toFixed(1);
  const report = { jobId, outDir, mp4: finalMp4, range: [a, b], scenes: scenes.length, frames: plan.totalFrames, seconds: durSec, probe, bitrate_requested: bitrate, concurrency, staged, warnings, timings, ...(peakMem ? { peakTreeRssMB: peakMem.rssMB, peakTreeSwapMB: peakMem.swapMB, peakTreeRssSwapMB: peakMem.rssSwapMB } : {}), plan_errors: 0, browser: browserInfo.source };
  await writeFile(path.join(outDir, "build-report.json"), JSON.stringify(report, null, 2));
  return report;
}

export const readPlanFile = async (dir) => JSON.parse(await readFile(path.join(dir, "plan.json"), "utf8"));
