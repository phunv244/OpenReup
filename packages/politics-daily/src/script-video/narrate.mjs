/**
 * script_to_video: lời đọc từng cảnh → TTS theo câu → master âm thanh → thời lượng thật gắn vào cảnh (tts_sec, meta.audio_start, meta.segments).
 * Không import news/narrate.mjs. Cảnh ngắn hơn minSec (hoặc duration_sec đặt tay) được đệm im lặng ở cuối (meta.pad_sec).
 */
import path from "node:path";
import { synthesizeSentences } from "../tts.mjs";
import { SAMPLE_RATE, buildSceneMaster, probeSamples } from "../video/audio.mjs";
import { applyTts } from "../video/scene-schema.mjs";

const floorMs = (samples) => Math.floor((samples / SAMPLE_RATE) * 1000) / 1000;

/** Tách lời đọc thành câu theo dấu kết câu (. ! ? …), giữ dấu; không tách số thập phân hay viết tắt một chữ. */
export function splitSentences(text) {
  return String(text).replace(/\s+/g, " ").trim().split(/(?<=[.!?…])\s+/u).filter(Boolean);
}

/**
 * @param {object} doc  đã chuẩn hoá (input.mjs)
 * @param {{ voice: string, rate: string, edgeBin?: string, concurrency?: number, outDir: string, minSec: number, synth?: Function }} o
 * @returns {Promise<{ doc: object, master: object, masterFile: string }>}
 */
export async function narrateScenes(doc, { voice, rate, edgeBin = "edge-tts", concurrency = 1, outDir, clipsDir = path.join(outDir, "clips"), minSec, synth = synthesizeSentences }) {
  const sentences = doc.scenes.flatMap((s) => splitSentences(s.narration).map((text, i) => ({ id: `${s.id}#${i}`, scene: s.id, text })));
  const clips = await synth(sentences.map(({ id, text }) => ({ id, text })), { voice, rate, edgeBin, concurrency, dir: clipsDir });
  const fileOf = new Map(clips.map((c) => [c.id, c.file])), samples = new Map();
  for (const c of clips) samples.set(c.id, await probeSamples(c.file));
  const withSeg = doc.scenes.map((s) => {
    const segs = sentences.filter((x) => x.scene === s.id).map((x) => ({ id: x.id, text: x.text, duration: samples.get(x.id) / SAMPLE_RATE }));
    const voiceSec = segs.reduce((a, g) => a + floorMs(samples.get(g.id)), 0);
    const want = Math.max(minSec, typeof s.duration_sec === "number" ? s.duration_sec : 0);
    return { ...s, meta: { ...s.meta, segments: segs, pad_sec: Math.max(0, Math.round((want - voiceSec) * 1000) / 1000) } };
  });
  const masterFile = path.join(outDir, "master_audio.wav");
  const master = await buildSceneMaster(withSeg.map((s) => ({ id: s.id, clips: s.meta.segments.map((g) => fileOf.get(g.id)), pad_sec: s.meta.pad_sec })), masterFile, { workDir: path.join(outDir, "work") });
  const byScene = new Map(master.scenes.map((s) => [s.id, s]));
  const timed = applyTts({ ...doc, scenes: withSeg }, Object.fromEntries(master.scenes.map((s) => [s.id, s.samples / SAMPLE_RATE])));
  timed.scenes.forEach((s) => { const m = byScene.get(s.id); s.meta = { ...s.meta, audio_start: m.start, audio_end: m.end }; });
  return { doc: timed, master, masterFile };
}
