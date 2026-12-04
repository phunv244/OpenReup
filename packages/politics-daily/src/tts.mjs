/** TTS bằng edge-tts (mỗi câu một tệp), đo thời lượng bằng ffprobe, ghép thành master 48kHz mono. */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function probeDuration(file) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  return Number(stdout.trim());
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

/** Một dòng gọn cho lỗi edge-tts: dòng cuối của stderr (ngoại lệ Python), bỏ URL/query; không kèm lệnh, văn bản câu, traceback hay đường dẫn. */
export function summarizeEdgeError(e) {
  if (e?.killed || e?.signal === "SIGTERM") return "quá thời gian chờ";
  const last = String(e?.stderr ?? "").split("\n").map((l) => l.trim()).filter(Boolean).at(-1);
  if (!last) return e?.code === "ENOENT" ? "không tìm thấy lệnh edge-tts" : `thoát với mã ${e?.code ?? "?"}`;
  return last.replace(/,?\s*url='[^']*'/g, "").replace(/(?:\/[\w.~@-]+){2,}/g, "…").slice(0, 200);
}

/** @returns {Promise<{id:number,file:string,dur:number}[]>} */
export async function synthesizeSentences(sentences, { voice, dir, concurrency = 2, rate = "+0%", edgeBin = "edge-tts", retryDelayMs = 2500 }) {
  await mkdir(dir, { recursive: true });
  return pool(sentences, concurrency, async (s) => {
    // Cache theo nội dung (giọng+tốc độ+văn bản) để chạy lại không gọi lại dịch vụ.
    const key = createHash("sha1").update(`${voice}|${rate}|${s.text}`).digest("hex").slice(0, 16);
    const wav = path.join(dir, `${key}.wav`), mp3 = path.join(dir, `${key}.mp3`);
    if (!existsSync(wav)) {
      for (let attempt = 1; ; attempt++) {
        try { await run(edgeBin, ["--voice", voice, `--rate=${rate}`, "--text", s.text, "--write-media", mp3], { timeout: 60_000 }); break; }
        catch (e) { if (attempt >= 5) throw new Error(`edge-tts lỗi câu ${s.id}: ${summarizeEdgeError(e)}`); await new Promise((r) => setTimeout(r, retryDelayMs * attempt)); }
      }
      await run("ffmpeg", ["-y", "-v", "error", "-i", mp3, "-ar", "48000", "-ac", "1", wav]);
    }
    return { id: s.id, file: wav, dur: await probeDuration(wav) };
  });
}

/** Ghép các câu với khoảng nghỉ; trả mốc thời gian từng câu. gap = giây sau câu (dài hơn khi hết chủ đề). */
export async function mixMaster(clips, gaps, outFile) {
  const timeline = []; let t = 0;
  clips.forEach((c, i) => { timeline.push({ id: c.id, start: t, end: t + c.dur }); t += c.dur + gaps[i]; });
  const args = ["-y", "-v", "error"];
  clips.forEach((c) => args.push("-i", c.file));
  const parts = clips.map((_, i) => `[${i}:a]apad=pad_dur=${gaps[i]}[a${i}]`);
  const fc = `${parts.join(";")};${clips.map((_, i) => `[a${i}]`).join("")}concat=n=${clips.length}:v=0:a=1,loudnorm=I=-14:TP=-1.5:LRA=11[out]`;
  args.push("-filter_complex", fc, "-map", "[out]", "-ar", "48000", "-ac", "1", outFile);
  await run("ffmpeg", args, { maxBuffer: 1 << 24 });
  return { timeline, total: t, durationFile: await probeDuration(outFile) };
}
