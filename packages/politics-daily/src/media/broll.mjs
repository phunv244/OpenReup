/**
 * B-roll video (D6): đo thời lượng thật và cắt/chuyển mã tệp tư liệu thành clip H.264 không tiếng, đúng khung hình.
 * Tệp webm/AV1 từ Commons thường không có thời lượng trong container, nên đo bằng gói tin (không giải mã).
 * Chỉ dùng ffmpeg/ffprobe có sẵn; không thêm phụ thuộc.
 */
import { execFile } from "node:child_process";
import { mkdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** realpath của đường dẫn có thể chưa tồn tại: phân giải tổ tiên gần nhất đã có, nối phần chưa có. */
async function realpathLoose(p) {
  let cur = path.resolve(p), rest = "";
  for (;;) {
    try { return path.join(await realpath(cur), rest); } catch (e) {
      if (e.code !== "ENOENT" && e.code !== "ENOTDIR") throw e;
      const up = path.dirname(cur);
      if (up === cur) return path.resolve(p);
      rest = path.join(path.basename(cur), rest); cur = up;
    }
  }
}
const MAX_BUF = 1 << 26;

/** Khung hình đích theo tỉ lệ. */
export const FRAME = Object.freeze({ "16:9": { width: 1920, height: 1080 }, "9:16": { width: 1080, height: 1920 } });

/** @returns {Promise<{ width: number, height: number, codec: string, fps: number|null, durationSec: number, hasAudio: boolean, bytes: number }>} */
export async function probeVideo(file) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "stream=index,codec_type,codec_name,width,height,avg_frame_rate:format=duration", "-of", "json", file], { maxBuffer: MAX_BUF });
  const j = JSON.parse(stdout);
  const v = j.streams?.find((s) => s.codec_type === "video");
  if (!v) throw new Error(`broll: ${file} không có luồng video`);
  const [n, d] = String(v.avg_frame_rate ?? "0/1").split("/").map(Number);
  let durationSec = Number(j.format?.duration);
  if (!(durationSec > 0)) durationSec = await packetDuration(file);
  return {
    width: v.width, height: v.height, codec: v.codec_name, fps: d ? Math.round((n / d) * 100) / 100 : null,
    durationSec, hasAudio: j.streams.some((s) => s.codec_type === "audio"), bytes: (await stat(file)).size,
  };
}

/** Thời lượng = pts + duration của gói video cuối (quét gói, không giải mã). */
async function packetDuration(file) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", file], { maxBuffer: 1 << 28 });
  let end = 0;
  for (const line of stdout.split("\n")) {
    const [pts, dur] = line.split(",").map(Number);
    if (Number.isFinite(pts)) end = Math.max(end, pts + (Number.isFinite(dur) ? dur : 0));
  }
  if (!(end > 0)) throw new Error(`broll: không đo được thời lượng ${file}`);
  return Math.round(end * 1000) / 1000;
}

/**
 * Cắt [start, end) rồi chuyển thành mp4 H.264 yuv420p, không tiếng, đúng khung (cắt giữa nếu lệch tỉ lệ), fps cố định.
 * `end` mặc định: min(thời lượng, start + maxSec). Trả thông tin clip sau khi đo lại bằng ffprobe.
 */
/** `allowedDir`: một thư mục hoặc mảng; cả nguồn lẫn đích phải nằm trong một thư mục trong danh sách. */
export async function prepareBroll(src, out, { allowedDir, start = 0, end, maxSec = 16, aspect = "16:9", fps = 30, crf = 21, preset = "veryfast", encoder = "libx264" } = {}) {
  const bad = (m) => Object.assign(new Error(`broll: ${m}`), { code: "E_ARG" });
  if (typeof src !== "string" || typeof out !== "string" || !src || !out) throw bad("thiếu đường dẫn nguồn hoặc đích");
  for (const f of [src, out]) if (path.basename(f).startsWith("-")) throw bad(`tên tệp không được bắt đầu bằng "-": ${path.basename(f)}`);
  const dirs = [allowedDir].flat();
  if (!dirs.length || dirs.some((d) => typeof d !== "string" || !d)) throw bad("allowedDir là bắt buộc (thư mục chứa tư liệu và đầu ra; chuỗi hoặc mảng chuỗi)");
  // realpath: chặn symlink thoát khỏi allowedDir; tệp đích có thể chưa tồn tại nên lấy realpath của tổ tiên gần nhất rồi nối phần còn lại.
  const roots = await Promise.all(dirs.map(async (d) => (await realpathLoose(d)) + path.sep));
  for (const f of [src, out]) { const r = (await realpathLoose(f)) + path.sep; if (!roots.some((root) => r.startsWith(root))) throw bad(`đường dẫn nằm ngoài allowedDir: ${f}`); }
  const frame = FRAME[aspect];
  if (!frame) throw new Error(`broll: aspect không hợp lệ ${aspect}`);
  const info = await probeVideo(src);
  const stop = Math.min(end ?? Infinity, start + maxSec, info.durationSec);
  if (!(start >= 0) || !(stop > start)) throw new Error(`broll: khoảng cắt không hợp lệ (start=${start}, end=${stop}, nguồn dài ${info.durationSec}s)`);
  await mkdir(path.dirname(out), { recursive: true });
  const vf = `scale=${frame.width}:${frame.height}:force_original_aspect_ratio=increase,crop=${frame.width}:${frame.height},setsar=1,fps=${fps}`;
  const rate = encoder === "h264_nvenc" ? ["-cq", String(crf)] : ["-crf", String(crf), "-preset", preset];
  await run("ffmpeg", ["-y", "-v", "error", "-ss", String(start), "-i", src, "-t", String(Math.round((stop - start) * 1000) / 1000), "-an", "-vf", vf, "-c:v", encoder, ...rate, "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], { maxBuffer: MAX_BUF });
  const clip = await probeVideo(out);
  return { file: out, source: src, start, end: stop, aspect, ...clip, sourceInfo: info };
}
