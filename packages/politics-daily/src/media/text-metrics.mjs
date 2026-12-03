/**
 * Đo bề rộng chữ bằng bảng tiến thật của Noto Sans (config/fonts/noto-sans-metrics.json, sinh bởi scripts/gen-font-metrics.py).
 * Dùng để kiểm tràn dòng của thẻ SVG mà không cần trình dựng chữ. Weight ≥ 600 dùng bảng Bold, còn lại Regular.
 * Lõi media: chỉ import module có sẵn của Node.
 */
import { readFileSync } from "node:fs";

const TABLE = JSON.parse(readFileSync(new URL("../../config/fonts/noto-sans-metrics.json", import.meta.url), "utf8")).fonts["Noto Sans"];

/** Bề rộng (px) của chuỗi `text` ở cỡ `size`. `tracking`: giãn chữ theo em. */
export function textWidth(text, size, weight = 400, tracking = 0) {
  const key = weight >= 600 ? "bold" : "regular";
  const tab = TABLE[key], def = TABLE[`${key}_default`];
  let w = 0, n = 0;
  for (const ch of String(text).normalize("NFC")) { w += tab[ch] ?? def; n++; }
  return (w + n * tracking) * size;
}

/**
 * Ngắt dòng tham lam theo từ. Một từ rộng hơn `maxWidth` vẫn nằm trên dòng riêng (người gọi tự kiểm `overflow`).
 * @returns {{ lines: string[], overflow: boolean }}
 */
export function wrapLines(text, size, weight, maxWidth) {
  const words = String(text).trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "", overflow = false;
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && textWidth(next, size, weight) > maxWidth) { lines.push(cur); cur = w; } else cur = next;
    if (textWidth(w, size, weight) > maxWidth) overflow = true;
  }
  if (cur) lines.push(cur);
  return { lines, overflow };
}
