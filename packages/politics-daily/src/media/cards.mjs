/**
 * D5: thẻ và lớp phủ SVG 1920×1080 cho bản tin 16:9, theo Designer TC-A5-03 v2 / v2b / v2c.
 * Mỗi hàm trả `{ svg, boxes, clearRatio, errors, warnings }`. Lớp phủ trong suốt (nền "none") được ghép lên ảnh/video ở D8;
 * thẻ mở đầu, thẻ kết và đồ họa thay thế có nền riêng. Không cắt chữ bằng "…": tràn thì báo lỗi để biên tập rút gọn.
 * Lõi media: chỉ import module cùng thư mục.
 */
import { textWidth, wrapLines } from "./text-metrics.mjs";

export const W = 1920, H = 1080;
export const COLOR = Object.freeze({ accent: "#FFC83D", onAccent: "#0B1220", white: "#FFFFFF", muted: "#D5DCE8", scrim: "#090F1C" });
export const SCRIM = 0.84, SCRIM_STRONG = 0.90, DIM = 0.55;
export const MARGIN_X = 96, MARGIN_Y = 64;
/** Nhãn loại tư liệu ở dòng gộp (A5-01: ảnh tư liệu phải có nhãn "ẢNH TƯ LIỆU"). */
export const MEDIA_LABEL = Object.freeze({ image: "ẢNH TƯ LIỆU", video: "VIDEO TƯ LIỆU", graphic: "ĐỒ HỌA MINH HỌA", map: "BẢN ĐỒ MINH HỌA" });
export const LIMITS = Object.freeze({ subtitleChars: 44, introLineChars: 38, introTinChars: 70, introLines: 2, introPageTins: 4, outroSourcesMax: 3, quoteLines: 2, titleLines: 3, titleSizes: [72, 70, 68, 66, 64] });
export const SECONDS = Object.freeze({ title: 4, introPage1: 4, introPage2: 4.5, introTwoPages: 9, outro: 5 });

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const r1 = (n) => Math.round(n * 10) / 10;
const upper = (s) => String(s).toLocaleUpperCase("vi");
const FONT = 'font-family="Noto Sans, DejaVu Sans, Liberation Sans, sans-serif"';
const err = (code, at, message) => ({ code, at, message });

/** Hình chữ nhật bo góc riêng từng góc [tl, tr, br, bl]. */
function panel(x, y, w, h, { r = [12, 12, 12, 12], alpha = SCRIM } = {}) {
  const [a, b, c, d] = r;
  const path = `M${r1(x + a)} ${r1(y)}H${r1(x + w - b)}Q${r1(x + w)} ${r1(y)} ${r1(x + w)} ${r1(y + b)}V${r1(y + h - c)}Q${r1(x + w)} ${r1(y + h)} ${r1(x + w - c)} ${r1(y + h)}H${r1(x + d)}Q${r1(x)} ${r1(y + h)} ${r1(x)} ${r1(y + h - d)}V${r1(y + a)}Q${r1(x)} ${r1(y)} ${r1(x + a)} ${r1(y)}Z`;
  return { svg: `<path d="${path}" fill="${COLOR.scrim}" fill-opacity="${alpha}"/>`, box: { x, y, w, h, a: alpha } };
}
/** Chữ; `y` là đường cơ sở. */
const text = (x, y, size, weight, fill, s, { anchor = "start", tracking = 0 } = {}) =>
  `<text x="${r1(x)}" y="${r1(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${tracking ? ` letter-spacing="${r1(tracking * size)}"` : ""} ${FONT}>${esc(s)}</text>`;
