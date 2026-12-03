/** FFmpeg: nền Ken Burns + crossfade, rồi ghép lớp phủ PNG, phụ đề ASS, âm thanh. libx264 preset veryfast (như pipeline/render.py). */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const FPS = 30, XFADE = 0.5;
const ENCODE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p"];

/** scenes: [{image, dur}] (dur = độ dài cảnh theo giọng đọc). Hình đầu hiện ngay, mỗi chuyển cảnh nằm giữa ranh giới (±0,25s). */
export async function renderBackground(scenes, outFile) {
  const n = scenes.length;
  const args = ["-y", "-v", "error"];
  const lens = scenes.map((s, i) => (i === 0 ? s.dur + XFADE / 2 : i === n - 1 ? s.dur + XFADE / 2 : s.dur + XFADE));
  scenes.forEach((s) => args.push("-i", s.image));
  const f = [];
  scenes.forEach((s, i) => {
    const frames = Math.ceil(lens[i] * FPS) + 2;
    const inc = (0.14 / frames).toFixed(6), zin = i % 2 === 0;
    const z = zin ? `min(1+${inc}*on,1.14)` : `max(1.14-${inc}*on,1)`;
    const xdrift = [`(iw-iw/zoom)/2`, `(iw-iw/zoom)*on/${frames}`, `(iw-iw/zoom)*(1-on/${frames})`][i % 3];
    f.push(`[${i}:v]zoompan=z='${z}':x='${xdrift}':y='(ih-ih/zoom)/2':d=${frames}:s=1080x1920:fps=${FPS},setsar=1,format=yuv420p[v${i}]`);
  });
  let last = "v0", acc = 0;
  for (let i = 1; i < n; i++) {
    acc += scenes[i - 1].dur;
    const out = i === n - 1 ? "vout" : `x${i}`;
    f.push(`[${last}][v${i}]xfade=transition=fade:duration=${XFADE}:offset=${(acc - XFADE / 2).toFixed(3)}[${out}]`);
    last = out;
  }
  if (n === 1) f.push(`[v0]null[vout]`);
  args.push("-filter_complex", f.join(";"), "-map", "[vout]", "-r", String(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", outFile);
  await run("ffmpeg", args, { maxBuffer: 1 << 26 });
}

/** overlays: [{file, start, end}] */
export async function composeFinal({ bg, overlays, ass, audio, outFile, duration }) {
  const args = ["-y", "-v", "error", "-i", bg];
  overlays.forEach((o) => args.push("-i", o.file));
  args.push("-i", audio);
  const f = []; let last = "0:v";
  overlays.forEach((o, i) => {
    const out = `o${i}`;
    f.push(`[${last}][${i + 1}:v]overlay=0:0:enable='between(t,${o.start.toFixed(3)},${o.end.toFixed(3)})'[${out}]`);
    last = out;
  });
  f.push(`[${last}]ass=${ass.replace(/:/g, "\\:")}[vout]`);
  args.push("-filter_complex", f.join(";"), "-map", "[vout]", "-map", `${overlays.length + 1}:a`, "-t", duration.toFixed(3), ...ENCODE, "-r", String(FPS), "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", outFile);
  await run("ffmpeg", args, { maxBuffer: 1 << 26 });
}
