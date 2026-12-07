// Tham chiếu CHẬM: thuật toán DP gốc của 42087f8 (chưa tối ưu N4), giữ nguyên, không đổi thuật toán.
// Luật ngắt (COMPOUNDS, gapCost) KHÔNG chép ở đây: lấy từ src để đổi luật chỉ sửa một nơi.
import { SUBTITLE_MAX_W, subtitleWidth } from "../../src/video/overlay-plan.mjs";
import { gapCost } from "../../src/video/subtitle-phrase.mjs";

/**
 * Chia `text` thành các mảnh ≤ maxW, chỉ ngắt ở ranh giới cụm từ. Số mảnh ít nhất có thể; trong cùng số mảnh chọn cách ngắt chi phí thấp, cân đều.
 * Nếu không có cách nào hợp lệ (cụm không thể tách quá rộng), cho phép ngắt ở chỗ kém nhất thay vì tràn dòng.
 */
export function chunkSubtitlePhrasesLegacy(text, maxW = SUBTITLE_MAX_W) {
  const words = String(text).replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return [];
  const n = words.length, width = (i, j) => subtitleWidth(words.slice(i, j).join(" "));
  // Mảnh quá ngắn (≤ 1 từ hoặc < 30% khung) đọc vụn: phạt, trừ khi nó kết thúc bằng dấu câu mạnh.
  const fragment = (i, j, w) => (j - i === 1 ? 5 : w < 0.3 * maxW && !/[.;:!?…]$/.test(words[j - 1]) ? 2.5 : 0);
  if (width(0, n) <= maxW) return [words.join(" ")];
  for (const relax of [false, true]) {
    const cost = (i) => { const c = gapCost(words, i); return relax && c === Infinity ? 20 : c; };
    let found = null, minParts = 0;
    // Số mảnh tối thiểu hợp lệ, rồi thử thêm 1 mảnh (phạt 3): chấp nhận thêm khung để tránh ngắt sai cụm nghĩa.
    for (let parts = 2; parts <= n && (!found || parts <= minParts + 1); parts++) {
      const target = width(0, n) / parts;
      // best[k][j]: chi phí tốt nhất chia words[0..j) thành k mảnh
      const best = Array.from({ length: parts + 1 }, () => new Array(n + 1).fill(Infinity)), from = Array.from({ length: parts + 1 }, () => new Array(n + 1).fill(-1));
      best[0][0] = 0;
      for (let k = 1; k <= parts; k++) for (let j = k; j <= n; j++) for (let i = k - 1; i < j; i++) {
        if (best[k - 1][i] === Infinity) continue;
        const w = width(i, j);
        if (w > maxW) continue;
        const brk = i > 0 ? cost(i - 1) : 0;
        if (brk === Infinity) continue;
        const c = best[k - 1][i] + brk + 3 * ((w - target) / maxW) ** 2 + fragment(i, j, w);
        if (c < best[k][j]) { best[k][j] = c; from[k][j] = i; }
      }
      if (best[parts][n] === Infinity) continue;
      if (!found) minParts = parts;
      const total = best[parts][n] + 3 * (parts - minParts);
      if (!found || total < found.total) {
        const out = [];
        for (let k = parts, j = n; k > 0; k--) { const i = from[k][j]; out.unshift(words.slice(i, j).join(" ")); j = i; }
        found = { total, out };
      }
    }
    if (found) return found.out;
  }
  return words;
}
