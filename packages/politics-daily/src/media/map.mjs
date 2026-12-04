/**
 * D4: bản đồ minh họa tự vẽ (SVG → PNG 1920×1080) từ dữ liệu Natural Earth 1:50m (config/geo/ne50m-countries.json).
 * Lõi media: không import adapter/, script/, news/ (xem test "ranh giới import").
 *
 * Quy ước:
 *  - Không vẽ mũi tên/đường bay/tiền tuyến. Chỉ có chấm địa điểm, nước được tô sáng và tuyến nét đứt nối các điểm (nhãn "lộ trình").
 *  - Phần tử của `map_suggestions` không có trong bảng địa danh (config/geo/places.json) hoặc nhắc "mũi tên" không được đoán: ghi vào `unresolved`.
 *  - Giấy phép: Natural Earth là public domain (Boss chốt 03/12) → credit "Natural Earth (public domain)", không nhãn MẪU; giữ dòng "BẢN ĐỒ MINH HỌA".
 *  - Không có hình ảnh dòng chữ biên tập (`note` của brief) trên hình: đó là ghi chú cho người làm, không phải chữ cho người xem.
 */
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { MAP_SAFE } from "./cards.mjs";
import { textWidth as measure } from "./text-metrics.mjs";
import { loadRenderConfig } from "../config.mjs";

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const GEO_FILE = path.join(HERE, "../../config/geo/ne50m-countries.json");
export const PLACES_FILE = path.join(HERE, "../../config/geo/places.json");

export const MAP_STYLE = Object.freeze({
  width: 1920, height: 1080,
  bg: "#0b1424", sea: "#0e1a2e", land: "#22314a", border: "#3b4d6b", highlight: "#8a5a2b", highlightBorder: "#e0a458",
  point: "#ffd166", route: "#ff8a5c", text: "#ffffff", halo: "#0b1424",
  titleSize: 56, labelSize: 40, countrySize: 34, creditSize: 32,
  topBar: 140, creditBox: { y: 1008, h: 72 }, // bản đồ chỉ nằm giữa hai thanh: y 140 → 1008 (cao 868)
  context: { fill: "#2f4466", border: "#5b79a8" },
  tints: [{ fill: "#8a5a2b", border: "#e0a458" }, { fill: "#2b6b6e", border: "#5ec8c2" }],
  ring: "#ff8a5c",
  /** Vùng an toàn của điểm/nhãn (toạ độ ảnh 1080): dưới chip/thẻ nguồn của lớp phủ (đáy ~230), trên phụ đề (y 880). */
  safe: MAP_SAFE,
});
export const TITLE_MAX_CHARS = 56, TITLE_GAP = 64;

export const CREDIT_TEXT = "Nền: Natural Earth (public domain) · Vị trí minh họa";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/** Chuẩn hóa để so khớp: NFC, giữ dấu (tránh "ba lần"→Ba Lan, "bị"→Bỉ), chỉ hạ chữ thường. Tên Latin gốc (Kyiv) vốn không có dấu. */
const norm = (s) => String(s).normalize("NFC").toLowerCase();
/** Mục mô tả hướng/chuyển động: không vẽ được bằng chấm và tuyến, ghi unresolved. */
const DIRECTION_RE = /mũi[\s-]?tên|(?<!hệ thống\s)\barrows?\b(?![\s-]*\d)|hướng (tấn|tiến) ?công|đợt (tập kích|tấn công)|đường bay|tiền tuyến|front ?line|(uav|tên lửa|drone|missile|máy bay)[^→]*→/iu;
/** Tiền tố đứng trước địa danh, bỏ đi khi xét ("gần Kursk" → "Kursk"). */
const PLACE_PREFIX_RE = /^(hướng(?!\s+(dẫn|đạo|nghiệp)(?![\p{L}\p{N}]))|gần|phía|thị trấn|làng|về)\s+/iu;
const stripPrefix = (part) => { let t = part.trim(), dir = false; for (let m; (m = PLACE_PREFIX_RE.exec(t));) { dir ||= /^hướng/iu.test(m[0]); t = t.slice(m[0].length); } return { text: t, dir }; };
/** Mục có chữ cho thấy đây là lộ trình/chuyến đi thật (không phải hướng tiến công/đợt tập kích). */
const ROUTE_WORD_RE = /lộ trình|chuyến thăm|hành trình|tuyến (đường|hành|bay thăm)|chuyến đi/iu;
const MAP_LABEL = "BẢN ĐỒ MINH HỌA"; // dòng cố định trên mọi bản đồ (Natural Earth là public domain nên không còn nhãn MẪU)
const PART_SPLIT = /[,;→–]|\s+và\s+/u;
const r1 = (n) => Math.round(n * 10) / 10;

export async function loadGeo(file = GEO_FILE) { return JSON.parse(await readFile(file, "utf8")); }

/**
 * Nạp Natural Earth 1:10m góc nhìn Việt Nam (ne_10m_admin_0_countries_vnm, GeoJSON) về cùng dạng với `loadGeo()`.
 * Đường dẫn lấy từ config (`geoVnmDir`), không viết cứng. Đối chiếu sha256 của GeoJSON với SHA256SUMS.txt trong thư mục: lệch → lỗi `E_GEO_SHA`.
 * @returns {Promise<{source: string, license_status: string, sha256: string, features: {iso: string, name: string, polygons: number[][][][]}[]}>}
 */