/** Đường cơ sở để chữ cỡ `size` nằm giữa dọc hộp [top, top+h] (chiều cao chữ hoa Noto Sans ≈ 0,714 em). */
const mid = (top, h, size) => top + h / 2 + size * 0.357;
const rectSvg = (x, y, w, h, fill, r = 0) => `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="${r}" fill="${fill}"/>`;
const wrap = (parts, bg = "none", extra = "") => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${extra}${bg === "dim" ? `<rect width="${W}" height="${H}" fill="${COLOR.scrim}" fill-opacity="${DIM}"/>` : ""}\n${parts.join("\n")}\n</svg>`;

/** Tỉ lệ pixel "ảnh rõ" (không bị thẻ có alpha ≥ 0,20 che) trên khung 1920×1080, lấy mẫu bước 4 px. */
export function clearRatio(boxes) {
  const nx = Math.ceil((W - 2) / 4), ny = Math.ceil((H - 2) / 4); // số điểm mẫu theo x, y: 2, 6, 10, …
  const hit = new Uint8Array(nx * ny);
  const span = (from, size, n) => [Math.max(0, Math.ceil((from - 2) / 4)), Math.min(n, Math.ceil((from + size - 2) / 4))]; // [đầu, cuối) các chỉ số mẫu nằm trong [from, from+size)
  for (const b of boxes) {
    if (!(b.a >= 0.2)) continue; // NaN/thiếu alpha không bị tính là che
    const [x0, x1] = span(b.x, b.w, nx), [y0, y1] = span(b.y, b.h, ny);
    for (let j = y0; j < y1; j++) hit.fill(1, j * nx + x0, j * nx + Math.max(x0, x1));
  }
  let covered = 0;
  for (let i = 0; i < hit.length; i++) covered += hit[i];
  return (hit.length - covered) / hit.length;
}

// ───────────────────────── thành phần ─────────────────────────

/** Chip trạng thái ổn định: ô số + KHU VỰC. Cao 74, tại (96, 64). */
function chip(index, region, dy = 0) {
  const x = MARGIN_X, y = MARGIN_Y + dy, h = 74, tw = textWidth(upper(region), 48, 700);
  const w = 9 + 56 + 16 + tw + 24;
  const p = panel(x, y, w, h, { r: [16, 16, 16, 16] });
  return { w, h, svg: [p.svg, rectSvg(x + 9, y + 9, 56, 56, COLOR.accent, 12), text(x + 37, mid(y + 9, 56, 40), 40, 700, COLOR.onAccent, index, { anchor: "middle" }), text(x + 81, mid(y, h, 48), 48, 700, COLOR.accent, upper(region))], boxes: [p.box], errors: needText(region, "region") };
}

/** Trường chữ bắt buộc: rỗng/chỉ dấu cách → E_FIELD. */
const needText = (value, at) => (String(value ?? "").trim() ? [] : [err("E_FIELD", at, `thiếu ${at}: không được rỗng`)]);

/** Thẻ tên nguồn: ≤ 3 tên rồi "+N" (đủ chỗ thì giữ nhiều tên hơn, tối đa 3). Không có chỗ cho cả tên đầu → lỗi. */
function sourceCard(names, { x, y, size, h, maxW, pad = [20, 28] }) {
  const list = (Array.isArray(names) ? names : []).map((n) => String(n ?? "").trim()).filter(Boolean);
  const fit = (k) => `${list.slice(0, k).join(" · ")}${list.length > k ? ` +${list.length - k}` : ""}`;
  const errors = [];
  if (!list.length) return { w: 0, h, label: "", svg: [], boxes: [], errors: [err("E_SOURCE_MISSING", "sources", "thiếu tên nguồn: thẻ nguồn không được rỗng")] };
  let k = Math.min(3, list.length), label = fit(k);
  while (k > 1 && 8 + pad[0] + textWidth(label, size, 700) + pad[1] > maxW) label = fit(--k);
  const w = 8 + pad[0] + textWidth(label, size, 700) + pad[1];
  if (w > maxW) errors.push(err("E_SOURCE_LONG", "sources", `tên nguồn "${label}" rộng ${Math.round(w)} px, quá ${Math.round(maxW)} px; dùng tên ngắn`));
  const p = panel(x, y, w, h, { r: [4, 16, 16, 4] });
  return { w, h, label, svg: [p.svg, rectSvg(x, y, 8, h, COLOR.accent), text(x + 8 + pad[0], mid(y, h, size), size, 700, COLOR.white, label)], boxes: [p.box], errors };
}

/**
 * Dòng gộp: `Cập nhật HH:mm | Ảnh: Tác giả · Giấy phép | NHÃN`. Một dòng ở y 952; credit quá dài thì hai dòng (đỉnh 882), không giảm cỡ, không cắt.
 * @returns {{ svg: string[], boxes: object[], errors: object[], top: number, lift: number, twoLine: boolean }}
 */
function combinedLine({ time, creditText, label }, up = 0) {
  const errors = [];
  if (!/^\d{2}:\d{2}$/.test(String(time ?? ""))) errors.push(err("E_TIME", "time", `giờ phải dạng HH:mm, nhận "${time}"`));
  const t = `Cập nhật ${time}`, tw = textWidth(t, 48, 400), cw = textWidth(creditText, 48, 400), pw = textWidth(label, 48, 800) + 40;
  const x = MARGIN_X, maxW = W - 2 * MARGIN_X;
  const one = 18 + tw + 16 + 4 + 16 + cw + 16 + pw + 8;
  const pill = (px, py) => [rectSvg(px, py, pw, 48, COLOR.accent, 24), text(px + pw / 2, mid(py, 48, 48), 48, 800, COLOR.onAccent, label, { anchor: "middle" })];
  if (one <= maxW) {
    const y = 952 - up, p = panel(x, y, one, 64);
    const cx = x + 18 + tw + 16;
    return { svg: [p.svg, text(x + 18, mid(y, 64, 48), 48, 400, COLOR.white, t), rectSvg(cx, y + 14, 4, 36, "#FFFFFF59"), text(cx + 4 + 16, mid(y, 64, 48), 48, 400, COLOR.white, creditText), ...pill(cx + 4 + 16 + cw + 16, y + 8)], boxes: [p.box], errors, top: y, lift: up, twoLine: false };
  }
  const line2 = 18 + tw + 16 + pw + 8, w = Math.max(18 + cw + 18, line2);
  if (w > maxW) errors.push(err("E_CREDIT_LONG", "credit", `credit "${creditText}" rộng ${Math.round(18 + cw + 18)} px, quá ${maxW} px kể cả khi xuống 2 dòng; rút gọn tên tác giả`));
  const y = 882 - up, p = panel(x, y, w, 134);
  return { svg: [p.svg, text(x + 18, mid(y, 67, 48), 48, 400, COLOR.white, creditText), text(x + 18, mid(y + 67, 67, 48), 48, 400, COLOR.white, t), ...pill(x + 18 + tw + 16, y + 67 + 9)], boxes: [p.box], errors, top: y, lift: 70 + up, twoLine: true };
}

/** Phụ đề một dòng ≤ 1556 px, đáy y 831 (dời lên `lift` px khi dòng gộp hai dòng). */
function subtitle(textIn, lift = 0, { strong = false } = {}) {
  const s = String(textIn).trim(), errors = [];
  const w = textWidth(s, 64, 600) + 56;
  if (w > 1556) errors.push(err("E_SUBTITLE_LONG", "subtitle", `phụ đề rộng ${Math.round(w)} px, quá 1556 px`));
  const x = (W - w) / 2, y = 831 - lift - 107, p = panel(x, y, w, 107, strong ? { alpha: SCRIM_STRONG } : undefined);
  // strong (cảnh dựng từ kịch bản): nền đậm hơn + viền chữ đen mảnh, đọc được cả trên ảnh sáng (trời trắng).
  const t = text(W / 2, mid(y, 107, 64), 64, 600, COLOR.white, s, { anchor: "middle" });
  return { svg: [p.svg, strong ? t.replace("<text ", '<text stroke="#000000" stroke-opacity="0.9" stroke-width="5" stroke-linejoin="round" paint-order="stroke fill" ') : t], boxes: [p.box], errors };
}

/** Thẻ tiêu đề (4 s đầu mỗi tin): ô số + KHU VỰC + tiêu đề ≤ 3 dòng, 72 → 64 px. Không cắt "…". */
function titleCard(index, region, title, dy = 0) {
  const x = MARGIN_X, y = MARGIN_Y + dy, maxW = 1180, padX = 28, innerW = maxW - 2 * padX, errors = [];
  let size = LIMITS.titleSizes[0], lines = [];
  for (const sz of LIMITS.titleSizes) { size = sz; const r = wrapLines(title, sz, 800, innerW); lines = r.lines; if (lines.length <= LIMITS.titleLines && !r.overflow) break; }
  const over = lines.length > LIMITS.titleLines || wrapLines(title, size, 800, innerW).overflow;
  if (over) errors.push(err("E_TITLE_LONG", "title", `tiêu đề không vừa ${LIMITS.titleLines} dòng ở ${size} px (${[...title].length} ký tự); biên tập rút gọn`));
  const lh = Math.round(size * 1.12), head = 72, h = 16 + head + 8 + lines.length * lh + 16;
  const w = Math.min(maxW, Math.max(...lines.map((l) => textWidth(l, size, 800)), 9 + 72 + 16 + textWidth(upper(region), 48, 700)) + 2 * padX);
  const p = panel(x, y, w, h, { r: [16, 16, 16, 16] });
  const svg = [p.svg, rectSvg(x + padX, y + 16, 72, 72, COLOR.accent, 14), text(x + padX + 36, mid(y + 16, 72, 48), 48, 700, COLOR.onAccent, index, { anchor: "middle" }), text(x + padX + 72 + 16, mid(y + 16, 72, 48), 48, 700, COLOR.accent, upper(region))];
  lines.forEach((l, i) => svg.push(text(x + padX, y + 16 + head + 8 + i * lh + size * 0.9, size, 800, COLOR.white, l)));
  return { w, h, size, lines: lines.length, svg, boxes: [p.box], errors };
}

// ───────────────────────── lớp phủ cho cảnh có ảnh/video ─────────────────────────

const result = (parts, boxes, errors, warnings = [], bg = "none", extra = "") => ({ svg: wrap(parts.flat(), bg, extra), boxes, clearRatio: clearRatio(boxes), errors, warnings });
/** Cảnh bản đồ: ảnh PNG đã có thanh tiêu đề (đáy y 140) và thanh credit (đỉnh y 1008); `inset` dời chip/thẻ nguồn xuống dưới thanh trên và dòng gộp lên trên thanh dưới. */
/** Vùng bản đồ phải để trống trên cảnh map (y 240–870, toạ độ khung 1080): chỉ chip/thẻ nguồn phía trên, phụ đề/dòng gộp phía dưới được nằm ngoài. */
export const MAP_SAFE = Object.freeze({ y0: 240, y1: 870 });
/** Các hộp chạm vùng bản đồ (thẻ tiêu đề, thẻ trích… che bản đồ). */
export const mapCovering = (boxes) => boxes.filter((b) => b.y < MAP_SAFE.y1 && b.y + b.h > MAP_SAFE.y0);
export const MAP_INSET = Object.freeze({ top: 140 + 16 - MARGIN_Y, bottom: 16 });
/**
 * Cảnh bản đồ: thanh credit nướng sẵn trong PNG đã có "Nền: Natural Earth…" và huy hiệu "BẢN ĐỒ MINH HỌA" ở thanh trên, nên lớp phủ chỉ thêm "Cập nhật HH:mm" ở bên phải thanh credit
 * (không dựng khung credit 2 dòng/huy hiệu trùng). Phụ đề một dòng nằm y 880–987 (lift âm), phía dưới vùng nhãn bản đồ (y 240–870).
 */
function mapUpdateLine(time) {
  const errors = [];
  if (!/^\d{2}:\d{2}$/.test(String(time ?? ""))) errors.push(err("E_TIME", "time", `giờ phải dạng HH:mm, nhận "${time}"`));
  return { svg: [text(W - 48, 1008 + 36 + 32 * 0.35, 32, 400, COLOR.white, `Cập nhật ${time}`, { anchor: "end" })], boxes: [], errors, top: 1008, lift: -156, twoLine: false };
}
const common = ({ sources = [], time, creditText, label, inset }) => ({ line: inset ? mapUpdateLine(time) : combinedLine({ time, creditText, label }), names: sources });

/**
 * Trạng thái ổn định: chip + thẻ nguồn (hàng trên, cỡ 56) + phụ đề + dòng gộp.
 * @param {{ index: number|string, region: string, sources: string[], time: string, creditText: string, label: string, subtitle?: string }} o
 */
export function steadyLayer(o) {
  const { line } = common(o), dy = o.inset?.top ?? 0, c = chip(o.index, o.region, dy);
  const src = sourceCard(o.sources, { x: MARGIN_X + c.w + 16, y: MARGIN_Y + dy, size: 56, h: 74, maxW: W - 2 * MARGIN_X - c.w - 16 });
  const parts = [c.svg, src.svg, line.svg], boxes = [...c.boxes, ...src.boxes, ...line.boxes], errors = [...line.errors, ...c.errors, ...src.errors];
  if (o.subtitle) { const s = subtitle(o.subtitle, line.lift); parts.push(s.svg); boxes.push(...s.boxes); errors.push(...s.errors); }
  return result(parts, boxes, errors);
}

/** 4 s đầu mỗi tin: thẻ tiêu đề, thẻ nguồn ở y 865 (cỡ 60), dòng gộp; phụ đề tắt. */
export function titleLayer(o) {
  const { line } = common(o), t = titleCard(o.index, o.region, String(o.title ?? ""), o.inset?.top ?? 0);
  const src = sourceCard(o.sources, { x: MARGIN_X, y: 865 - Math.max(0, line.lift), size: 60, h: 87, maxW: 1200, pad: [24, 28] });
  return result([t.svg, src.svg, line.svg], [...t.boxes, ...src.boxes, ...line.boxes], [...needText(o.title, "title"), ...needText(o.region, "region"), ...t.errors, ...src.errors, ...line.errors]);
}

/**
 * Thẻ trích dẫn: tên bên + nguồn + giờ, câu trích 56 px ≤ 2 dòng (≈ 80 ký tự), thay phụ đề; vẫn có chip, thẻ nguồn, dòng gộp.
 * Dài hơn 2 dòng → lỗi E_QUOTE_LONG: chia hai cảnh trích hoặc rút gọn, không cắt "…".
 */
export function quoteLayer(o) {
  const { line } = common(o), dy = o.inset?.top ?? 0, c = chip(o.index, o.region, dy);
  const src = sourceCard(o.sources, { x: MARGIN_X + c.w + 16, y: MARGIN_Y + dy, size: 56, h: 74, maxW: W - 2 * MARGIN_X - c.w - 16 });
  const errors = [...needText(o.quote, "quote"), ...needText(o.speaker, "speaker"), ...needText(o.quoteSource, "quoteSource"), ...line.errors, ...c.errors, ...src.errors];
  const q = `“${String(o.quote).trim()}”`, padL = 36, padR = 32, innerW = 1400 - padL - padR;
  const { lines, overflow } = wrapLines(q, 56, 600, innerW);
  if (lines.length > LIMITS.quoteLines || overflow) errors.push(err("E_QUOTE_LONG", "quote", `câu trích ${lines.length} dòng ở 56 px (${[...o.quote].length} ký tự), quá ${LIMITS.quoteLines} dòng; chia 2 cảnh hoặc rút gọn`));
  const head = `${upper(o.speaker ?? "")}`, tail = `· ${o.quoteSource ?? ""}${o.quoteTime ? ` · ${o.quoteTime}` : ""}`, gap = 16;
  const headW = textWidth(head, 48, 800) + gap + textWidth(tail, 48, 400);
  if (headW > innerW) errors.push(err("E_QUOTE_HEADER_LONG", "speaker", `dòng đầu thẻ trích (người nói + nguồn + giờ) rộng ${Math.round(headW)} px, quá ${innerW} px; rút gọn tên người nói hoặc nguồn`));
  const lh = Math.round(56 * 1.3), h = 20 + 64 + lines.length * lh + 20, bottom = 831 - line.lift, y = bottom - h;
  const w = Math.min(1400, Math.max(...lines.map((l) => textWidth(l, 56, 600)), textWidth(head, 48, 800) + gap + textWidth(tail, 48, 400)) + padL + padR);
  const p = panel(MARGIN_X, y, w, h, { r: [4, 16, 16, 4] });
  const parts = [c.svg, src.svg, line.svg, p.svg, rectSvg(MARGIN_X, y, 10, h, COLOR.accent), text(MARGIN_X + padL, y + 20 + 44, 48, 800, COLOR.accent, head), text(MARGIN_X + padL + textWidth(head, 48, 800) + gap, y + 20 + 44, 48, 400, COLOR.muted, tail)];
  lines.forEach((l, i) => parts.push(text(MARGIN_X + padL, y + 20 + 64 + i * lh + 44, 56, 600, COLOR.white, l)));
  return result(parts, [...c.boxes, ...src.boxes, ...line.boxes, p.box], errors);
}

/**
 * Đồ họa thay thế (không có ảnh): nền gradient + lưới chấm + vầng sáng, tên khu vực 128 px IN HOA ≤ 2 dòng, rồi chip/nguồn/phụ đề/dòng gộp như cảnh ảnh.
 * `bigText`: chữ lớn (mặc định = region).
 */
export function graphicLayer(o) {
  const base = steadyLayer({ ...o, label: MEDIA_LABEL.graphic });
  const big = upper(o.bigText ?? o.region), errors = [...base.errors];
  const { lines, overflow } = wrapLines(big, 128, 800, W - 2 * MARGIN_X);
  if (lines.length > 2 || overflow) errors.push(err("E_GRAPHIC_LONG", "bigText", `chữ lớn ${lines.length} dòng ở 128 px, quá 2 dòng; rút gọn tên khu vực`));
  const defs = `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0F1B2D"/><stop offset="1" stop-color="#1B3A5F"/></linearGradient><radialGradient id="glow" cx="0.62" cy="0.46" r="0.5"><stop offset="0" stop-color="${COLOR.accent}" stop-opacity="0.22"/><stop offset="1" stop-color="${COLOR.accent}" stop-opacity="0"/></radialGradient><pattern id="dots" width="36" height="36" patternUnits="userSpaceOnUse"><circle cx="18" cy="18" r="1" fill="#FFFFFF" fill-opacity="0.16"/></pattern></defs>`;
  const bg = [`<rect width="${W}" height="${H}" fill="url(#bg)"/>`, `<rect width="${W}" height="${H}" fill="url(#dots)"/>`, `<rect width="${W}" height="${H}" fill="url(#glow)"/>`];
  const y0 = 300 - (lines.length - 1) * 64;
  const bigSvg = lines.slice(0, 2).map((l, i) => text(W / 2, y0 + i * 140 + 100, 128, 800, "#FFFFFFEB", l, { anchor: "middle" }));
  const inner = base.svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs}\n${bg.join("\n")}\n${bigSvg.join("\n")}${inner}</svg>`, boxes: base.boxes, clearRatio: base.clearRatio, errors, warnings: base.warnings };
}

// ───────────────────────── thẻ toàn cảnh (miễn ngưỡng ảnh rõ 70%) ─────────────────────────

/** Chia trang thẻ mở đầu: ≤4 tin 1 trang; 5–8 tin 2 trang (⌈N/2⌉ + còn lại); >8: tin 1–4, rồi tin 5–7 + "và N−7 tin khác". */
export function paginateIntro(n) {
  if (n <= LIMITS.introPageTins) return [{ from: 0, to: n, more: 0 }];
  if (n <= 8) { const a = Math.ceil(n / 2); return [{ from: 0, to: a, more: 0 }, { from: a, to: n, more: 0 }]; }
  return [{ from: 0, to: 4, more: 0 }, { from: 4, to: 7, more: n - 7 }];
}

/**
 * Thẻ mở đầu liệt kê. `titles`: tiêu đề rút gọn từng tin (≤ ~70 ký tự, ≤ 2 dòng 48/700). Ảnh nền làm tối phẳng .55; `credit` (nếu có ảnh nền) giữ dòng gộp.
 * @param {{ titles: string[], date: string, credit?: { time: string, creditText: string, label: string } }} o   date dạng "03/12/2026"
 * @returns {{ pages: { svg: string, seconds: number, from: number, to: number }[], seconds: number, errors: object[] }}
 */
/** Ngắt dòng cân bằng: giữ số dòng của cách ngắt tham lam nhưng thu hẹp bề rộng tới mức nhỏ nhất còn giữ được số dòng đó (không để dòng cuối chỉ một từ lẻ). */
function balancedWrap(text, size, weight, maxW) {
  const base = wrapLines(text, size, weight, maxW);
  if (base.overflow || base.lines.length < 2) return base;
  let best = base, lo = maxW / 2, hi = maxW;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2, r = wrapLines(text, size, weight, mid);
    if (!r.overflow && r.lines.length === base.lines.length) { best = r; hi = mid; } else lo = mid;
  }
  return best;
}

export function introCards({ titles, date, credit }) {
  if (!Array.isArray(titles) || !titles.length) return { pages: [], seconds: 0, errors: [err("E_FIELD", "titles", "thiếu titles: thẻ mở đầu cần ít nhất một tiêu đề")] };
  const errors = [], pagesSpec = paginateIntro(titles.length), many = pagesSpec.length > 1;
  // Designer chốt: mỗi tin tối đa 2 dòng, chữ 48/700, ≈38 ký tự/dòng, ≤ ≈70 ký tự/tin; dài hơn thì báo lỗi, không cắt chữ.
  const textX = 32 + 56 + 16, textW = 1300 - textX - 32, wrapped = titles.map((t) => (String(t ?? "").trim() ? balancedWrap(String(t).trim(), 48, 700, textW) : { lines: [], overflow: false }));
  titles.forEach((t, i) => {
    if (!String(t ?? "").trim()) { errors.push(err("E_FIELD", `titles[${i}]`, `thiếu titles[${i}]: tiêu đề mở đầu không được rỗng`)); return; }
    const n = [...String(t).trim()].length;
    if (n > LIMITS.introTinChars) errors.push(err("E_INTRO_LINE_LONG", `titles[${i}]`, `tiêu đề mở đầu ${n} ký tự, quá ${LIMITS.introTinChars}; rút gọn`));
    else if (wrapped[i].overflow) errors.push(err("E_INTRO_LINE_LONG", `titles[${i}]`, `tiêu đề mở đầu có từ rộng hơn một dòng (${textW} px ở 48/700); đổi từ hoặc rút gọn`));
    else if (wrapped[i].lines.length > LIMITS.introLines) errors.push(err("E_INTRO_LINE_LONG", `titles[${i}]`, `tiêu đề mở đầu xuống ${wrapped[i].lines.length} dòng, quá ${LIMITS.introLines} dòng ở 48/700; rút gọn`));
  });
  const ROW = 132, HEAD = 116;
  const pages = pagesSpec.map((pg, pi) => {
    const rows = pg.to - pg.from, h = HEAD + (pg.more ? rows + 1 : many ? 4 : rows) * ROW, x = MARGIN_X, y = MARGIN_Y, w = 1300;
    const p = panel(x, y, w, h, { alpha: SCRIM_STRONG, r: [16, 16, 16, 16] });
    const indic = many ? `${date} · ${pi + 1}/${pagesSpec.length}` : date;
    const parts = [p.svg, text(x + 32, y + 24 + 44, 48, 800, COLOR.accent, "BẢN TIN CHÍNH TRỊ", { tracking: 0.12 }), text(x + w - 32, y + 24 + 44, 48, 400, COLOR.muted, indic, { anchor: "end" }), rectSvg(x + 32, y + 92, w - 64, 4, COLOR.accent)];
    for (let i = pg.from; i < pg.to; i++) {
      const ry = y + HEAD + (i - pg.from) * ROW, lines = wrapped[i].lines.length ? wrapped[i].lines : [String(titles[i] ?? "")], lh = 60;
      const top = ry + (ROW - lines.length * lh) / 2;
      parts.push(rectSvg(x + 32, ry + (ROW - 56) / 2, 56, 56, COLOR.accent, 12), text(x + 60, mid(ry + (ROW - 56) / 2, 56, 40), 40, 700, COLOR.onAccent, i + 1, { anchor: "middle" }));
      lines.forEach((ln, k) => parts.push(text(x + textX, mid(top + k * lh, lh, 48), 48, 700, COLOR.white, ln)));
    }
    if (pg.more) parts.push(text(x + textX, mid(y + HEAD + rows * ROW, ROW, 48), 48, 400, COLOR.muted, `và ${pg.more} tin khác`));
    const boxes = [p.box];
    if (credit) { const l = combinedLine(credit); parts.push(l.svg); boxes.push(...l.boxes); errors.push(...l.errors); }
    return { svg: wrap(parts.flat(), "dim"), seconds: many ? SECONDS.introPage2 : SECONDS.introPage1, from: pg.from, to: pg.to, boxes, height: h };
  });
  return { pages, seconds: pages.reduce((a, p) => a + p.seconds, 0), errors };
}

/** Xếp nguồn cho thẻ kết: theo số tin của mỗi nguồn trong bản tin (nhiều trước), bằng nhau thì theo thứ tự chữ cái. `perTopic`: mảng danh sách nguồn của từng tin. */
export function rankOutlets(perTopic) {
  const count = new Map();
  for (const outlets of perTopic) for (const o of new Set((outlets ?? []).map((x) => String(x ?? "").trim()).filter(Boolean))) count.set(o, (count.get(o) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "vi")).map(([name]) => name);
}

/** Nguồn ở thẻ kết (danh sách đã xếp hạng): tối đa 3 tên, còn nguồn khác thì thêm " +N"; dòng rộng hơn `maxW` px thì bỏ bớt tên từ cuối và tăng N. */
export function outroSources(names, { maxW = 1320, prefix = "Tổng hợp từ: " } = {}) {
  const all = [...new Set(names.map((n) => String(n ?? "").trim()).filter(Boolean))];
  let k = Math.min(all.length, LIMITS.outroSourcesMax);
  const make = (n) => all.slice(0, n).join(" · ") + (all.length > n ? ` +${all.length - n}` : "");
  while (k > 1 && textWidth(prefix + make(k), 48, 400) > maxW) k--;
  return make(k);
}

/** Thẻ kết 5 s: ≤ 4 nguồn đầy đủ (hoặc 3 + "+N"), chữ nhỏ nhất 48 px, nền làm tối .55, dòng gộp credit nếu có ảnh nền. */
export function outroCard({ sources, credit }) {
  const errors = [], x = MARGIN_X, w = 1400, h = 422, y = 329;
  if (!(Array.isArray(sources) && sources.some((x) => String(x ?? "").trim()))) errors.push(err("E_SOURCE_MISSING", "sources", "thiếu tên nguồn: thẻ kết không được rỗng"));
  const list = outroSources(Array.isArray(sources) ? sources : []), line = `Tổng hợp từ: ${list}`, disc = "Ảnh chỉ minh họa. Giấy phép: xem mô tả video.";
  if (textWidth(line, 48, 400) > w - 80) errors.push(err("E_OUTRO_LONG", "sources", `dòng nguồn rộng ${Math.round(textWidth(line, 48, 400))} px, quá ${w - 80} px; dùng tên ngắn`));
  const p = panel(x, y, w, h, { alpha: SCRIM_STRONG, r: [4, 16, 16, 4] });
  const parts = [p.svg, rectSvg(x, y, 10, h, COLOR.accent), text(x + 60, y + 72, 48, 800, COLOR.accent, "OPENREUP · BẢN TIN CHÍNH TRỊ", { tracking: 0.04 }), text(x + 60, y + 190, 96, 800, COLOR.white, "Hết bản tin"), rectSvg(x + 60, y + 226, 160, 8, COLOR.accent), text(x + 60, y + 308, 48, 400, COLOR.white, line), text(x + 60, y + 378, 48, 400, COLOR.muted, disc)];
  const boxes = [p.box];
  if (credit) { const l = combinedLine(credit); parts.push(l.svg); boxes.push(...l.boxes); errors.push(...l.errors); }
  return { svg: wrap(parts.flat(), "dim"), seconds: SECONDS.outro, boxes, errors };
}

// ───────────────────────── lớp phủ chung (script_to_video) ─────────────────────────

/** Chú thích góc trên-trái: một dòng cỡ 48/700 vàng, rộng tối đa 1180 px; không cắt "…" (quá dài → E_CAPTION_LONG). */
function captionChip(captionText, dy = 0) {
  const s = String(captionText).trim(), tw = textWidth(s, 48, 700), w = 28 + tw + 28, y = MARGIN_Y + dy, errors = [];
  if (w > 1180) errors.push(err("E_CAPTION_LONG", "caption", `chú thích rộng ${Math.round(w)} px, quá 1180 px; rút gọn`));
  const p = panel(MARGIN_X, y, w, 74, { r: [16, 16, 16, 16] });
  return { svg: [p.svg, text(MARGIN_X + 28, mid(y, 74, 48), 48, 700, COLOR.accent, s)], boxes: [p.box], errors };
}

/** Dòng credit + nhãn (không có giờ cập nhật): một dòng ở y 952; quá dài thì hai dòng (đỉnh 882), không giảm cỡ. */
function creditLine({ creditText, label }) {
  const errors = [], cw = textWidth(creditText, 48, 400), pw = label ? textWidth(label, 48, 800) + 40 : 0, maxW = W - 2 * MARGIN_X, x = MARGIN_X;
  const pill = (px, py) => (label ? [rectSvg(px, py, pw, 48, COLOR.accent, 24), text(px + pw / 2, mid(py, 48, 48), 48, 800, COLOR.onAccent, label, { anchor: "middle" })] : []);
  const one = label ? 18 + cw + 16 + pw + 8 : 18 + cw + 18; // không nhãn: chỉ dòng ghi công
  if (one <= maxW) {
    const y = 952, p = panel(x, y, one, 64);
    return { svg: [p.svg, text(x + 18, mid(y, 64, 48), 48, 400, COLOR.white, creditText), ...pill(x + 18 + cw + 16, y + 8)], boxes: [p.box], errors, lift: 0 };
  }
  if (18 + cw + 18 > maxW) errors.push(err("E_CREDIT_LONG", "credit", `credit "${creditText}" rộng ${Math.round(18 + cw + 18)} px, quá ${maxW} px kể cả khi xuống 2 dòng; rút gọn`));
  const y = 882, w = Math.max(18 + cw + 18, 18 + pw + 18), p = panel(x, y, w, 134);
  return { svg: [p.svg, text(x + 18, mid(y, 67, 48), 48, 400, COLOR.white, creditText), ...pill(x + 18, y + 67 + 9)], boxes: [p.box], errors, lift: 70 };
}

/**
 * Lớp phủ cho cảnh dựng từ kịch bản: chú thích (tuỳ chọn) + phụ đề (tuỳ chọn) + dòng credit/nhãn.
 * `label` rỗng/null = không gắn nhãn loại tư liệu (chỉ còn dòng ghi công). `inset` = cảnh bản đồ: credit/nhãn đã nướng trong PNG nên chỉ còn phụ đề (lift −156) và chú thích dời xuống dưới thanh trên.
 */
export function genericLayer({ subtitle: sub, creditText, label, caption, inset }) {
  const parts = [], boxes = [], errors = [];
  let lift = 0;
  if (!inset) { const c = creditLine({ creditText, label }); parts.push(c.svg); boxes.push(...c.boxes); errors.push(...c.errors); lift = c.lift; } else lift = -156;
  if (caption) { const c = captionChip(caption, inset ? MAP_INSET.top : 0); parts.push(c.svg); boxes.push(...c.boxes); errors.push(...c.errors); }
  if (sub) { const s = subtitle(sub, lift, { strong: true }); parts.push(s.svg); boxes.push(...s.boxes); errors.push(...s.errors); }
  return result(parts, boxes, errors);
}

/** Thẻ chữ giữa khung nền tối (cảnh `card` của kịch bản): tiêu đề ≤ 3 dòng 72 px, phụ đề tuỳ chọn. */
export function textCardLayer({ title, subtitle: sub }) {
  const errors = [], boxes = [], size = 72, lines = wrapLines(String(title ?? ""), size, 800, 1500);
  if (!String(title ?? "").trim()) errors.push(err("E_FIELD", "title", "thiếu title: không được rỗng"));
  if (lines.lines.length > 3 || lines.overflow) errors.push(err("E_TITLE_LONG", "title", `tiêu đề không vừa 3 dòng ở ${size} px; rút gọn`));
  const lh = 84, top = H / 2 - ((lines.lines.length - 1) * lh) / 2;
  const parts = lines.lines.map((l, i) => text(W / 2, top + i * lh + size * 0.357, size, 800, COLOR.white, l, { anchor: "middle" }));
  if (sub) { const s = subtitle(sub, 0); parts.push(s.svg); boxes.push(...s.boxes); errors.push(...s.errors); }
  return { svg: wrap(parts.flat(), "dim"), boxes, clearRatio: 0, errors, warnings: [] };
}
