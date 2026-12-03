import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { CREDIT_TEXT, MAP_STYLE, fitBBox, loadGeo, loadPlaces, makeView, renderMap, renderMapSvg, specFromSuggestion } from "../src/media/map.mjs";

const gaz = await loadPlaces();
const geo = await loadGeo();
const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

test("specFromSuggestion: mũi tên không vẽ, ghi vào unresolved", () => {
  const { spec, unresolved } = specFromSuggestion({ title_vi: "Kyiv", elements: ["Kyiv: thủ đô", "Mũi tên hướng UAV phản lực tới"] }, gaz);
  assert.deepEqual(spec.points.map((p) => p.id), ["kyiv"]);
  assert.deepEqual(unresolved.map((u) => u.reason), ["direction-not-drawn"]);
});

test("specFromSuggestion: mục không có địa danh biết trước → unresolved no-known-place", () => {
  const { spec, unresolved } = specFromSuggestion({ title_vi: "X", elements: ["Tuyến không tên xyz"] }, gaz);
  assert.equal(spec.points.length, 0);
  assert.equal(unresolved[0].reason, "no-known-place");
});

test("specFromSuggestion: '→' giữa hai địa danh sinh tuyến", () => {
  const { spec } = specFromSuggestion({ title_vi: "Kim", elements: ["Bình Nhưỡng → Bắc Kinh"] }, gaz);
  assert.equal(spec.routes.length, 1);
  assert.equal(spec.routes[0].points.length, 2);
});

test("specFromSuggestion: nước trong tiêu đề được tô", () => {
  const { spec } = specFromSuggestion({ title_vi: "Biên giới Estonia–Nga", elements: ["Narva"] }, gaz);
  assert.ok(spec.highlight.includes("EST"));
});

test("fitBBox/makeView: bbox bao hết điểm, tỉ lệ 16:9", () => {
  const bb = fitBBox([{ lon: 30, lat: 50 }, { lon: 32, lat: 51 }]);
  assert.ok(bb[0] < 30 && bb[2] > 32 && bb[1] < 50 && bb[3] > 51);
  const v = makeView(bb, { width: 1920, height: 1080 });
  const [x1, y1] = v.project(30, 50), [x2, y2] = v.project(32, 51);
  assert.ok(x1 >= 0 && x2 <= 1920 && y1 <= 1080 && y2 >= 0);
});

test("renderMapSvg: có dòng BẢN ĐỒ MINH HỌA (không nhãn MẪU), credit public domain, không có mũi tên", () => {
  const { spec } = specFromSuggestion({ title_vi: "Kyiv và Kharkiv", elements: ["Kyiv: a", "Kharkiv: b"] }, gaz);
  const { svg } = renderMapSvg(spec, { geo });
  assert.match(svg, />BẢN ĐỒ MINH HỌA</);
  assert.ok(!svg.includes("MẪU"));
  assert.match(CREDIT_TEXT, /public domain/);
  assert.ok(svg.includes(CREDIT_TEXT));
  assert.ok(!/marker-end|<marker|arrow/i.test(svg));
  assert.match(svg, /viewBox="0 0 1920 1080"/);
});