export async function loadGeoVnm(dir) {
  if (!dir) throw Object.assign(new Error("Chưa cấu hình geoVnmDir (thư mục ne_10m_admin_0_countries_vnm)"), { code: "E_GEO_PATH" });
  const name = "ne_10m_admin_0_countries_vnm.geojson";
  const must = async (file, enc) => {
    try { return await readFile(path.join(dir, file), enc); }
    catch (e) { throw Object.assign(new Error(`geoVnmDir "${dir}": không đọc được ${file} (${e.code ?? e.message})`), { code: "E_GEO_PATH" }); }
  };
  const raw = await must(name);
  const sha256 = createHash("sha256").update(raw).digest("hex");
  const sums = await must("SHA256SUMS.txt", "utf8");
  // dòng "sha  tên" hoặc "sha *tên" (chế độ nhị phân của sha256sum)
  const expected = sums.split("\n").map((l) => l.trim().split(/\s+/)).find((p) => p[1]?.replace(/^\*/, "") === name)?.[0];
  if (expected !== sha256) throw Object.assign(new Error(`sha256 ${name} lệch SHA256SUMS.txt (đọc ${sha256}, ghi ${expected ?? "không có"})`), { code: "E_GEO_SHA" });
  const gj = JSON.parse(raw.toString("utf8"));
  const features = gj.features.map((f) => ({
    iso: f.properties.ADM0_A3, name: f.properties.NAME,
    polygons: f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates,
  }));
  return { source: "Natural Earth 1:10m admin_0_countries_vnm v5.1.2", license_status: "public domain", sha256, features };
}
export async function loadPlaces(file = PLACES_FILE) { return JSON.parse(await readFile(file, "utf8")); }

const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (Math.max(-80, Math.min(80, lat)) * Math.PI) / 360));

/** Khung nhìn: bbox [W,S,E,N] mở rộng cho đúng tỷ lệ width:height, tính theo Mercator. */
export function makeView(bbox, { width, height, insetTop = 0, insetBottom = 0 } = MAP_STYLE) {
  const [w, s, e, n] = bbox, fullH = height;
  height = fullH - insetTop - insetBottom; // bbox được ép vào vùng [insetTop, fullH - insetBottom]; phần đất còn lại vẫn vẽ tới mép
  const x0 = (w * Math.PI) / 180, x1 = (e * Math.PI) / 180, y0 = mercY(s), y1 = mercY(n);
  let sx = x1 - x0, sy = y1 - y0;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, ratio = width / height;
  if (sx / sy < ratio) sx = sy * ratio; else sy = sx / ratio;
  const scale = width / sx;
  const project = (lon, lat) => [(((lon * Math.PI) / 180 - (cx - sx / 2)) * scale), ((cy + sy / 2 - mercY(lat)) * scale) + insetTop];
  const inv = (px, py) => [(((px / scale) + cx - sx / 2) * 180) / Math.PI, (2 * Math.atan(Math.exp(cy + sy / 2 - (py - insetTop) / scale)) - Math.PI / 2) * 180 / Math.PI];
  const [lonW, latN] = inv(0, 0), [lonE, latS] = inv(width, fullH);
  return { project, bbox: [lonW, latS, lonE, latN], scale };
}

/** bbox ôm các điểm, đệm 35% mỗi chiều (tối thiểu 4° mỗi chiều để chấm không dính nhau khi zoom quá sâu). */
export function fitBBox(points, { pad = 0.35, minSpan = 4 } = {}) {
  const lons = points.map((p) => p.lon), lats = points.map((p) => p.lat);
  let [w, e, s, n] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
  const dx = Math.max(e - w, minSpan), dy = Math.max(n - s, minSpan);
  const cx = (w + e) / 2, cy = (s + n) / 2;
  return [cx - (dx * (1 + pad * 2)) / 2, Math.max(-80, cy - (dy * (1 + pad * 2)) / 2), cx + (dx * (1 + pad * 2)) / 2, Math.min(80, cy + (dy * (1 + pad * 2)) / 2)];
}

