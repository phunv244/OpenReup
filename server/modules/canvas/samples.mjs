/** Kịch bản mẫu + ảnh mẫu tự tạo (FFmpeg vẽ gradient + chữ, không tải gì từ mạng, không dùng phim/ảnh người khác). */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { DATA_DIR, FFMPEG_BIN } from "../../config.mjs";

const run = promisify(execFile);

export const SAMPLE_SCRIPT = `# Một ngày làm việc tại xưởng in

Sáng sớm, xưởng in nhỏ trên phố cũ bắt đầu một ngày mới. Ánh đèn vàng chiếu lên những chồng giấy còn thơm mùi mực.

Người thợ già kiểm tra từng con chữ chì trước khi xếp vào khuôn. Mỗi lỗi nhỏ đều có thể làm hỏng cả một trang sách.

Buổi trưa, máy in chạy đều đặn và nhịp nhàng. Những trang đầu tiên được bày ra bàn để soát lại lần cuối.

Chiều muộn, cuốn sách đã sẵn sàng. Họ gói lại cẩn thận, và ngày làm việc khép lại bằng một tách trà nóng.`;

const COLORS = [["0x1e3a5f", "0x5fd8c4"], ["0x3b1f4a", "0xf2a65a"], ["0x123524", "0xbfd86a"], ["0x4a1f2b", "0x6aa8f2"]];
const LABELS = ["Sáng sớm", "Con chữ", "Máy in", "Hoàn thành"];

function fontFile() {
  const f = path.join(DATA_DIR, "fonts", "be-vietnam-pro-bold.ttf");
  return existsSync(f) ? f : null;
}

/** Tạo 4 ảnh PNG 1920×1080 trong dir. Trả danh sách tên tệp. */
export async function makeSampleImages(dir) {
  mkdirSync(dir, { recursive: true });
  const font = fontFile();
  const names = [];
  for (let i = 0; i < COLORS.length; i += 1) {
    const name = `mau-${i + 1}.png`, out = path.join(dir, name);
    const [c0, c1] = COLORS[i];
    let vf = "format=rgb24";
    if (font) vf += `,drawtext=fontfile='${font}':text='${LABELS[i]}':fontcolor=white@0.92:fontsize=96:x=(w-text_w)/2:y=(h-text_h)/2`;
    await run(FFMPEG_BIN, ["-y", "-v", "error", "-f", "lavfi", "-i", `gradients=s=1920x1080:c0=${c0}:c1=${c1}:x0=0:y0=0:x1=1920:y1=1080:d=1:r=1`, "-vf", vf, "-frames:v", "1", out]);
    names.push(name);
  }
  return names;
}