test("renderMap: id sai bị từ chối; không có điểm → svg null + cảnh báo no_points", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pd-map-"));
  try {
    await assert.rejects(() => renderMap({ title_vi: "x", elements: [] }, "../bad", dir, { geo, gazetteer: gaz }));
    const r = await renderMap({ title_vi: "x", elements: ["Tuyến không tên"] }, "empty", dir, { geo, gazetteer: gaz });
    assert.equal(r.svg, null);
    assert.ok(r.warnings.some((w) => w.code === "no_points"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("renderMap: ghi svg + png 1920×1080", { skip: !hasFfmpeg }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pd-map-"));
  try {
    const r = await renderMap({ title_vi: "Kyiv", elements: ["Kyiv: a", "Kharkiv: b"] }, "t1", dir, { geo, gazetteer: gaz });
    assert.ok((await stat(r.svg)).size > 0);
    const png = await readFile(r.png);
    assert.equal(png.readUInt32BE(16), 1920);
    assert.equal(png.readUInt32BE(20), 1080);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

const spec1 = (elements, title = "T") => specFromSuggestion({ title_vi: title, elements }, gaz);

test("so khớp giữ dấu: 'ba lần', 'bà Lan', 'bị' không tô Ba Lan/Bỉ", () => {
  const r = spec1(["Kyiv: bị tấn công ba lần", "Kharkiv: bà Lan nói"], "Kyiv");
  assert.ok(!r.spec.highlight.includes("POL") && !r.spec.highlight.includes("BEL"));
  assert.deepEqual(r.spec.points.map((p) => p.id).sort(), ["kharkiv", "kyiv"]);
  assert.ok(spec1(["Ba Lan"]).spec.highlight.includes("POL"));
  assert.ok(spec1(["Kiev"]).spec.points.some((p) => p.id === "kyiv"));
});

test("từng mục xét riêng: mục không vẽ được vào unresolved, không bị điểm mục khác che", () => {
  const r = spec1(["Kyiv: thủ đô", "Donbas: Lukianivske, Oleksandrivka, vùng DeepState"]);
  assert.deepEqual(r.spec.points.map((p) => p.id), ["kyiv"]);
  const u = r.unresolved.find((x) => x.element.startsWith("Donbas"));
  assert.ok(u && /no-point|no-known-place|partial/.test(u.reason));
  assert.ok(u.missing.length >= 1);
});

test("liệt kê thiếu một địa danh → partial ghi phần thiếu", () => {
  const r = spec1(["Phía Nga: Bryansk, Kursk, Belgorod"]);
  const ids = r.spec.points.map((p) => p.id);
  assert.ok(ids.includes("bryansk") && ids.includes("belgorod"));
  if (!ids.includes("kursk")) {
    const u = r.unresolved.find((x) => x.reason === "partial");
    assert.ok(u && u.missing.some((m) => /Kursk/.test(m)));
  }
});

test("tuyến chỉ vẽ khi mọi chặng tra được", () => {
  const r = spec1(["Bình Nhưỡng → Bắc Kinh → Địa danh lạ Xyz"]);
  assert.equal(r.spec.routes.length, 0);
  const u = r.unresolved.find((x) => x.reason === "route-incomplete");
  assert.ok(u && u.missing.some((m) => /Xyz/.test(m)));
  assert.equal(spec1(["Bình Nhưỡng → Bắc Kinh"]).spec.routes.length, 1);
});

test("mục hướng/chuyển động không vẽ: direction-not-drawn", () => {
  for (const el of ["Mũi tên từ Kyiv", "Mũi-tên Kharkiv", "Arrows Kyiv", "Hướng tấn công Kharkiv", "Đường bay UAV tới Kyiv", "Tiền tuyến Kharkiv", "Front line Kyiv", "UAV Belgorod → Kyiv", "Tên lửa Bryansk → Kyiv"]) {
    const r = spec1([el]);
    assert.equal(r.unresolved[0]?.reason, "direction-not-drawn", el);
    assert.equal(r.spec.points.length, 0, el);
    assert.equal(r.spec.routes.length, 0, el);
  }
});

test("renderMap: id phải bắt đầu bằng chữ/số; không nhãn MẪU, credit ghi Natural Earth (public domain)", { skip: !hasFfmpeg }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pd-map-"));
  try {
    await assert.rejects(() => renderMap({ title_vi: "x", elements: ["Kyiv"] }, "-bad", dir, { geo, gazetteer: gaz }));
    const r = await renderMap({ title_vi: "Kyiv", elements: ["Kyiv: a"] }, "lbl", dir, { geo, gazetteer: gaz });
    const svg = await readFile(r.svg, "utf8");
    assert.ok(!svg.includes("MẪU") && svg.includes("BẢN ĐỒ MINH HỌA"));
    assert.equal(r.credit.license, "Natural Earth (public domain)");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("'Hướng dẫn viên tại Kyiv' không bị tách nhầm thành 'hướng X'", () => {
  const r = spec1(["Hướng dẫn viên tại Kyiv: a"]);
  assert.ok(!reasons(r).some((x) => x.startsWith("direction-not-drawn")), reasons(r).join());
});

const reasons = (r) => r.unresolved.map((u) => `${u.reason}${u.part ? `:${u.part}` : ""}`);

test("tiền tố thường gặp bị bỏ khi xét địa danh; 'hướng X' là direction-not-drawn, không vẽ chấm", () => {
  const r = spec1(["Zaporizhzhia (thành phố), Stepnohirsk, Lukianivske, Orikhiv, Huliaipole, hướng Oleksandrivka"]);
  assert.ok(reasons(r).includes("direction-not-drawn:hướng Oleksandrivka"));
  assert.ok(!r.spec.points.some((p) => /oleksandrivka/i.test(p.id)));
  const k = spec1(["Pokrovsk, gần Kursk"]);
  assert.deepEqual(k.spec.points.map((p) => p.id), ["pokrovsk"]);
  assert.ok(k.unresolved.some((u) => u.reason === "partial" && u.missing.includes("Kursk")), JSON.stringify(k.unresolved));
  const l = spec1(["Kyiv, lviv"]);
  assert.deepEqual(l.spec.points.map((p) => p.id), ["kyiv"]);
  assert.ok(l.unresolved.some((u) => u.reason === "partial" && u.missing.includes("lviv")), JSON.stringify(l.unresolved));
  for (const pre of ["thị trấn", "làng", "phía", "về", "gần"]) assert.ok(spec1([`${pre} Kharkiv`]).spec.points.some((p) => p.id === "kharkiv"), pre);
});

test("dấu '–' tách đoạn: Narva–Ivangorod → Narva vẽ, Ivangorod unresolved", () => {
  const r = spec1(["Ba cửa khẩu chính: Narva–Ivangorod, Koidula, Luhamaa (cả 5 cửa khẩu đường bộ đóng từ 1/12)"], "Biên giới Estonia–Nga");
  assert.ok(r.spec.points.some((p) => p.id === "narva"));
  const u = r.unresolved.find((x) => x.reason === "partial");
  assert.ok(u && u.missing.includes("Ivangorod") && !u.missing.some((m) => /cửa khẩu/.test(m)), JSON.stringify(r.unresolved));
});

test("tuyến chỉ vẽ khi phần đầu là địa danh hoặc có từ lộ trình/chuyến thăm; còn lại direction-not-drawn", () => {
  assert.equal(spec1(["Bình Nhưỡng → Bắc Kinh (đoàn tàu riêng)"]).spec.routes.length, 1);
  assert.equal(spec1(["Lộ trình chuyến thăm: Bình Nhưỡng → Bắc Kinh"]).spec.routes.length, 1);
  assert.equal(spec1(["Chuyến thăm Bình Nhưỡng → Bắc Kinh"]).spec.routes.length, 1);
  for (const el of ["Hướng tiến công Belgorod → Kharkiv", "Đợt tập kích Bryansk → Kyiv", "Máy bay ném bom Belgorod → Kyiv", "Tấn công Belgorod → Kyiv"]) {
    const r = spec1([el]);
    assert.equal(r.spec.routes.length, 0, el);
    assert.ok(r.unresolved.some((u) => u.reason === "direction-not-drawn"), el);
  }
});

test("chỉ có từ 'hướng' không làm mất điểm hợp lệ; 'Arrow 3'/'hệ thống Arrow' không bị chặn", () => {
  const r = spec1(["Kyiv: hướng gió thổi từ tây"]);
  assert.ok(r.spec.points.some((p) => p.id === "kyiv"));
  for (const el of ["Kharkiv: hệ thống Arrow", "Kharkiv: Arrow 3 đánh chặn", "Arrow-3 tại Kharkiv"]) assert.ok(spec1([el]).spec.points.some((p) => p.id === "kharkiv"), el);
  assert.equal(spec1(["Arrows Kyiv"]).unresolved[0].reason, "direction-not-drawn");
});

test("loadGeoVnm: đọc từ geoVnmDir của config, sha256 khớp SHA256SUMS; Hoàng Sa/Trường Sa thuộc VNM; render bản đồ Biển Đông", { skip: !process.env.RESEARCH_DIR || process.env.POLITICS_DAILY_CI === "1" }, async () => {
  const { loadRenderConfig } = await import("../src/config.mjs");
  const { loadGeoVnm } = await import("../src/media/map.mjs");
  const cfg = await loadRenderConfig();
  assert.ok(cfg.geoVnmDir && !cfg.unresolved.includes("RESEARCH_DIR"), "geoVnmDir phải lấy từ config");
  const g = await loadGeoVnm(cfg.geoVnmDir);
  assert.equal(g.sha256, "90067c7f246a7e85a5d501b8f3d7367ad2287816c85ebd8d44634600caf26b64");
  assert.equal(g.features.length, 248);
  const inBox = (f, [w, s, e, n]) => f.polygons.filter((p) => p[0].every(([x, y]) => x >= w && x <= e && y >= s && y <= n)).length;
  const others = (box) => g.features.filter((f) => f.iso !== "VNM" && inBox(f, box) > 0).map((f) => f.iso);
  assert.ok(inBox(g.features.find((f) => f.iso === "VNM"), [111, 15.5, 113, 17.5]) >= 7, "Hoàng Sa thuộc VNM");
  assert.ok(inBox(g.features.find((f) => f.iso === "VNM"), [111, 6, 117, 12]) >= 12, "Trường Sa thuộc VNM");
  assert.deepEqual(others([111, 15.5, 113, 17.5]), []); assert.deepEqual(others([111, 6, 117, 12]), []);
  // SVG: đảo thuộc VNM được tô highlight, không ném lỗi
  const spec = { bbox: [105, 5, 120, 21], points: [], routes: [], highlight: ["VNM"], title: "Biển Đông" };
  const { svg } = renderMapSvg(spec, { geo: g });
  assert.ok(svg.length > 5000);
  assert.ok(svg.includes(MAP_STYLE.highlight), "VNM (gồm Hoàng Sa/Trường Sa) tô màu highlight");
  // hỏng sha → E_GEO_SHA
  const d = await mkdtemp(path.join(os.tmpdir(), "geo-"));
  try {
    const { writeFile, copyFile } = await import("node:fs/promises");
    await copyFile(path.join(cfg.geoVnmDir, "ne_10m_admin_0_countries_vnm.geojson"), path.join(d, "ne_10m_admin_0_countries_vnm.geojson"));
    await writeFile(path.join(d, "SHA256SUMS.txt"), `${"0".repeat(64)}  ne_10m_admin_0_countries_vnm.geojson\n`);
    await assert.rejects(loadGeoVnm(d), (e) => e.code === "E_GEO_SHA");
    await assert.rejects(loadGeoVnm(null), (e) => e.code === "E_GEO_PATH");
  } finally { await rm(d, { recursive: true, force: true }); }
});

// ───────── Designer addendum D8: bản đồ cắt giữa hai thanh, nhãn, tông màu, Biển Đông ─────────
import { steadyLayer, MAP_INSET } from "../src/media/cards.mjs";
import { SCS_GROUPS } from "../src/media/map.mjs";

const mapOf = (title, elements, extra = {}) => { const { spec } = specFromSuggestion({ title_vi: title, elements }, gaz); return renderMapSvg({ ...spec, ...extra }, { geo }); };

test("thanh credit 72 px, thanh tiêu đề 140 px, bản đồ cắt trong khoảng giữa", () => {
  assert.equal(MAP_STYLE.creditBox.h, 72);
  assert.equal(MAP_STYLE.creditBox.y + MAP_STYLE.creditBox.h, 1080);
  const { svg } = mapOf("Kyiv", ["Kyiv: a"]);
  assert.match(svg, /translate\(0 140\)" clip-path="url\(#mapclip\)"/);
  assert.match(svg, /<clipPath id="mapclip"><rect x="0" y="0" width="1920" height="868"\/>/);
  assert.match(svg, /<rect x="0" y="1008" width="1920" height="72"/);
});

test("tiêu đề > 56 ký tự hoặc sát nhãn BẢN ĐỒ MINH HỌA (< 64 px) bị từ chối, không cắt", () => {
  const { spec } = specFromSuggestion({ title_vi: "Kyiv", elements: ["Kyiv: a"] }, gaz);
  assert.throws(() => renderMapSvg({ ...spec, title: "a".repeat(57) }, { geo }), { code: "E_MAP_TITLE_LONG" });
  assert.throws(() => renderMapSvg({ ...spec, title: "W".repeat(56) }, { geo }), { code: "E_MAP_TITLE_GAP" });
  assert.doesNotThrow(() => renderMapSvg({ ...spec, title: "Biên giới Estonia–Nga và các nước Baltic" }, { geo }));
});

test("nhãn Bắc Kinh ở phía trên chấm, không bị tuyến nét đứt cắt", () => {
  const { svg } = mapOf("Lộ trình chuyến thăm của ông Kim", ["Bình Nhưỡng → Bắc Kinh"]);
  const dot = /<circle cx="([\d.]+)" cy="([\d.]+)"[^>]*r="11"/g;
  const dots = [...svg.matchAll(dot)].map((m) => [+m[1], +m[2]]);
  const t = /<text x="([\d.]+)" y="([\d.]+)"[^>]*>Bắc Kinh</.exec(svg);
  assert.ok(t && dots.some(([x, y]) => Math.abs(x - +t[1]) < 160 && +t[2] < y - 10), "nhãn nằm trên chấm");
});

test("Kramatorsk: nhãn bên trái chấm, có đường dẫn", () => {
  const { svg } = mapOf("Mặt trận", ["Donbas: Sloviansk, Kramatorsk, Kostiantynivka, Dobropillia, Pokrovsk"]);
  const t = /<text x="([\d.]+)" y="([\d.]+)" text-anchor="(\w+)"[^>]*>Kramatorsk</.exec(svg);
  assert.ok(t && t[3] === "end", "nhãn neo bên phải chữ = nằm phía trái chấm");
  assert.ok((svg.match(/<line /g) ?? []).length >= 1);
});

test("hai điểm sát nhau (Tallinn/Viimsi, Hormuz/Musandam): nhãn không chồng nhau", () => {
  for (const [title, el] of [["Estonia", "Tallinn, Viimsi"], ["Hormuz", "Eo Hormuz, Musandam"]]) {
    const { spec } = specFromSuggestion({ title_vi: title, elements: [el] }, gaz);
    const { svg, warnings } = renderMapSvg(spec, { geo });
    assert.deepEqual(warnings.filter((w) => w.code === "label_overlap"), [], title);
    const lab = spec.points.map((p) => new RegExp(`<text x="([\\d.]+)" y="([\\d.]+)" text-anchor="(\\w+)"[^>]*>${p.label}<`).exec(svg)).map((m) => ({ x: +m[1], y: +m[2], a: m[3] }));
    assert.equal(lab.length, 2);
    assert.ok(Math.abs(lab[0].x - lab[1].x) > 40 || Math.abs(lab[0].y - lab[1].y) > 45, `${title}: nhãn tách nhau`);
  }
});

test("tông màu: nước trong tiêu đề khác nước chỉ có ở các mục; nước ngữ cảnh tô nhạt", () => {
  const { spec } = specFromSuggestion({ title_vi: "Biên giới Estonia–Nga", elements: ["Narva: a", "Latvia", "Lithuania", "Ukraine"] }, gaz);
  assert.equal(spec.tints.EST, 0); assert.equal(spec.tints.LVA, 1); assert.equal(spec.tints.LTU, 1);
  const { svg } = renderMapSvg({ ...spec, bbox: [15, 44, 45, 62] }, { geo });
  assert.ok(svg.includes(MAP_STYLE.tints[0].fill) && svg.includes(MAP_STYLE.tints[1].fill));
  assert.ok(svg.includes(MAP_STYLE.context.fill), "Ukraine/Nga (ngữ cảnh) tô nhạt");
});

test("Biển Đông: vòng cam + nhãn Hoàng Sa/Trường Sa (Việt Nam); thiếu dữ liệu VNM thì ném lỗi", () => {
  const sq = (w, s, e, n) => [[[w, s], [e, s], [e, n], [w, n], [w, s]]];
  const vnmGeo = { features: [...geo.features, { iso: "VNM", name: "Vietnam", polygons: [sq(111.2, 16.4, 111.8, 16.8), sq(113.5, 9.5, 114.5, 10.2)] }] };
  const { spec } = specFromSuggestion({ title_vi: "Biển Đông", elements: ["Kyiv: a"] }, gaz);
  const scs = { ...spec, points: [], bbox: [105, 5, 120, 21] };
  const ok = renderMapSvg(scs, { geo: vnmGeo });
  assert.match(ok.svg, /Hoàng Sa \(Việt Nam\)</); assert.match(ok.svg, /Trường Sa \(Việt Nam\)</);
  assert.equal((ok.svg.match(/<ellipse /g) ?? []).length, 2);
  assert.ok(ok.svg.includes(MAP_STYLE.ring));
  assert.throws(() => renderMapSvg(scs, { geo }), (e) => e.code === "E_GEO_VNM");
  assert.throws(() => renderMapSvg(scs, { geo, vnmError: Object.assign(new Error("x"), { code: "E_GEO_PATH" }) }), (e) => e.code === "E_GEO_PATH");
  assert.equal((renderMapSvg(scs, { geo, geoVnm: vnmGeo }).svg.match(/<ellipse /g) ?? []).length, 2, "geoVnm riêng đủ để vẽ vòng");
  assert.ok(!renderMapSvg({ ...spec }, { geo: vnmGeo }).svg.includes("Hoàng Sa"), "bản đồ ngoài Biển Đông không có vòng");
});

test("cảnh bản đồ: lớp phủ chỉ có chip, thẻ nguồn, phụ đề y 880–987 và giờ cập nhật trong thanh credit; không khung credit/huy hiệu trùng", () => {
  const o = { index: 3, region: "Ukraine", sources: ["AP", "NPR", "TASS"], time: "09:30", creditText: "Nền: Natural Earth (public domain)", label: "BẢN ĐỒ MINH HỌA", subtitle: "Phụ đề thử ở cảnh bản đồ", inset: MAP_INSET };
  const r = steadyLayer(o);
  assert.ok(!r.svg.includes("BẢN ĐỒ MINH HỌA") && !r.svg.includes("Natural Earth"), "không lặp huy hiệu/credit đã nướng trong PNG");
  assert.match(r.svg, /Cập nhật 09:30/);
  assert.match(r.svg, /text-anchor="end"[^>]*>Cập nhật 09:30/);
  for (const b of r.boxes) assert.ok(b.y >= MAP_STYLE.topBar && b.y + b.h <= MAP_STYLE.creditBox.y, `hộp ${JSON.stringify(b)} chạm thanh`);
  const sub = r.boxes.at(-1);
  assert.ok(sub.y >= 880 && sub.y + sub.h <= 987 + 0.5, `phụ đề y ${sub.y}–${sub.y + sub.h}`);
  const chipBottom = Math.max(...r.boxes.slice(0, -1).map((b) => b.y + b.h));
  assert.ok(chipBottom <= MAP_STYLE.safe.y0, `chip/thẻ nguồn đáy ${chipBottom} phải ≤ ${MAP_STYLE.safe.y0}`);
  assert.deepEqual(steadyLayer({ ...o, time: "9h" }).errors.map((e) => e.code), ["E_TIME"]);
});

test("mọi điểm và nhãn nằm trong vùng an toàn y 240–870, không nằm dưới hộp phủ (chip/phụ đề)", () => {
  for (const els of [["Kyiv: a", "Kharkiv: b", "Zaporizhzhia: c"], ["Kramatorsk: a", "Pokrovsk: b", "Huliaipole: c", "Orikhiv: d", "Stepnohirsk: e", "Zaporizhzhia: f"], ["Tallinn: a", "Viimsi: b", "Narva: c", "Kaliningrad: d"]]) {
    const { spec } = specFromSuggestion({ title_vi: "Thử vùng an toàn", elements: els }, gaz);
    const { svg } = renderMapSvg(spec, { geo });
    const ys = [...svg.matchAll(/<circle cx="[\d.]+" cy="([\d.]+)" r="11"/g)].map((m) => +m[1] + MAP_STYLE.topBar);
    assert.equal(ys.length, spec.points.length);
    assert.ok(ys.length >= 2 && ys.every((y) => y - 11 >= MAP_STYLE.safe.y0 && y + 11 <= MAP_STYLE.safe.y1), `chấm ${ys}`);
    for (const m of svg.matchAll(/<text x="[\d.]+" y="([\d.]+)" text-anchor="\w+" font-size="(\d+)" font-weight="700" fill="#ffffff"/g)) {
      const base = +m[1] + MAP_STYLE.topBar, size = +m[2];
      assert.ok(base - size >= MAP_STYLE.safe.y0 - 2 && base + size * 0.3 <= MAP_STYLE.safe.y1 + 2, `nhãn đáy ${base}`);
    }
  }
});

test("loadGeoVnm: thiếu thư mục/SHA256SUMS → E_GEO_PATH; chấp nhận dòng 'sha *tên'", async () => {
  const { loadGeoVnm } = await import("../src/media/map.mjs");
  await assert.rejects(loadGeoVnm("/nonexistent-geo-vnm"), (e) => e.code === "E_GEO_PATH");
  await assert.rejects(loadGeoVnm(null), (e) => e.code === "E_GEO_PATH");
  const { writeFile } = await import("node:fs/promises");
  const { createHash } = await import("node:crypto");
  const d = await mkdtemp(path.join(os.tmpdir(), "geo-"));
  try {
    const body = JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: { ADM0_A3: "VNM", NAME: "Vietnam" }, geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } }] });
    await writeFile(path.join(d, "ne_10m_admin_0_countries_vnm.geojson"), body);
    await assert.rejects(loadGeoVnm(d), (e) => e.code === "E_GEO_PATH", "thiếu SHA256SUMS.txt");
    await writeFile(path.join(d, "SHA256SUMS.txt"), `${createHash("sha256").update(body).digest("hex")} *ne_10m_admin_0_countries_vnm.geojson\n`);
    assert.equal((await loadGeoVnm(d)).features[0].iso, "VNM");
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("renderMap: bản đồ Biển Đông mà geoVnmDir hỏng → ném lỗi (không chỉ cảnh báo); bản đồ ngoài Biển Đông vẫn vẽ", { skip: !hasFfmpeg }, async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), "map-"));
  try {
    const scsGaz = { ...gaz, places: [...gaz.places, { id: "tp1", label: "Cam Ranh", names: ["Cam Ranh"], lon: 109.2, lat: 11.9 }, { id: "tp2", label: "Pagasa", names: ["Pagasa"], lon: 114.3, lat: 11.0 }] };
    await assert.rejects(renderMap({ title_vi: "Biển Đông", elements: ["Cam Ranh: a", "Pagasa: b"] }, "scs", out, { geo, gazetteer: scsGaz, geoVnmDir: "/nonexistent-geo-vnm" }), (e) => e.code === "E_GEO_PATH");
    const r = await renderMap({ title_vi: "Kyiv", elements: ["Kyiv: a", "Kharkiv: b"] }, "t1", out, { geo, gazetteer: gaz, geoVnmDir: "/nonexistent-geo-vnm" });
    assert.ok((await stat(r.svg)).size > 0);
  } finally { await rm(out, { recursive: true, force: true }); }
});

// ───────────── Designer minor (bản đồ 03/12): bộ phần tử lấy nguyên từ brief 03/12, nhúng sẵn để chạy cả chế độ CI ─────────────
const BRIEF_MAPS = {
  front: { title_vi: "Mặt trận Zaporizhzhia và Donbas", elements: ["Zaporizhzhia (thành phố), Stepnohirsk, Lukianivske, Orikhiv, Huliaipole, hướng Oleksandrivka", "Donbas: Sloviansk, Kramatorsk, Kostiantynivka, Dobropillia, Pokrovsk"] },
  baltic: { title_vi: "Biên giới Estonia–Nga và các nước Baltic", elements: ["Ba cửa khẩu chính: Narva–Ivangorod, Koidula, Luhamaa (cả 5 cửa khẩu đường bộ đóng từ 1/12)", "Viimsi (gần Tallinn): Threod Systems", "Biên giới Latvia–Nga (còn mở, siết kiểm soát)", "Lithuania–Kaliningrad: điểm điều quân"] },
  hormuz: { title_vi: "Eo biển Hormuz và các sự cố tàu", elements: ["Eo Hormuz, đảo Qeshm, bán đảo Musandam", "Riyadh: nơi rơi mảnh vỡ tên lửa"] },
  nato: { title_vi: "Chiến sự lan ra ngoài Ukraine", elements: ["Ba Lan: điểm tên lửa Nga đi vào không phận ngày 20/11", "Libya (Benghazi): tàu Nga bị tấn công 22/11", "Albania: nơi Nga cáo buộc phóng xuồng", "Vịnh Phần Lan: các vụ tấn công tàu Nga", "Brussels: trụ sở NATO"] },
};
const countryLabels = Object.fromEntries(gaz.countries.map((c) => [c.iso, c.label]));
const countryShift = Object.fromEntries(gaz.countries.filter((c) => c.labelShift).map((c) => [c.iso, c.labelShift]));
const svgOf = (k, extra = {}) => renderMapSvg({ ...specFromSuggestion(BRIEF_MAPS[k], gaz).spec, ...extra }, { geo, countryLabels, countryShift });
/** Mọi <text> của SVG: { text, x, y, anchor, size, left, right } theo toạ độ ảnh (cộng thanh trên 140). */
function texts(svg) {
  return [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" text-anchor="(\w+)" font-size="(\d+)"[^>]*>([^<]*)<\/text>/g)].map(([, x, y, anchor, size, text]) => {
    const w = [...text.replace(/&amp;/g, "&")].length * 0 + (text.length * Number(size) * 0.58);
    return { text, x: +x, y: +y, anchor, size: +size, w };
  });
}
const rightEdge = (t) => (t.anchor === "end" ? t.x : t.anchor === "middle" ? t.x + t.w / 2 : t.x + t.w);

test("bản đồ 03/12: mọi nhãn, chú giải lộ trình và huy hiệu có mép phải ≤ 1824 (đo bằng bảng số đo thật)", async () => {
  const { textWidth } = await import("../src/media/text-metrics.mjs");
  for (const k of Object.keys(BRIEF_MAPS)) {
    const { svg } = svgOf(k, k === "hormuz" ? { routes: [{ points: [{ lon: 56, lat: 26 }, { lon: 57, lat: 27 }] }] } : {});
    for (const t of texts(svg)) {
      const w = textWidth(t.text.replace(/&amp;/g, "&"), t.size, 800), edge = t.anchor === "end" ? t.x : t.anchor === "middle" ? t.x + w / 2 : t.x + w;
      assert.ok(edge <= 1824 + 1, `${k}: "${t.text}" mép phải ${Math.round(edge)} > 1824`);
    }
  }
  const qeshm = texts(svgOf("hormuz").svg).find((t) => /Qeshm/.test(t.text));
  assert.equal(qeshm.anchor, "end", "Qeshm: nhãn sang trái chấm");
});

test("bản đồ 03/12: Dobropillia nhãn bên trái, đường dẫn ngang; Pokrovsk bên phải; không cảnh báo leader_cross", () => {
  const { svg, warnings } = svgOf("front");
  const dob = texts(svg).find((t) => t.text === "Dobropillia"), pok = texts(svg).find((t) => t.text === "Pokrovsk");
  assert.equal(dob.anchor, "end");
  assert.equal(pok.anchor, "start");
  const lines = [...svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/g)].map((m) => m.slice(1).map(Number));
  assert.ok(lines.some(([, y1, x2, y2]) => y1 === y2 && Math.abs(y2 - (dob.y - dob.size * 0.35)) < 1 && x2 > dob.x - 1), "có đường dẫn ngang tới Dobropillia");
  assert.deepEqual(warnings.filter((w) => w.code === "leader_cross" || w.code === "label_overlap"), []);
});

test("bản đồ 03/12 (Baltic): LITHUANIA ≈ (930,780), LATVIA ≈ y540, Kaliningrad nhãn bên trái và nhỏ hơn nhãn tin", () => {
  const { svg } = svgOf("baltic"), T = texts(svg), top = MAP_STYLE.topBar;
  const lt = T.find((t) => t.text === "LITHUANIA"), lv = T.find((t) => t.text === "LATVIA"), kal = T.find((t) => t.text === "Kaliningrad");
  assert.ok(Math.abs(lt.x - 930) <= 25 && Math.abs(lt.y + top - 12 - 780) <= 25, `LITHUANIA ở (${lt.x}, ${lt.y + top})`);
  assert.ok(Math.abs(lv.y + top - 12 - 540) <= 25, `LATVIA ở y ${lv.y + top}`);
  assert.equal(kal.anchor, "end");
  assert.ok(kal.size < MAP_STYLE.labelSize);
});

test("bản đồ 03/12 (NATO): ALBANIA nâng ≈12 px so với không dịch", () => {
  const y = (shift) => {
    const { svg } = renderMapSvg(specFromSuggestion(BRIEF_MAPS.nato, gaz).spec, { geo, countryLabels, countryShift: shift });
    return texts(svg).find((t) => t.text === "ALBANIA").y;
  };
  const d = y({}) - y(countryShift);
  assert.ok(d >= 8 && d <= 16, `nâng ${d.toFixed(1)} px`);
});
