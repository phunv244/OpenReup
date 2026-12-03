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
