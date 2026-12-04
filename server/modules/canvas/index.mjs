/**
 * Module canvas: giao diện canvas (C v2.1) + workflow Kịch bản → Đọc lời (VieNeu cục bộ) → Ảnh/nguồn → Dựng video M1 16:9 → Xuất MP4.
 * Tái dùng hàng đợi chung (spawnTask) và CLI script_to_video; mỗi node là 1 file trong nodes/. Dữ liệu: data/projects/<slug>-<thời gian>/.
 */
import { taskEvents } from "../../lib/tasks.mjs";
import canvasRoutes from "./routes.mjs";
import { createCanvasService } from "./service.mjs";

export default {
  name: "canvas",
  init: (ctx) => createCanvasService({ onTaskEnd: (fn) => ctx.listen(taskEvents, "end", fn) }),
  routes: canvasRoutes,
};
