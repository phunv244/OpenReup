/** Hàm /api/functions (MCP / Code Mode) của module video. */
import { num, str } from "../../core/schema.mjs";

export const VIDEO_FUNCTIONS = [
  {
    name: "script_to_video",
    description:
      "Dựng video 16:9 1920x1080 (H.264 + AAC) từ kịch bản cảnh openreup.scenes/1 (kind history|video): lời đọc theo câu bằng edge-tts hoặc VieNeu (giọng có cảm xúc, chạy trên máy), ảnh/clip Wikimedia (kiểm nguồn + giấy phép), bản đồ Natural Earth từ map.spec, phụ đề theo câu, dòng ghi công luôn hiện trên cảnh ảnh/clip. " +
      "Chạy nền trong hàng đợi chung; xong thì kết quả có mp4, out_dir, duration_sec, timings, mem (peak_tree_rss_mb = đỉnh RSS; peak_tree_rss_swap_mb = đỉnh của tổng RSS+swap từng mẫu; swap_used_delta_mb = swap hệ thống tăng thêm), credits. Ra tại downloads/<kind>/<ngày>-<job_id>/ (không ghi đè). 9:16 chưa hỗ trợ. Giọng (voice) có 3 dạng: xx-XX-<Tên>Neural (edge-tts), vieneu:<preset>, vieneu-clone:<slug>. Tag cảm xúc trong narration/tts_text: [cười], [thở dài], [hắng giọng] (chỉ VieNeu đọc; phụ đề không hiện tag).",
    route: ["POST", "/api/video/script"],
    task: true,
    result: (_a, ev) => {
      for (let i = (ev.logs || []).length - 1; i >= 0; i -= 1) {
        const at = String(ev.logs[i]).indexOf("@@RESULT ");
        if (at < 0) continue;
        try { const r = JSON.parse(ev.logs[i].slice(at + 9)); return { saved_files: ev.saved_files || [], ...r }; } catch { /* dòng hỏng */ }
      }
      return { saved_files: ev.saved_files || [] };
    },
    parameters: {
      doc: { type: "object", description: "Tài liệu cảnh openreup.scenes/1: {kind: history|video, scenes:[{id, type: image|video|map|card, narration, image (URL Wikimedia hoặc tệp trong downloads/), credit{author,license,source_page}, caption?, map.spec?, duration_sec?}]}. Cần doc hoặc doc_path." },
      doc_path: str("Đường dẫn tệp .json chứa doc, nằm trong downloads/ (thay cho doc)."),
      aspect: str("Tỉ lệ khung. M1 chỉ hỗ trợ 16:9.", { enum: ["16:9"], default: "16:9" }),
      voice: str("Giọng đọc, mặc định vi-VN-NamMinhNeural (edge-tts). 3 dạng: xx-XX-<Tên>Neural; vieneu:<preset> (vd vieneu:Hải Đăng, xem list_options); vieneu-clone:<slug> (tệp data/voices/<slug>.wav). Có cảm xúc: dùng giọng VieNeu và chèn [cười], [thở dài], [hắng giọng] vào lời.", { default: "vi-VN-NamMinhNeural" }),
      rate: str("Tốc độ đọc, vd +0% hoặc -5%.", { default: "+0%" }),
      pacing: { type: "object", description: "Nhịp cảnh {min_sec, max_sec}; mặc định {3, 20}. Cảnh ngắn hơn min_sec được đệm im lặng.", properties: { min_sec: { type: "number" }, max_sec: { type: "number" } } },
      concurrency: num("Số luồng dựng Remotion (1–4). Mặc định 1; chỉ dùng 2 khi RAM trống ≥ 4 GB và không có job dựng khác.", { default: 1, minimum: 1, maximum: 4 }),
      job_id: str("Mã job A-Z a-z 0-9 _ - (≤ 64). Mặc định tự sinh; trùng thư mục ra thì báo lỗi."),
    },
    required: [],
  },
];
