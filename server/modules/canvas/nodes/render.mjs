/** Node 4 · Dựng video M1 16:9: gọi CLI script_to_video có sẵn (packages/politics-daily) qua hàng đợi chung. */
import path from "node:path";
import { JUNO_PACING } from "../juno-import.mjs";
import { hasSource } from "../repo.mjs";
import { M1_VOICE } from "./tts.mjs";
import { ROOT } from "../../../config.mjs";

export const CLI = path.join(ROOT, "packages", "politics-daily", "src", "script-video", "cli.mjs");

export default {
  id: "render", label: "Dựng video M1 · 16:9", kind: "task",
  /** job_id của M1 = r<thời gian>: thư mục ra output/video/<ngày>-<job_id>/ luôn mới, không ghi đè. */
  spawn({ dir, project, runId }) {
    const input = path.join(dir, "input", "m1-input.json");
    return {
      type: "script_to_video", cmd: process.execPath, args: [CLI, input, path.join(dir, "output"), dir],
      prepare: (fs) => fs.writeFileSync(input, JSON.stringify({ doc_path: path.join(dir, "input", "doc.json"), aspect: "16:9", voice: M1_VOICE, cache_tags: true, rate: project.settings.rate, job_id: runId, ...(hasSource(project.id) ? { pacing: JUNO_PACING } : {}) })),
    };
  },
  done: (result) => (result?.mp4 ? { mp4: result.mp4, duration_sec: result.duration_sec, width: result.width, height: result.height, warnings: (result.warnings ?? []).length } : {}),
};
