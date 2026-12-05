/** Node 3 · Ảnh/nguồn: ảnh nằm trong assets/ của dự án → tài liệu cảnh input/doc.json (chỉ ảnh cục bộ, không tải mạng). */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { buildSceneDoc, parseScript } from "../doc-builder.mjs";
import { fromJunoScript } from "../juno-import.mjs";
import { listAssets, readSource } from "../repo.mjs";

export default {
  id: "assets", label: "Ảnh / nguồn", kind: "sync",
  run({ dir, project, script }) {
    const source = readSource(project.id);
    if (source) { // ảnh URL (host được M1 cho phép) + credit thật (license/author), không cần ảnh cục bộ
      const { doc } = fromJunoScript(source);
      // `date` của kịch bản giữ trong doc: thư mục ra là output/video/<date>-<job> (job id mới mỗi lần chạy nên không trùng).
      const full = { schema: "openreup.scenes/1", aspect: "16:9", voice: project.settings.voice, ...doc };
      writeFileSync(path.join(dir, "input", "doc.json"), JSON.stringify(full, null, 2));
      return { detail: { source: "juno", images: doc.scenes.length, scenes: doc.scenes.length } };
    }
    const images = listAssets(project.id).map((a) => path.join(dir, "assets", a.name));
    const { paragraphs } = parseScript(script);
    const doc = buildSceneDoc(paragraphs, images, { voice: project.settings.voice });
    writeFileSync(path.join(dir, "input", "doc.json"), JSON.stringify(doc, null, 2));
    return { detail: { images: images.length, scenes: doc.scenes.length } };
  },
};
