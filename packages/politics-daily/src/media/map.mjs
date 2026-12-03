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

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const GEO_FILE = path.join(HERE, "../../config/geo/ne50m-countries.json");
export const PLACES_FILE = path.join(HERE, "../../config/geo/places.json");

export const MAP_STYLE = Object.freeze({
  width: 1920, height: 1080,
  bg: "#0b1424", sea: "#0e1a2e", land: "#22314a", border: "#3b4d6b", highlight: "#8a5a2b", highlightBorder: "#e0a458",
  point: "#ffd166", route: "#ff8a5c", text: "#ffffff", halo: "#0b1424",
  titleSize: 56, labelSize: 40, countrySize: 34, creditSize: 32,
  creditBox: { y: 952, h: 64 },
});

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
  const raw = await readFile(path.join(dir, name));
  const sha256 = createHash("sha256").update(raw).digest("hex");
  const sums = await readFile(path.join(dir, "SHA256SUMS.txt"), "utf8");
  const expected = sums.split("\n").map((l) => l.trim().split(/\s+/)).find((p) => p[1] === name)?.[0];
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
export function makeView(bbox, { width, height } = MAP_STYLE) {
  const [w, s, e, n] = bbox;
  const x0 = (w * Math.PI) / 180, x1 = (e * Math.PI) / 180, y0 = mercY(s), y1 = mercY(n);
  let sx = x1 - x0, sy = y1 - y0;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, ratio = width / height;
  if (sx / sy < ratio) sx = sy * ratio; else sy = sx / ratio;
  const scale = width / sx;
  const project = (lon, lat) => [(((lon * Math.PI) / 180 - (cx - sx / 2)) * scale), ((cy + sy / 2 - mercY(lat)) * scale)];
  const inv = (px, py) => [(((px / scale) + cx - sx / 2) * 180) / Math.PI, (2 * Math.atan(Math.exp(cy + sy / 2 - py / scale)) - Math.PI / 2) * 180 / Math.PI];
  const [lonW, latN] = inv(0, 0), [lonE, latS] = inv(width, height);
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
  const pt = (h) => ({ id: h.item.id, label: h.item.label, lon: h.item.lon, lat: h.item.lat });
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
  for (const h of find(sug.title_vi ?? "")) if (h.kind === "country" && !h.item.context) highlight.add(h.item.iso);
  return { spec: { title: sug.title_vi, points: [...points.values()], routes, highlight: [...highlight], context: [...context] }, unresolved };
}

/** Ước lượng bề rộng chữ (px) — đủ để tránh chồng nhãn, không cần font thật. */
const textWidth = (s, size) => [...String(s)].length * size * 0.58;

function placeLabels(points, project, { width, labelSize }) {
  const boxes = [], placed = [], warnings = [];
  const margin = 12, r = 11, h = labelSize * 1.2;
  const inFrame = (b) => b.x >= 24 && b.y >= 150 && b.x + b.w <= width - 24 && b.y + b.h <= MAP_STYLE.creditBox.y - 8;
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const proj = points.map((p) => ({ p, xy: project(p.lon, p.lat) }));
  const dots = proj.map(({ xy: [x, y] }) => ({ x: x - r - 2, y: y - r - 2, w: 2 * r + 4, h: 2 * r + 4 }));
  // hướng thử: Đông, Tây, Bắc, Nam, rồi 4 góc chéo; bán kính tăng dần (có đường dẫn nối về chấm khi k > 1)
  const dirs = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]];
  proj.forEach(({ p, xy: [px, py] }) => {
    const w = textWidth(p.label, labelSize);
    let chosen = null;
    outer: for (const k of [1, 2.2, 3.4, 4.6]) for (const [dx, dy] of dirs) {
      const d = (r + margin) * k;
      const cx = px + dx * d, cy = py + dy * d;
      const anchor = dx > 0 ? "start" : dx < 0 ? "end" : "middle";
      const box = { x: anchor === "start" ? cx : anchor === "end" ? cx - w : cx - w / 2, y: dy < 0 ? cy - h : dy > 0 ? cy : cy - h / 2, w, h };
      if (inFrame(box) && !boxes.some((o) => hit(o, box)) && !dots.some((o) => hit(o, box))) { chosen = { box, anchor, cx, cy, dx, dy, k }; break outer; }
    }
    if (!chosen) {
      warnings.push({ code: "label_overlap", at: p.id, message: `nhãn "${p.label}" không tìm được chỗ trống; chia bản đồ thành hai hoặc bớt điểm` });
      chosen = { box: { x: px + r + margin, y: py - h / 2, w, h }, anchor: "start", cx: px + r + margin, cy: py, dx: 1, dy: 0, k: 1 };
    }
    boxes.push(chosen.box);
    placed.push({ ...p, px, py, tx: chosen.cx, ty: chosen.dy < 0 ? chosen.cy - h / 2 : chosen.dy > 0 ? chosen.cy + h / 2 : chosen.cy, anchor: chosen.anchor, leader: chosen.k > 1 });
  });
  return { placed, warnings, boxes: [...boxes, ...dots] };
}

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

