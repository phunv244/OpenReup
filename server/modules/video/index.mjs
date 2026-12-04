/**
 * Module video: script_to_video (kịch bản cảnh → video.mp4 qua packages/politics-daily). Chạy nền trong hàng đợi chung (spawnTask).
 * Server không import politics-daily: chỉ ghi input.json rồi gọi CLI (Remotion 4.0.484 của gói đó không lẫn vào tiến trình server).
 */
import { VIDEO_FUNCTIONS } from "./functions.mjs";
import videoRoutes from "./routes.mjs";

export default { name: "video", routes: videoRoutes, functions: VIDEO_FUNCTIONS };
