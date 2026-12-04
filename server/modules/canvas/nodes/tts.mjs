/** Node 2 · Đọc lời: VieNeu TTS chạy cục bộ (pipeline/canvas_tts.py), chạy qua hàng đợi chung (GPU tuần tự). Ghi wav vào cache của script_to_video. */
import path from "node:path";
import { ROOT, VENV_PYTHON } from "../../../config.mjs";

/** M1 chỉ chấp nhận tên giọng edge-tts; wav VieNeu được đặt vào cache theo khoá của giọng này nên M1 không gọi edge-tts. */
export const M1_VOICE = "vi-VN-HoaiMyNeural";
export const VOICE_RE = /^vieneu(-clone)?:[\p{L}\p{N} _-]{1,40}$/u;

export default {
  id: "tts", label: "Đọc lời", kind: "task",
  spawn({ dir, project }) {
    const { voice, rate } = project.settings;
    const cache = path.join(dir, "output", "_s2v", "cache", "tts"); // đúng chỗ synthesizeSentences của M1 tìm
    return { type: "canvas_tts", cmd: VENV_PYTHON, args: [path.join(ROOT, "pipeline", "canvas_tts.py"), path.join(dir, "input", "sentences.json"), cache, voice, rate, M1_VOICE] };
  },
  done: (result) => ({ synthesized: result?.synthesized ?? null, sentences: result?.sentences ?? null, voice: result?.voice ?? null }),
};
