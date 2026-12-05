/**
 * Ghép lời đọc theo cảnh (D7): mỗi cảnh = các câu nối liền + `pad_sec` giây im lặng đúng từng mẫu (sample) ở cuối.
 * Không phụ thuộc news/; chỉ cần danh sách cảnh dạng { id, clips: [wav...], pad_sec }. WAV vào phải là PCM s16le mono SAMPLE_RATE.
 */
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
export const SAMPLE_RATE = 48000;

/** Số mẫu của tệp WAV (đọc từ ffprobe, không làm tròn theo giây). */
export async function probeSamples(file) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate,channels,codec_name,duration_ts", "-of", "json", file]);
  const s = JSON.parse(stdout).streams?.[0];
  if (!s) throw new Error(`audio: ${file} không có luồng tiếng`);
  if (Number(s.sample_rate) !== SAMPLE_RATE || s.channels !== 1 || s.codec_name !== "pcm_s16le") throw new Error(`audio: ${file} phải là pcm_s16le mono ${SAMPLE_RATE} Hz (nhận ${s.codec_name} ${s.channels}ch ${s.sample_rate})`);
  return Number(s.duration_ts);
}

/** Đổi giây → số mẫu, làm tròn lên (không bao giờ ngắn hơn pad yêu cầu). */
export const secToSamples = (sec) => Math.ceil(sec * SAMPLE_RATE - 1e-6);

/** Ghi tệp WAV im lặng đúng `samples` mẫu (PCM s16le mono). */
export async function writeSilence(file, samples) {
  const bytes = samples * 2, h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + bytes, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SAMPLE_RATE, 24); h.writeUInt32LE(SAMPLE_RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(bytes, 40);
  await writeFile(file, Buffer.concat([h, Buffer.alloc(bytes)]));
}

const q = (p) => `'${p.replace(/'/g, "'\\''")}'`;

/**
 * @param {{ id: string, clips: string[], gaps_sec?: number[], pad_sec?: number }[]} scenes  gaps_sec[i] = im lặng chèn SAU clip i (tuỳ chọn; thiếu = 0)
 * @param {string} outFile  master .wav
 * @param {{ workDir: string, loudnorm?: boolean }} o
 * @returns {Promise<{ scenes: { id: string, start: number, end: number, samples: number, voiceSamples: number, padSamples: number }[], totalSamples: number, totalSec: number, fileSamples: number }>}
 *   mốc thời gian tính theo mẫu nên khớp tuyệt đối với tệp ghép trước khi chuẩn hóa âm lượng
 */
export async function buildSceneMaster(scenes, outFile, { workDir, loudnorm = true } = {}) {
  await mkdir(workDir, { recursive: true });
  await mkdir(path.dirname(outFile), { recursive: true });
  const list = [], out = [], silences = new Map();
  const silence = async (samples) => {
    if (!silences.has(samples)) { const f = path.join(workDir, `silence-${samples}.wav`); await writeSilence(f, samples); silences.set(samples, f); }
    return silences.get(samples);
  };
  let at = 0;
  for (const s of scenes) {
    let voice = 0, gapSamples = 0;
    for (const [i, c] of s.clips.entries()) {
      voice += await probeSamples(c); list.push(c);
      const gap = s.gaps_sec?.[i] ? secToSamples(s.gaps_sec[i]) : 0;
      if (gap) { list.push(await silence(gap)); gapSamples += gap; }
    }
    const pad = s.pad_sec ? secToSamples(s.pad_sec) : 0;
    if (pad) list.push(await silence(pad));
    out.push({ id: s.id, start: at / SAMPLE_RATE, end: (at + voice + gapSamples + pad) / SAMPLE_RATE, samples: voice + gapSamples + pad, voiceSamples: voice, gapSamples, padSamples: pad });
    at += voice + gapSamples + pad;
  }
  const listFile = path.join(workDir, "concat.txt"), raw = path.join(workDir, "master-raw.wav");
  await writeFile(listFile, list.map((f) => `file ${q(path.resolve(f))}`).join("\n") + "\n");
  await run("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", listFile, "-c:a", "pcm_s16le", "-ar", String(SAMPLE_RATE), "-ac", "1", raw], { maxBuffer: 1 << 26 });
  if (await probeSamples(raw) !== at) throw new Error(`audio: tệp ghép ${await probeSamples(raw)} mẫu ≠ ${at} dự kiến`);
  // loudnorm có thể lệch vài mẫu; ép đúng độ dài để mốc cảnh không trôi.
  const af = loudnorm ? `loudnorm=I=-14:TP=-1.5:LRA=11,aresample=${SAMPLE_RATE},apad=whole_len=${at},atrim=end_sample=${at}` : "anull";
  await run("ffmpeg", ["-y", "-v", "error", "-i", raw, "-af", af, "-ar", String(SAMPLE_RATE), "-ac", "1", "-c:a", "pcm_s16le", outFile], { maxBuffer: 1 << 26 });
  const fileSamples = await probeSamples(outFile);
  if (fileSamples !== at) throw new Error(`audio: master ${fileSamples} mẫu ≠ ${at} dự kiến`);
  return { scenes: out, totalSamples: at, totalSec: at / SAMPLE_RATE, fileSamples };
}
