/** Node 5 · Xuất MP4: chép video dựng xong ra output/<slug>.mp4 (không ghi đè bản cũ: thêm hậu tố -2, -3…). */
import { copyFileSync, existsSync } from "node:fs";
import path from "node:path";
import { CanvasError } from "../doc-builder.mjs";

export default {
  id: "export", label: "Xuất MP4", kind: "sync",
  run({ dir, project, state }) {
    const src = state.nodes.render?.detail?.mp4;
    if (!src || !existsSync(src)) throw new CanvasError("E_NO_VIDEO", "Chưa có video từ bước Dựng video.");
    let out = path.join(dir, "output", `${project.slug}.mp4`);
    for (let n = 2; existsSync(out); n += 1) out = path.join(dir, "output", `${project.slug}-${n}.mp4`);
    copyFileSync(src, out);
    return { detail: { file: path.basename(out), rel: path.relative(dir, out), path: out }, output: { file: path.basename(out), path: out } };
  },
};
