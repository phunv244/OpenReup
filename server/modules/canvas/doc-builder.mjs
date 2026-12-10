/**
 * Kịch bản dạng chữ → tài liệu cảnh openreup.scenes/1 cho script_to_video (M1, 16:9).
 * Quy ước: đoạn văn cách nhau bằng dòng trống = 1 cảnh; dòng đầu "# Tiêu đề" chỉ là tên, không được đọc.
 */
import { taggedSentences } from "../../../packages/politics-daily/src/speech-tags.mjs";

export const MOTIONS = ["zoom_in", "pan_l", "zoom_out", "pan_r"];
export const MAX_SCENES = 40;

/** Tách lời đọc thành câu — PHẢI giống splitSentences của packages/politics-daily/src/script-video/narrate.mjs (có test đối chiếu). */
export function splitSentences(text) {
  return String(text).replace(/\s+/g, " ").trim().split(/(?<=[.!?…])\s+/u).filter(Boolean);
}

/** @returns {{ title: string, paragraphs: string[] }} */
export function parseScript(text) {
  const norm = String(text ?? "").normalize("NFC").replace(/\r\n?/g, "\n").trim();
  const lines = norm.split("\n");
  let title = "";
  if (/^#\s+\S/.test(lines[0] ?? "")) title = lines.shift().replace(/^#\s+/, "").trim();
  const paragraphs = lines.join("\n").split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  return { title, paragraphs };
}

/** Lỗi nghiệp vụ có mã (hiện ở node trên giao diện). */
export class CanvasError extends Error {
  constructor(code, message, statusCode = 400, details = []) { super(message); this.name = "CanvasError"; this.code = code; this.statusCode = statusCode; this.details = details; }
}

/** Trần tổng ký tự của input/script.txt (UTF-16): MỘT nguồn cho bước nạp JSON (kiểm sớm) và writeScript (413). */
export const SCRIPT_TOTAL_MAX = 200_000;
/** Nội dung input/script.txt dựng từ tiêu đề + các đoạn lời đã trim: cùng hàm cho đo độ dài ở bước nạp và cho ghi tệp, nên hai bước không lệch nhau. */
export const scriptTextOf = (title, narrations) => `# ${title}\n\n${narrations.join("\n\n")}\n`;

/** Danh sách câu cần đọc (cho node Đọc lời): còn tag cảm xúc, tách đúng như narrate.mjs để khoá cache khớp. */
export function sentencesOf(paragraphs) {
  return paragraphs.flatMap((p, i) => taggedSentences(p).map(({ say: text }, k) => ({ id: `s${String(i + 1).padStart(2, "0")}#${k}`, text })));
}

/**
 * @param {string[]} paragraphs
 * @param {string[]} images  đường dẫn tuyệt đối tới ảnh trong assets/ của dự án
 */
export function buildSceneDoc(paragraphs, images, { voice }) {
  if (!paragraphs.length) throw new CanvasError("E_SCRIPT_EMPTY", "Kịch bản trống: dán chữ hoặc chọn tệp .txt.");
  if (paragraphs.length > MAX_SCENES) throw new CanvasError("E_SCRIPT_LONG", `Kịch bản quá dài cho bản chạy thử (${paragraphs.length} đoạn, tối đa ${MAX_SCENES}).`);
  if (!images.length) throw new CanvasError("E_NO_IMAGES", "Chưa có ảnh trong thư mục assets của dự án: thêm ảnh hoặc bấm “Dùng ảnh mẫu”.");
  return {
    schema: "openreup.scenes/1", aspect: "16:9", kind: "video", voice,
    scenes: paragraphs.map((narration, i) => ({
      id: `s${String(i + 1).padStart(2, "0")}`, type: "image", narration,
      image: images[i % images.length], duration_sec: null, motion: MOTIONS[i % MOTIONS.length],
      credit: { license: "tự tạo" },
    })),
  };
}