/**
 * Vẽ SVG bản đồ.
 * @param {{title: string, points: {id,label,lon,lat}[], routes?: {points: {lon,lat}[]}[], highlight?: string[], context?: string[], bbox?: number[]}} spec
 * @param {{geo: {features: any[]}, countryLabels?: Record<string,string>, style?: typeof MAP_STYLE}} opts
 * @returns {{ svg: string, bbox: number[], warnings: {code: string, at: string, message: string}[] }}
 */
export function renderMapSvg(spec, { geo, countryLabels = {}, style = MAP_STYLE } = {}) {
  if (!spec?.title) throw new Error("map: thiếu title");
  const pts = spec.points ?? [], hl = new Set(spec.highlight ?? []);
  const anchorPts = [...pts, ...(spec.routes ?? []).flatMap((r) => r.points)];
  if (!anchorPts.length && !spec.bbox && !hl.size) throw new Error("map: không có điểm nào để vẽ");
  const bbox = spec.bbox ?? (anchorPts.length ? fitBBox(anchorPts) : [-10, 30, 60, 65]);
  const { project, bbox: view } = makeView(bbox, style);
  const [vw, vs, ve, vn] = view;
  const { width, height } = style;
  const warnings = [];

  const land = [];
  for (const f of geo.features) {
    const isHl = hl.has(f.iso);
    const parts = [];
    for (const poly of f.polygons) {
      const xs = poly[0].map((c) => c[0]), ys = poly[0].map((c) => c[1]);
      if (Math.max(...xs) < vw || Math.min(...xs) > ve || Math.max(...ys) < vs || Math.min(...ys) > vn) continue;
      parts.push(poly.map((ring) => ringPath(ring, project)).join(""));
    }
    if (parts.length) land.push(`<path d="${parts.join("")}" fill="${isHl ? style.highlight : style.land}" stroke="${isHl ? style.highlightBorder : style.border}" stroke-width="${isHl ? 2.5 : 1.5}" fill-rule="evenodd" stroke-linejoin="round"/>`);
  }

  const { placed, warnings: lw, boxes: labelBoxes } = placeLabels(pts, project, { width, height, labelSize: style.labelSize });
  warnings.push(...lw);
  const labelOf = (iso) => countryLabels[iso];
  const countryTexts = [];
  // nhãn nước tránh nhãn/chấm địa điểm và chú thích "lộ trình"
  const taken = [...labelBoxes, ...((spec.routes ?? []).length ? [{ x: width - 48 - 560, y: style.creditBox.y - 24 - 40, w: 560, h: 50 }] : [])];
  for (const f of geo.features) {
    const name = labelOf(f.iso); if (!name) continue;
    const a = labelAnchor(f, view); if (!a) continue;
    const [x, y] = project(a.lon, a.lat);
    const w = [...name].length * (style.countrySize * 0.7 + 2); // chữ HOA + letter-spacing
    const box = { x: x - w / 2, y: y - style.countrySize, w, h: style.countrySize * 1.3 };
    if (box.x < 24 || box.x + box.w > width - 24 || box.y < 150 || box.y + box.h > style.creditBox.y - 8) continue;
    if (taken.some((b) => box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h)) continue;
    taken.push(box);
    countryTexts.push(`<text x="${r1(x)}" y="${r1(y)}" text-anchor="middle" font-size="${style.countrySize}" font-weight="600" fill="#c9d6ea" stroke="${style.halo}" stroke-width="6" paint-order="stroke" stroke-linejoin="round" letter-spacing="2">${esc(name.toUpperCase())}</text>`);
  }

  const routes = (spec.routes ?? []).map((rt) => `<polyline points="${rt.points.map((p) => project(p.lon, p.lat).map(r1).join(",")).join(" ")}" fill="none" stroke="${style.route}" stroke-width="6" stroke-dasharray="22 14" stroke-linecap="round" stroke-linejoin="round"/>`);
  const leaders = placed.filter((p) => p.leader).map((p) => `<line x1="${r1(p.px)}" y1="${r1(p.py)}" x2="${r1(p.tx)}" y2="${r1(p.ty)}" stroke="${style.point}" stroke-width="3" opacity="0.8"/>`);
  const dots = placed.map((p) => `<circle cx="${r1(p.px)}" cy="${r1(p.py)}" r="11" fill="${style.point}" stroke="${style.halo}" stroke-width="4"/>`);
  const labels = placed.map((p) => `<text x="${r1(p.tx)}" y="${r1(p.ty + style.labelSize * 0.35)}" text-anchor="${p.anchor}" font-size="${style.labelSize}" font-weight="700" fill="${style.text}" stroke="${style.halo}" stroke-width="8" paint-order="stroke" stroke-linejoin="round">${esc(p.label)}</text>`);
  if ((spec.routes ?? []).length) labels.push(`<text x="${width - 48}" y="${style.creditBox.y - 24}" text-anchor="end" font-size="34" font-weight="600" fill="${style.route}" stroke="${style.halo}" stroke-width="7" paint-order="stroke">- - -  lộ trình (minh họa)</text>`);

  const sample = `<text x="${width - 48}" y="96" text-anchor="end" font-size="32" font-weight="800" fill="#ffd166" stroke="${style.halo}" stroke-width="6" paint-order="stroke">${MAP_LABEL}</text>`; // nhãn cố định: giấy phép Natural Earth "chưa kiểm", không tắt/đổi được
  const { y: cy, h: ch } = style.creditBox;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Noto Sans, DejaVu Sans, Liberation Sans, sans-serif">
<rect width="${width}" height="${height}" fill="${style.sea}"/>
${land.join("\n")}
${countryTexts.join("\n")}
${routes.join("\n")}
${leaders.join("\n")}
${dots.join("\n")}
${labels.join("\n")}
<rect x="0" y="0" width="${width}" height="140" fill="rgba(9,15,28,0.84)"/>
<text x="48" y="96" font-size="${style.titleSize}" font-weight="800" fill="${style.text}">${esc(spec.title)}</text>
${sample}
<rect x="0" y="${cy}" width="${width}" height="${height - cy}" fill="rgba(9,15,28,0.84)"/>
<text x="48" y="${cy + ch / 2 + style.creditSize * 0.35}" font-size="${style.creditSize}" fill="#dbe4f3">${esc(CREDIT_TEXT)}</text>
</svg>
`;
  if (textWidth(spec.title, style.titleSize) > width - 96 - 480) warnings.push({ code: "title_long", at: "title", message: "tiêu đề bản đồ có thể tràn khung; rút gọn title_vi" });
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
export async function renderMap(sug, id, outDir, { geo, gazetteer, ffmpeg } = {}) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`map: id không hợp lệ "${id}"`);
  outDir = path.resolve(outDir);
  geo ??= await loadGeo(); gazetteer ??= await loadPlaces();
  const { spec, unresolved } = specFromSuggestion(sug, gazetteer);
  if (!spec.points.length && !spec.routes.length) return { id, svg: null, png: null, points: 0, routes: 0, unresolved, warnings: [{ code: "no_points", at: id, message: "không có địa danh nào khớp bảng địa danh; không vẽ bản đồ" }], credit: null };
  const countryLabels = Object.fromEntries(gazetteer.countries.map((c) => [c.iso, c.label]));
  const { svg, warnings } = renderMapSvg(spec, { geo, countryLabels });
  await mkdir(outDir, { recursive: true });
  const svgFile = path.join(outDir, `${id}.svg`), pngFile = path.join(outDir, `${id}.png`);
  await writeFile(svgFile, svg);
  await rasterizeSvg(svgFile, pngFile, { ffmpeg });
  return { id, svg: svgFile, png: pngFile, points: spec.points.length, routes: spec.routes.length, unresolved, warnings, credit: { license: "Natural Earth (public domain)", text: CREDIT_TEXT } };
}
