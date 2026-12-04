/** Kịch bản mẫu + ảnh mẫu tự tạo (FFmpeg vẽ gradient + chữ, không tải gì từ mạng, không dùng phim/ảnh người khác). */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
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

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); };
const hex = (h) => [(Number(h) >> 16) & 255, (Number(h) >> 8) & 255, Number(h) & 255];

/** PNG gradient chéo thuần Node (không cần ffmpeg): dự phòng khi thiếu ffmpeg, để tạo dự án mẫu không phụ thuộc môi trường. */
export function gradientPng(c0, c1, w = 1920, h = 1080) {
  const a = hex(c0), b = hex(c1), row = 1 + w * 3, raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const t = (x / w + y / h) / 2, o = y * row + 1 + x * 3;
    for (let k = 0; k < 3; k += 1) raw[o + k] = Math.round(a[k] + (b[k] - a[k]) * t);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}

/** Tạo 4 ảnh PNG 1920×1080 trong dir (ffmpeg vẽ chữ; thiếu/lỗi ffmpeg thì dùng gradient thuần Node). Trả danh sách tên tệp. */
export async function makeSampleImages(dir) {
  mkdirSync(dir, { recursive: true });
  const font = fontFile();
  const names = [];
  for (let i = 0; i < COLORS.length; i += 1) {
    const name = `mau-${i + 1}.png`, out = path.join(dir, name);
    const [c0, c1] = COLORS[i];
    let vf = "format=rgb24";
    if (font) vf += `,drawtext=fontfile='${font}':text='${LABELS[i]}':fontcolor=white@0.92:fontsize=96:x=(w-text_w)/2:y=(h-text_h)/2`;
    try { await run(FFMPEG_BIN, ["-y", "-v", "error", "-f", "lavfi", "-i", `gradients=s=1920x1080:c0=${c0}:c1=${c1}:x0=0:y0=0:x1=1920:y1=1080:d=1:r=1`, "-vf", vf, "-frames:v", "1", out]); } catch { writeFileSync(out, gradientPng(c0, c1)); }
    names.push(name);
  }
  return names;
}