export function specFromSuggestion(sug, gaz) {
  const unresolved = [], points = new Map(), routes = [], highlight = new Set(), context = new Set();
  const finders = [...gaz.places.map((p) => ({ kind: "place", item: p })), ...gaz.countries.map((c) => ({ kind: "country", item: c }))]
    .flatMap((f) => f.item.names.map((name) => ({ ...f, name: norm(name), re: new RegExp(`(^|[^\\p{L}\\p{N}])${norm(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u"), at: name })));
  const find = (text) => {
    const t = norm(text), found = [];
    for (const f of finders) { const m = f.re.exec(t); if (m) found.push({ ...f, index: m.index + m[1].length }); }
    // một mục địa danh thắng tên nước trùng vị trí (vd. "Phía Nga" so với "Nga")
    const keep = found.filter((a) => !found.some((b) => b !== a && b.index <= a.index && b.index + b.name.length >= a.index + a.name.length && b.name.length > a.name.length));
    return [...new Map(keep.map((f) => [`${f.kind}:${f.item.iso ?? f.item.id}`, f])).values()].sort((a, b) => a.index - b.index);
  };
  const pt = (h) => ({ id: h.item.id, label: h.item.label, lon: h.item.lon, lat: h.item.lat, ...(h.item.labelDir ? { labelDir: h.item.labelDir } : {}), ...(h.item.leader ? { leader: true } : {}), ...(h.item.labelSize ? { labelSize: h.item.labelSize } : {}) });
  const isCandidate = (part) => {
    const t = stripPrefix(part.trim().replace(/^(và|and)\s+/i, "")).text; if (t.split(/\s+/).length > 3) return false; // cụm mô tả dài ("Ba cửa khẩu chính") không phải địa danh
  return /^(\p{Lu}|vùng |khu vực |tỉnh |thành phố )/u.test(t) || /^[a-z][a-z'’-]{2,}(\s+[a-z'’-]+)?$/i.test(t); };
  for (const raw of sug.elements ?? []) {
    const el0 = raw.normalize("NFC");
    if (DIRECTION_RE.test(el0)) { unresolved.push({ element: raw, reason: "direction-not-drawn" }); continue; }
    // phần "hướng X": chỉ là hướng, không phải vị trí → không vẽ chấm, ghi lại
    const dirParts = el0.split(/[,;:→–]|\s+và\s+/u).map((x) => x.trim()).filter((x) => /^hướng\s+(?!(dẫn|đạo|nghiệp)(?![\p{L}\p{N}]))\S/iu.test(x));
    let el = el0;
    for (const dp of dirParts) { el = el.replace(dp, " "); unresolved.push({ element: raw, reason: "direction-not-drawn", part: dp }); }
    const hits = find(el);
    const places = hits.filter((h) => h.kind === "place"), countries = hits.filter((h) => h.kind === "country");
    const colon = el.indexOf(":");
    const head = colon >= 0 ? el.slice(0, colon) : el, tail = colon >= 0 ? el.slice(colon + 1) : "";
    const headNorm = norm(head);
    const local = new Map(), missing = [];
    // địa danh đứng ở phần tiêu đề của mục ("Kyiv: …"); không có dấu hai chấm thì cả mục
    const headPlaces = places.filter((h) => headNorm.includes(h.name));
    for (const h of colon >= 0 ? headPlaces : places) local.set(h.item.id, pt(h));
    // các phần đầu mục không tra được (vd. "Donbas: …") ghi lại
    for (const part of head.split(PART_SPLIT)) if (isCandidate(part) && !find(part).length) missing.push(stripPrefix(part).text);
    // liệt kê địa danh sau dấu hai chấm, phân cách , hoặc ;
    if (colon >= 0) for (const part of tail.split(/[,;–]/u)) {
      const lead = stripPrefix(part).text;
      const m = find(lead).filter((h) => h.kind === "place" && norm(lead).startsWith(h.name));
      for (const h of m) local.set(h.item.id, pt(h));
      if (!m.length && isCandidate(part)) missing.push(lead.replace(/\s*\(.*$/u, "").trim());
    }
    // tuyến: mọi chặng nối bằng → đều phải tra được, nếu không thì không vẽ tuyến
    // chỉ vẽ tuyến khi phần trước mũi tên đầu tiên chỉ có địa danh hoặc có từ lộ trình/chuyến thăm; còn lại (hướng tiến công, đợt tập kích…) là hướng, không vẽ
    const pre = el.split("→")[0], preNorm = norm(pre);
    const bare = find(pre).reduce((t, h) => t.split(h.name).join(" "), preNorm).replace(/\([^)]*\)/gu, " ");
    const isRoute = /→/.test(el) && (ROUTE_WORD_RE.test(pre) || !/\p{L}/u.test(bare));
    if (/→/.test(el) && !isRoute) unresolved.push({ element: raw, reason: "direction-not-drawn" });
    if (isRoute) {
      const text = colon >= 0 && !headPlaces.length ? tail : el;
      const legs = text.split("→").map((leg) => find(leg).filter((h) => h.kind === "place")[0]);
      if (legs.length >= 2 && legs.every(Boolean)) { routes.push({ points: legs.map((h) => ({ lon: h.item.lon, lat: h.item.lat })) }); for (const h of legs) local.set(h.item.id, pt(h)); }
      else { unresolved.push({ element: raw, reason: "route-incomplete", missing: text.split("→").filter((_, i) => !legs[i]).map((x) => x.trim()) }); }
    }
    for (const [id, p] of local) points.set(id, p);
    for (const h of countries) (h.item.context ? context : highlight).add(h.item.iso);
    const drawsCountry = countries.some((h) => !h.item.context);
    if (!local.size && !drawsCountry) { if (!unresolved.some((u) => u.element === raw && !u.part)) unresolved.push({ element: raw, reason: !places.length && !countries.length ? "no-known-place" : "no-point", ...(missing.length ? { missing } : {}) }); }
    else if (missing.length && !unresolved.some((u) => u.element === raw && !u.part)) unresolved.push({ element: raw, reason: "partial", missing });
  }
  // nước nêu trong tiêu đề bản đồ cũng được tô (vd. "Biên giới Estonia–Nga" → Estonia)
  const titleIso = new Set();
  for (const h of find(sug.title_vi ?? "")) if (h.kind === "country" && !h.item.context) { highlight.add(h.item.iso); titleIso.add(h.item.iso); }
  // nước nêu trong tiêu đề: tông 0; nước chỉ có ở các mục: tông 1 (khi tiêu đề có nước được tô) để hai nhóm không cùng màu
  const tints = Object.fromEntries([...highlight].map((iso) => [iso, titleIso.size && !titleIso.has(iso) ? 1 : 0]));
  return { spec: { title: sug.title_vi, points: [...points.values()], routes, highlight: [...highlight], context: [...context], tints }, unresolved };
}

/** Bề rộng chữ (px) đo theo bảng số đo Noto Sans của lõi media. */
const textWidth = (s, size, weight = 700) => measure(String(s), size, weight);

const DIRS = { e: [1, 0], w: [-1, 0], n: [0, -1], s: [0, 1] };
const LABEL_PAD = 5;
/** Mép phải tối đa của nhãn, chú giải và huy hiệu: x ≤ 1824 (Designer), chừa lề an toàn phải 96 px. */
const RIGHT_PAD = 96;

/**
 * Đặt nhãn địa điểm trong khung bản đồ (tọa độ cục bộ 0..width × 0..height). Nhãn không được chạm nhãn khác (đệm 10 px), chấm khác hay tuyến nét đứt.
 * Điểm có `labelDir` (n/s/e/w) thử hướng đó trước; điểm có `leader` hoặc nằm cách điểm khác < 64 px luôn đặt xa chấm kèm đường dẫn,
 * và cụm điểm sát nhau thử hướng ra xa điểm kia trước để các nhãn tách ra hai phía.
 */
function placeLabels(points, project, { width, y0 = 12, y1, height, labelSize, routes = [], extraBoxes = [] }) {
  y1 ??= height - 12;
  const boxes = [...extraBoxes], warnings = [];
  const margin = 12, r = 11;
  const inFrame = (b) => b.x >= 24 && b.y >= y0 && b.x + b.w <= width - RIGHT_PAD && b.y + b.h <= y1;
  const hit = (a, b, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
  const proj = points.map((p) => ({ p, xy: project(p.lon, p.lat) }));
  const dots = proj.map(({ xy: [x, y] }) => ({ x: x - r - 2, y: y - r - 2, w: 2 * r + 4, h: 2 * r + 4 }));
  const segs = routes.flatMap((rt) => rt.points.slice(1).map((q, i) => [project(rt.points[i].lon, rt.points[i].lat), project(q.lon, q.lat)]));
  const crossesRoute = (b) => segs.some(([a, c]) => { const n = Math.max(2, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 6)); for (let i = 0; i <= n; i++) { const x = a[0] + ((c[0] - a[0]) * i) / n, y = a[1] + ((c[1] - a[1]) * i) / n; if (x > b.x - 6 && x < b.x + b.w + 6 && y > b.y - 6 && y < b.y + b.h + 6) return true; } return false; });
  const segX = (a, b, c, d) => { const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0; };
  /** Đường dẫn từ chấm tới nhãn không được cắt nhãn đã đặt, đường dẫn khác hay chấm của điểm khác. */
  const leaderCrosses = (a, c, others, idx) => {
    const n = Math.max(2, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 6));
    const throughBox = (b) => { for (let i = 1; i < n; i++) { const x = a[0] + ((c[0] - a[0]) * i) / n, y = a[1] + ((c[1] - a[1]) * i) / n; if (x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h) return true; } return false; };
    return others.some(throughBox) || dots.some((d, j) => j !== idx && throughBox(d)) || leadersPlaced.some(([p, q]) => segX(a, c, p, q));
  };
  const leadersPlaced = [];
  const base = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]];
  // điểm có hướng nhãn/đường dẫn chỉ định đặt trước để không bị nhãn khác chiếm chỗ
  const order = proj.map((_, i) => i).sort((i, j) => (proj[j].p.labelDir || proj[j].p.leader ? 1 : 0) - (proj[i].p.labelDir || proj[i].p.leader ? 1 : 0));
  const slot = new Array(proj.length);
  order.forEach((idx) => {
    const { p, xy: [px, py] } = proj[idx];
    const ls = p.labelSize ?? labelSize, w = textWidth(p.label, ls, 700), h = ls * 1.2;
    const near = proj.filter((o, j) => j !== idx).map((o) => ({ dx: px - o.xy[0], dy: py - o.xy[1] })).filter((v) => Math.hypot(v.dx, v.dy) < 64).sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy))[0];
    let dirs = base;
    if (near) { const n = Math.hypot(near.dx, near.dy) || 1; dirs = [...base].sort((a, b) => (b[0] * near.dx + b[1] * near.dy) / (n * Math.hypot(...b)) - (a[0] * near.dx + a[1] * near.dy) / (n * Math.hypot(...a))); }
    if (p.labelDir && DIRS[p.labelDir]) dirs = [DIRS[p.labelDir], ...dirs.filter((d) => d !== DIRS[p.labelDir] && !(d[0] === DIRS[p.labelDir][0] && d[1] === DIRS[p.labelDir][1]))];
    const ks = p.leader || near ? [2.2, 3.4, 4.6, 6, 7.5, 9, 11] : [1, 2.2, 3.4, 4.6, 6, 7.5, 9, 11];
    let chosen = null;
    outer: for (const strict of [true, false]) for (const k of ks) for (const [dx, dy] of dirs) {
      const d = (r + margin) * k;
      const cx = px + dx * d, cy = py + dy * d;
      const anchor = dx > 0 ? "start" : dx < 0 ? "end" : "middle";
      const box = { x: anchor === "start" ? cx : anchor === "end" ? cx - w : cx - w / 2, y: dy < 0 ? cy - h : dy > 0 ? cy : cy - h / 2, w, h };
      if (inFrame(box) && !boxes.some((o) => hit(o, box, LABEL_PAD)) && !dots.some((o, j) => j !== idx && hit(o, box, 0)) && !crossesRoute(box) && !(strict && k > 1 && leaderCrosses([px, py], [cx, cy], boxes, idx))) { chosen = { box, anchor, cx, cy, dx, dy, k }; if (!strict) warnings.push({ code: "leader_cross", at: p.id, message: `đường dẫn nhãn "${p.label}" cắt nhãn khác; kiểm bằng mắt hoặc bớt điểm` }); break outer; }
    }
    if (!chosen) {
      warnings.push({ code: "label_overlap", at: p.id, message: `nhãn "${p.label}" không tìm được chỗ trống; chia bản đồ thành hai hoặc bớt điểm` });
      chosen = { box: { x: px + r + margin, y: py - h / 2, w, h }, anchor: "start", cx: px + r + margin, cy: py, dx: 1, dy: 0, k: 1 };
    }
    boxes.push(chosen.box);
    if (chosen.k > 1) leadersPlaced.push([[px, py], [chosen.cx, chosen.dy < 0 ? chosen.cy - h / 2 : chosen.dy > 0 ? chosen.cy + h / 2 : chosen.cy]]);
    slot[idx] = { ...p, px, py, tx: chosen.cx, ty: chosen.dy < 0 ? chosen.cy - h / 2 : chosen.dy > 0 ? chosen.cy + h / 2 : chosen.cy, anchor: chosen.anchor, leader: chosen.k > 1 };
  });
  const placed = slot;
  return { placed, warnings, boxes: [...boxes, ...dots] };
}

const hitBox = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const ringPath = (ring, project) => `M${ring.map(([lon, lat]) => project(lon, lat).map(r1).join(" ")).join("L")}Z`;

/** Tâm xấp xỉ của nước trong khung nhìn (kẹp đỉnh vào bbox rồi lấy tâm diện tích vòng ngoài lớn nhất). */
function labelAnchor(feature, bbox) {
  const [w, s, e, n] = bbox;
  let best = null;
  for (const poly of feature.polygons) {
    const ring = poly[0].map(([x, y]) => [Math.min(e, Math.max(w, x)), Math.min(n, Math.max(s, y))]);
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < ring.length - 1; i++) { const f = ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]; a += f; cx += (ring[i][0] + ring[i + 1][0]) * f; cy += (ring[i][1] + ring[i + 1][1]) * f; }
    if (Math.abs(a) < 1e-9) continue;
    if (!best || Math.abs(a) > best.area) best = { area: Math.abs(a), lon: cx / (3 * a), lat: cy / (3 * a) };
  }
  return best;
}

/** Hai quần đảo ở Biển Đông (khung kinh-vĩ độ chứa các phần của VNM trong bộ Natural Earth góc nhìn Việt Nam). */
export const SCS_GROUPS = Object.freeze([
  { id: "hoang-sa", label: "Hoàng Sa (Việt Nam)", box: [110.5, 15.5, 113.5, 17.5] },
  { id: "truong-sa", label: "Trường Sa (Việt Nam)", box: [109.5, 6, 118, 12] },
]);

/** Tìm các phần của VNM nằm trong khung từng quần đảo. Trả [] cho nhóm không có dữ liệu. */
function islandBoxes(geo) {
  const vnm = geo.features.filter((f) => f.iso === "VNM");
  return SCS_GROUPS.map((g) => {
    const [w, s, e, n] = g.box;
    const pts = vnm.flatMap((f) => f.polygons).filter((poly) => poly[0].every(([x, y]) => x >= w && x <= e && y >= s && y <= n)).flatMap((poly) => poly[0]);
    if (!pts.length) return { ...g, bbox: null };
    const xs = pts.map((c) => c[0]), ys = pts.map((c) => c[1]);
    return { ...g, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
}

const isLon = (v) => typeof v === "number" && Number.isFinite(v) && v >= -180 && v <= 180;
const isLat = (v) => typeof v === "number" && Number.isFinite(v) && v >= -90 && v <= 90;

/**
 * Kiểm toạ độ trong map.spec trước khi vẽ: điểm/tuyến phải có lon ∈ [-180,180], lat ∈ [-90,90] là số hữu hạn; bbox [W,S,E,N] đủ 4 số, W<E và S<N
 * (bbox vắt qua kinh tuyến 180° chưa hỗ trợ). Không kiểm tiêu đề (renderMapSvg lo).
 * @returns {{ code: "E_MAP", at: string, message: string }[]}
 */
export function validateMapSpec(spec) {
  const errors = [], bad = (at, message) => errors.push({ code: "E_MAP", at, message });
  const checkPoint = (p, at) => {
    if (!p || typeof p !== "object") return bad(at, `${at}: cần {lon, lat}`);
    if (!isLon(p.lon)) bad(`${at}.lon`, `${at}.lon = ${JSON.stringify(p.lon)}: cần số trong [-180, 180]`);
    if (!isLat(p.lat)) bad(`${at}.lat`, `${at}.lat = ${JSON.stringify(p.lat)}: cần số trong [-90, 90]`);
  };
  if (spec?.points != null) { if (Array.isArray(spec.points)) spec.points.forEach((p, i) => checkPoint(p, `points[${i}]`)); else bad("points", "points phải là mảng"); }
  if (spec?.routes != null) {
    if (!Array.isArray(spec.routes)) bad("routes", "routes phải là mảng");
    else spec.routes.forEach((r, i) => { if (Array.isArray(r?.points)) r.points.forEach((p, j) => checkPoint(p, `routes[${i}].points[${j}]`)); else bad(`routes[${i}]`, `routes[${i}].points phải là mảng`); });
  }
  if (spec?.bbox != null) {
    const b = spec.bbox;
    if (!Array.isArray(b) || b.length !== 4) bad("bbox", "bbox phải là [W, S, E, N] (4 số)");
    else if (!isLon(b[0]) || !isLat(b[1]) || !isLon(b[2]) || !isLat(b[3])) bad("bbox", `bbox ${JSON.stringify(b)}: cần [W, S, E, N] là số, kinh độ ∈ [-180, 180], vĩ độ ∈ [-90, 90]`);
    else if (!(b[0] < b[2]) || !(b[1] < b[3])) bad("bbox", `bbox ${JSON.stringify(b)} đảo ngược hoặc rỗng: cần W < E và S < N`);
  }
  return errors;
}

/**
 * Vẽ SVG bản đồ. Bản đồ chỉ nằm giữa thanh tiêu đề (y 0–140) và thanh credit (y 1008–1080); điểm, nhãn và khung nhìn đều tính trong vùng 1920×868 đó.
 * Tiêu đề ≤ 56 ký tự và cách nhãn "BẢN ĐỒ MINH HỌA" ≥ 64 px, nếu không ném lỗi (không cắt chữ).
 * Bản đồ có Biển Đông (khung nhìn chứa quần đảo): nếu `geo` có phần VNM của quần đảo thì vẽ vòng cam và nhãn "Hoàng Sa (Việt Nam)", "Trường Sa (Việt Nam)";
 * không có dữ liệu (`geoVnm`, từ `loadGeoVnm`) thì ném lỗi `E_GEO_VNM` (hoặc mã lỗi nạp bộ dữ liệu), không vẽ bản đồ thiếu chủ quyền.
 * @param {{title: string, points: {id,label,lon,lat,labelDir?,leader?}[], routes?: {points: {lon,lat}[]}[], highlight?: string[], tints?: Record<string,number>, context?: string[], bbox?: number[]}} spec
 * @param {{geo: {features: any[]}, countryLabels?: Record<string,string>, countryShift?: Record<string,[number,number]> (dịch tâm nhãn nước theo độ [kinh, vĩ]), style?: typeof MAP_STYLE}} opts
 * @returns {{ svg: string, bbox: number[], warnings: {code: string, at: string, message: string}[] }}
 */
export function renderMapSvg(spec, { geo, geoVnm, vnmError, countryLabels = {}, countryShift = {}, style = MAP_STYLE } = {}) {
  if (!spec?.title) throw new Error("map: thiếu title");
  const geoErrors = validateMapSpec(spec);
  if (geoErrors.length) throw Object.assign(new Error(`map: toạ độ không hợp lệ: ${geoErrors.slice(0, 3).map((e) => e.message).join("; ")}`), { code: "E_MAP", details: geoErrors });
  const { width, height } = style, top = style.topBar, mapH = style.creditBox.y - top;
  const nChars = [...spec.title].length;
  if (nChars > TITLE_MAX_CHARS) throw Object.assign(new Error(`map: tiêu đề ${nChars} ký tự, quá ${TITLE_MAX_CHARS}; rút gọn title_vi`), { code: "E_MAP_TITLE_LONG" });
  const titleW = textWidth(spec.title, style.titleSize, 800), labelW = textWidth(MAP_LABEL, 32, 800), gap = width - RIGHT_PAD - labelW - (48 + titleW);
  if (gap < TITLE_GAP) throw Object.assign(new Error(`map: tiêu đề cách nhãn "${MAP_LABEL}" ${Math.round(gap)} px, cần ≥ ${TITLE_GAP}; rút gọn title_vi`), { code: "E_MAP_TITLE_GAP" });
  const pts = spec.points ?? [], hl = new Set(spec.highlight ?? []), ctx = new Set(spec.context ?? []);
  const anchorPts = [...pts, ...(spec.routes ?? []).flatMap((r) => r.points)];
  if (!anchorPts.length && !spec.bbox && !hl.size) throw new Error("map: không có điểm nào để vẽ");
  const bbox = spec.bbox ?? (anchorPts.length ? fitBBox(anchorPts, { pad: 0.12, minSpan: 2.5 }) : [-10, 30, 60, 65]);
  const sy0 = style.safe.y0 - top, sy1 = style.safe.y1 - top; // vùng an toàn trong toạ độ cục bộ
  const { project, bbox: view } = makeView(bbox, { width, height: mapH, insetTop: sy0, insetBottom: mapH - sy1 });
  const [vw, vs, ve, vn] = view;
  const warnings = [];

  const land = [];
  for (const f of geo.features) {
    const isHl = hl.has(f.iso), isCtx = !isHl && ctx.has(f.iso), tint = style.tints[Math.min(spec.tints?.[f.iso] ?? 0, style.tints.length - 1)];
    const parts = [];
    for (const poly of f.polygons) {
      const xs = poly[0].map((c) => c[0]), ys = poly[0].map((c) => c[1]);
      if (Math.max(...xs) < vw || Math.min(...xs) > ve || Math.max(...ys) < vs || Math.min(...ys) > vn) continue;
      parts.push(poly.map((ring) => ringPath(ring, project)).join(""));
    }
    const fill = isHl ? tint.fill : isCtx ? style.context.fill : style.land, stroke = isHl ? tint.border : isCtx ? style.context.border : style.border;
    if (parts.length) land.push(`<path d="${parts.join("")}" fill="${fill}" stroke="${stroke}" stroke-width="${isHl ? 2.5 : 1.5}" fill-rule="evenodd" stroke-linejoin="round"/>`);
  }

  // Biển Đông: vòng cam quanh Hoàng Sa/Trường Sa khi khung nhìn chứa chúng
  const ringTexts = [], ringBoxes = [];
  const inView = ([w, s, e, n]) => w < ve && e > vw && s < vn && n > vs;
  const groups = SCS_GROUPS.filter((g) => inView(g.box));
  if (groups.length) {
    const found = islandBoxes(geoVnm ?? geo).filter((g) => groups.some((x) => x.id === g.id));
    for (const g of found) {
      if (!g.bbox) throw Object.assign(new Error(`map: bản đồ có Biển Đông nhưng thiếu dữ liệu ${g.label}${vnmError ? ` (${vnmError.message})` : ""}; cần bộ ne_10m_admin_0_countries_vnm qua geoVnmDir`), { code: vnmError?.code ?? "E_GEO_VNM" });
      const [x0, y1] = project(g.bbox[0], g.bbox[1]), [x1, y0] = project(g.bbox[2], g.bbox[3]);
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.max((x1 - x0) / 2 + 22, 30), ry = Math.max((y1 - y0) / 2 + 22, 30);
      land.push(`<ellipse cx="${r1(cx)}" cy="${r1(cy)}" rx="${r1(rx)}" ry="${r1(ry)}" fill="none" stroke="${style.ring}" stroke-width="5" stroke-dasharray="14 8"/>`);
      const w = textWidth(g.label, 36, 700), h = 36 * 1.2, right = cx + rx + 12 + w <= width - RIGHT_PAD;
      const box = { x: right ? cx + rx + 12 : cx - rx - 12 - w, y: cy - h / 2, w, h };
      ringTexts.push(`<text x="${r1(right ? box.x : box.x + w)}" y="${r1(cy + 36 * 0.35)}" text-anchor="${right ? "start" : "end"}" font-size="36" font-weight="700" fill="${style.ring}" stroke="${style.halo}" stroke-width="7" paint-order="stroke" stroke-linejoin="round">${esc(g.label)}</text>`);
      ringBoxes.push(box);
    }
  }

  const { placed, warnings: lw, boxes: labelBoxes } = placeLabels(pts, project, { width, y0: sy0, y1: sy1, height: mapH, labelSize: style.labelSize, routes: spec.routes ?? [], extraBoxes: ringBoxes });
  warnings.push(...lw);
  const labelOf = (iso) => countryLabels[iso];
  const countryTexts = [];
  // nhãn nước tránh nhãn/chấm địa điểm, nhãn quần đảo và chú thích "lộ trình"
  const legend = (spec.routes ?? []).length ? [{ x: width - RIGHT_PAD - 560, y: sy1 - 24 - 40, w: 560, h: 50 }] : [];
  const taken = [...labelBoxes, ...ringBoxes, ...legend];
  // chỉ nhãn nước liên quan (được tô hoặc làm nền ngữ cảnh), nước được tô đặt trước; nhãn cách nhãn/chấm địa điểm ≥ 48 px, thử vài vị trí lệch quanh tâm nước
  const related = geo.features.filter((f) => labelOf(f.iso) && (hl.has(f.iso) || ctx.has(f.iso))).sort((x, y) => (hl.has(y.iso) ? 1 : 0) - (hl.has(x.iso) ? 1 : 0));
  const pointBoxes = labelBoxes.map((b) => ({ x: b.x - 48, y: b.y - 48, w: b.w + 96, h: b.h + 96 }));
  const offsets = [[0, 0], [0, -70], [0, 70], [-110, 0], [110, 0], [-110, -70], [110, -70], [-110, 70], [110, 70], [0, -140], [0, 140], [-220, 0], [220, 0], [-330, 0], [-330, 70], [-220, -70], [-220, 70], [-440, 0], [-440, 70]];
  for (const f of related) {
    const name = labelOf(f.iso), a = labelAnchor(f, view); if (!a) continue;
    const [dLon, dLat] = countryShift[f.iso] ?? [0, 0], [x0, y0] = project(a.lon + dLon, a.lat + dLat);
    const w = textWidth(name.toUpperCase(), style.countrySize, 600) + [...name].length * 2 + 8;
    let done = false;
    for (const [ox, oy] of offsets) {
      const x = x0 + ox, y = y0 + oy, box = { x: x - w / 2, y: y - style.countrySize, w, h: style.countrySize * 1.3 };
      if (box.x < 24 || box.x + box.w > width - RIGHT_PAD || box.y < sy0 || box.y + box.h > sy1) continue;
      if (pointBoxes.some((b) => hitBox(box, b)) || taken.some((b) => hitBox(box, b))) continue;
      taken.push(box);
      countryTexts.push(`<text x="${r1(x)}" y="${r1(y)}" text-anchor="middle" font-size="${style.countrySize}" font-weight="600" fill="#c9d6ea" stroke="${style.halo}" stroke-width="6" paint-order="stroke" stroke-linejoin="round" letter-spacing="2">${esc(name.toUpperCase())}</text>`);
      done = true; break;
    }
    if (!done && hl.has(f.iso)) warnings.push({ code: "country_label_missing", at: f.iso, message: `không có chỗ trống cho nhãn nước "${name}"` });
  }

  const routes = (spec.routes ?? []).map((rt) => `<polyline points="${rt.points.map((p) => project(p.lon, p.lat).map(r1).join(",")).join(" ")}" fill="none" stroke="${style.route}" stroke-width="6" stroke-dasharray="22 14" stroke-linecap="round" stroke-linejoin="round"/>`);
  const leaders = placed.filter((p) => p.leader).map((p) => `<line x1="${r1(p.px)}" y1="${r1(p.py)}" x2="${r1(p.tx)}" y2="${r1(p.ty)}" stroke="${style.point}" stroke-width="3" opacity="0.8"/>`);
  const dots = placed.map((p) => `<circle cx="${r1(p.px)}" cy="${r1(p.py)}" r="11" fill="${style.point}" stroke="${style.halo}" stroke-width="4"/>`);
  const labels = placed.map((p) => `<text x="${r1(p.tx)}" y="${r1(p.ty + (p.labelSize ?? style.labelSize) * 0.35)}" text-anchor="${p.anchor}" font-size="${p.labelSize ?? style.labelSize}" font-weight="700" fill="${style.text}" stroke="${style.halo}" stroke-width="8" paint-order="stroke" stroke-linejoin="round">${esc(p.label)}</text>`);
  if ((spec.routes ?? []).length) labels.push(`<text x="${width - RIGHT_PAD}" y="${sy1 - 24}" text-anchor="end" font-size="34" font-weight="600" fill="${style.route}" stroke="${style.halo}" stroke-width="7" paint-order="stroke">- - -  lộ trình (minh họa)</text>`);

  const sample = `<text x="${width - RIGHT_PAD}" y="96" text-anchor="end" font-size="32" font-weight="800" fill="#ffd166">${MAP_LABEL}</text>`; // nhãn cố định, không tắt/đổi được
  const { y: cy, h: ch } = style.creditBox;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Noto Sans, DejaVu Sans, Liberation Sans, sans-serif">
<defs><clipPath id="mapclip"><rect x="0" y="0" width="${width}" height="${mapH}"/></clipPath></defs>
<rect width="${width}" height="${height}" fill="${style.bg}"/>
<g transform="translate(0 ${top})" clip-path="url(#mapclip)">
<rect width="${width}" height="${mapH}" fill="${style.sea}"/>
${land.join("\n")}
${countryTexts.join("\n")}
${routes.join("\n")}
${ringTexts.join("\n")}
${leaders.join("\n")}
${dots.join("\n")}
${labels.join("\n")}
</g>
<rect x="0" y="0" width="${width}" height="${top}" fill="#090f1c"/>
<text x="48" y="96" font-size="${style.titleSize}" font-weight="800" fill="${style.text}">${esc(spec.title)}</text>
${sample}
<rect x="0" y="${cy}" width="${width}" height="${ch}" fill="#090f1c"/>
<text x="48" y="${cy + ch / 2 + style.creditSize * 0.35}" font-size="${style.creditSize}" fill="#dbe4f3">${esc(CREDIT_TEXT)}</text>
</svg>
`;
  return { svg, bbox: view, warnings };
}

/** SVG → PNG bằng ffmpeg (librsvg). `ffmpeg`: đường dẫn tệp chạy được (mặc định "ffmpeg" trong PATH). */
export async function rasterizeSvg(svgFile, pngFile, { ffmpeg = "ffmpeg" } = {}) {
  await mkdir(path.dirname(pngFile), { recursive: true });
  await run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-i", svgFile, "-frames:v", "1", pngFile]);
  return pngFile;
}

/**
 * Vẽ và ghi bản đồ cho một mục `map_suggestions`: <outDir>/<id>.svg và <outDir>/<id>.png (1920×1080).
 * @returns {{ id: string, svg: string, png: string, points: number, routes: number, unresolved: any[], warnings: any[], credit: {license: string, text: string} }}
 */
export async function renderMap(sug, id, outDir, { geo, gazetteer, ffmpeg, geoVnm, geoVnmDir } = {}) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`map: id không hợp lệ "${id}"`);
  outDir = path.resolve(outDir);
  geo ??= await loadGeo(); gazetteer ??= await loadPlaces();
  const { spec, unresolved } = specFromSuggestion(sug, gazetteer);
  if (!spec.points.length && !spec.routes.length) return { id, svg: null, png: null, points: 0, routes: 0, unresolved, warnings: [{ code: "no_points", at: id, message: "không có địa danh nào khớp bảng địa danh; không vẽ bản đồ" }], credit: null };
  const countryLabels = Object.fromEntries(gazetteer.countries.map((c) => [c.iso, c.label]));
  // bộ Natural Earth góc nhìn Việt Nam luôn được nạp (mặc định từ config.geoVnmDir); lỗi nạp chỉ làm hỏng bản đồ có Biển Đông
  let vnmError = null;
  if (!geoVnm) {
    try { geoVnm = await loadGeoVnm(geoVnmDir ?? (await loadRenderConfig()).geoVnmDir); } catch (e) { vnmError = e; }
  }
  const countryShift = Object.fromEntries(gazetteer.countries.filter((c) => c.labelShift).map((c) => [c.iso, c.labelShift]));
  const { svg, warnings } = renderMapSvg(spec, { geo, geoVnm, vnmError, countryLabels, countryShift });
  await mkdir(outDir, { recursive: true });
  const svgFile = path.join(outDir, `${id}.svg`), pngFile = path.join(outDir, `${id}.png`);
  await writeFile(svgFile, svg);
  await rasterizeSvg(svgFile, pngFile, { ffmpeg });
  return { id, svg: svgFile, png: pngFile, points: spec.points.length, routes: spec.routes.length, unresolved, warnings, credit: { license: "Natural Earth (public domain)", text: CREDIT_TEXT } };
}
