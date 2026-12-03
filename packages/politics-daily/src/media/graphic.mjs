/** Đồ họa thay thế tự tạo khi không có hình hợp lệ (không cần giấy phép bên thứ ba). */
import { mkdir } from "node:fs/promises";
import path from "node:path";

const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

export async function makeGraphic(label, outFile, { width = 1404, height = 2496 } = {}) {
  const { default: sharp } = await import("sharp"); // nạp muộn: unit test/CI không cần node_modules
  await mkdir(path.dirname(outFile), { recursive: true });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#16243a"/><stop offset="1" stop-color="#3a1d2e"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${width / 2}" cy="${height / 2}" r="520" fill="none" stroke="#ffffff22" stroke-width="6"/><text x="50%" y="50%" text-anchor="middle" font-family="Noto Sans, DejaVu Sans" font-size="110" font-weight="700" fill="#ffffffcc">${esc(label)}</text></svg>`;
  await sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toFile(outFile);
  return outFile;
}
