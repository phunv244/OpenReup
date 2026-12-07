/**
 * Trọng số thời gian của từng mảnh phụ đề theo âm tiết LỜI ĐỌC (thuần). Tiếng Việt: mỗi từ cách nhau bằng khoảng trắng là một âm tiết.
 * Chữ hiển thị "21/11" đọc thành "hai mươi mốt tháng mười một" (5 âm tiết) nên chia theo số ký tự sẽ lệch mốc.
 * Không có `say` (lời đọc = chữ hiển thị) → trọng số = số âm tiết chữ hiển thị.
 */
const norm = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const toks = (s) => String(s).split(/\s+/).filter(Boolean);
const syl = (s) => String(s).split(/[\s\u2010-\u2015-]+/).filter(Boolean); // "U-cờ-ren-néc-gô" = 5 âm tiết

/**
 * @param {string[]} pieces  các mảnh hiển thị, ghép lại (cách nhau một khoảng trắng) là chữ câu
 * @param {string} [say]  lời đọc của cả câu
 * @returns {number[]} trọng số (số âm tiết đọc) của từng mảnh, > 0
 */
export function spokenWeights(pieces, say) {
  const owner = [];
  pieces.forEach((p, k) => syl(p).forEach(() => owner.push(k)));
  const disp = pieces.flatMap(syl).map(norm), spoken = syl(say ?? "").map(norm);
  const base = pieces.map((p) => Math.max(1, toks(p).length));
  if (!say || !spoken.length || !disp.length) return base;
  // LCS giữa chữ hiển thị và lời đọc (bỏ dấu câu, không phân biệt hoa thường).
  const n = disp.length, m = spoken.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = disp[i] && disp[i] === spoken[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const w = new Array(pieces.length).fill(0);
  let i = 0, j = 0, prev = owner[0];
  while (i < n && j < m) {
    if (disp[i] && disp[i] === spoken[j] && L[i][j] === L[i + 1][j + 1] + 1) { w[owner[i]] += 1; prev = owner[i]; i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) { prev = owner[i]; i++; } // từ hiển thị không đọc (vd dấu "–")
    else { w[prev] += 1; j++; }
  }
  while (j < m) { w[prev] += 1; j++; }
  return w.map((x, k) => (x > 0 ? x : base[k]));
}
