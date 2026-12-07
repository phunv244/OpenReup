import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as C from "../src/media/cards.mjs";
import { textWidth, wrapLines } from "../src/media/text-metrics.mjs";
import { rebalanceBlock } from "../src/news/to-scenes.mjs";

const base = { index: 1, region: "Ukraine", sources: ["Reuters", "BBC News", "Al Jazeera", "VnExpress"], time: "14:05", creditText: "Ảnh: Sergey Galyonkin · CC BY-SA 2.0", label: C.MEDIA_LABEL.image };
const codes = (r) => r.errors.map((e) => e.code);

test("thẻ kết: xếp nguồn theo số tin rồi chữ cái; dòng > 1320 px thì bỏ bớt tên và tăng +N", () => {
  assert.deepEqual(C.rankOutlets([["BBC", "AP"], ["AP", "TASS"], ["Reuters", "BBC"], ["AP", "AP"]]), ["AP", "BBC", "Reuters", "TASS"]);
  const long = ["Báo Điện Tử Quốc Gia Một", "Báo Điện Tử Quốc Gia Hai", "Báo Điện Tử Quốc Gia Ba", "X"];
  const out = C.outroSources(long);
  assert.match(out, / \+\d$/);
  assert.ok(textWidth(`Tổng hợp từ: ${out}`, 48, 400) <= 1320);
  assert.ok(out.split(" · ").length < 3);
  assert.equal(C.outroCard({ sources: C.rankOutlets([["A", "B"], ["B"]]) }).errors.length, 0);
});

test("text-metrics: đo theo bảng Noto Sans, NFD = NFC, từ quá dài báo overflow", () => {
  assert.ok(textWidth("Hết bản tin", 96, 800) > textWidth("Hết bản tin", 48, 800));
  assert.equal(textWidth("Việt".normalize("NFD"), 48), textWidth("Việt".normalize("NFC"), 48));
  assert.ok(textWidth("W", 100, 700) > textWidth("i", 100, 700));
  assert.equal(wrapLines("a b c", 48, 400, 10000).lines.length, 1);
  assert.ok(wrapLines("Xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", 48, 400, 100).overflow);
});

test("A5-01: dòng gộp ảnh tư liệu có nhãn ẢNH TƯ LIỆU và giờ dạng 'Cập nhật HH:mm'", () => {
  const r = C.steadyLayer({ ...base, subtitle: "Nga phóng thêm UAV vào Kyiv" });
  assert.deepEqual(r.errors, []);
  assert.match(r.svg, /ẢNH TƯ LIỆU/);
  assert.match(r.svg, /Cập nhật 14:05/);
  assert.match(r.svg, /Ảnh: Sergey Galyonkin · CC BY-SA 2\.0/);
  assert.ok(!/…/.test(r.svg));
  assert.equal(C.MEDIA_LABEL.image, "ẢNH TƯ LIỆU");
});

test("giờ sai định dạng → E_TIME", () => {
  assert.ok(codes(C.steadyLayer({ ...base, time: "14h05" })).includes("E_TIME"));
});

test("ảnh rõ ≥ 70%: ổn định, tiêu đề 2 và 3 dòng, trích dẫn 2 dòng", () => {
  const steady = C.steadyLayer({ ...base, subtitle: "Nga phóng thêm UAV vào Kyiv" });
  const t2 = C.titleLayer({ ...base, title: "Nga tấn công Ukraine bằng UAV phản lực" });
  const t3 = C.titleLayer({ ...base, title: "Tổng tham mưu trưởng Iran dọa tấn công hạ tầng năng lượng toàn khu vực Trung Đông" });
  const q = C.quoteLayer({ ...base, speaker: "Phía Iran", quoteSource: "Reuters", quoteTime: "13:40", quote: "Chúng tôi sẽ nhắm vào mọi hạ tầng năng lượng nếu bị tấn công trước." });
  for (const [k, r] of Object.entries({ steady, t2, t3, q })) { assert.deepEqual(r.errors, [], k); assert.ok(r.clearRatio >= 0.7, `${k}: ${r.clearRatio}`); }
});

test("tiêu đề quá dài → E_TITLE_LONG, không cắt '…'", () => {
  const r = C.titleLayer({ ...base, title: "Tổng tham mưu trưởng lực lượng vũ trang Iran tuyên bố sẽ tấn công toàn bộ hạ tầng năng lượng và cảng xuất khẩu trên khắp khu vực Trung Đông ngay lập tức" });
  assert.ok(codes(r).includes("E_TITLE_LONG"));
  assert.ok(!/…/.test(r.svg));
});

test("phụ đề rộng hơn 1556 px → E_SUBTITLE_LONG", () => {
  assert.ok(codes(C.steadyLayer({ ...base, subtitle: "Câu phụ đề này dài quá bốn mươi bốn ký tự chắc chắn luôn" })).includes("E_SUBTITLE_LONG"));
});

test("trích dẫn > 2 dòng → E_QUOTE_LONG (không cắt)", () => {
  const quote = "Chúng tôi sẽ nhắm vào mọi hạ tầng năng lượng trong khu vực nếu bị tấn công trước, và sẽ không ngần ngại đáp trả mạnh mẽ hơn nhiều lần";
  const r = C.quoteLayer({ ...base, speaker: "Phía Iran", quoteSource: "Reuters", quote });
  assert.ok(codes(r).includes("E_QUOTE_LONG"));
  assert.ok(!/…/.test(r.svg));
});

test("credit dài: chuyển hai dòng, đẩy phụ đề lên; credit quá dài kể cả hai dòng → E_CREDIT_LONG", () => {
  const long = C.steadyLayer({ ...base, creditText: "Ảnh: Nguyễn Văn Trường Giang Quốc Tế Hợp Tác · CC BY-SA 4.0", subtitle: "Nga phóng thêm UAV" });
  assert.deepEqual(long.errors, []);
  assert.ok(long.boxes.some((b) => b.y === 882 && b.h === 134), "thẻ hai dòng đỉnh 882 cao 134");
  assert.ok(long.clearRatio >= 0.7);
  const huge = C.steadyLayer({ ...base, creditText: `Ảnh: ${"Nguyễn ".repeat(30)}· CC BY 4.0` });
  assert.ok(codes(huge).includes("E_CREDIT_LONG"));
});

test("thẻ nguồn: tối đa 3 tên rồi +N", () => {
  const r = C.steadyLayer({ ...base, sources: ["A", "B", "C", "D", "E"] });
  assert.match(r.svg, /A · B · C \+2/);
});

test("mở đầu: chia trang 5→3+2, 8→4+4, 10→4+3(+3 tin khác); thời lượng ≤ 10 s", () => {
  assert.deepEqual(C.paginateIntro(4).length, 1);
  assert.deepEqual(C.paginateIntro(5).map((p) => p.to - p.from), [3, 2]);
  assert.deepEqual(C.paginateIntro(7).map((p) => p.to - p.from), [4, 3]);
  assert.deepEqual(C.paginateIntro(8).map((p) => p.to - p.from), [4, 4]);
  const ten = C.paginateIntro(10);
  assert.deepEqual(ten.map((p) => p.to - p.from), [4, 3]);
  assert.equal(ten[1].more, 3);
  const titles = Array.from({ length: 8 }, (_, i) => `Tin số ${i + 1} ngắn gọn`);
  const r = C.introCards({ titles, date: "03/12/2026" });
  assert.deepEqual(r.errors, []);
  assert.equal(r.pages.length, 2);
  assert.equal(r.seconds, 9);
  assert.ok(r.seconds <= 10 && r.pages.every((p) => p.seconds >= 4));
  assert.match(r.pages[1].svg, /03\/12\/2026 · 2\/2/);
  assert.equal(C.introCards({ titles: titles.slice(0, 4), date: "03/12/2026" }).seconds, 4);
});

test("mở đầu (Designer chốt): mỗi tin ≤ 2 dòng 48/700, ≤ 70 ký tự; 4 tin/trang, hàng 132 px, thẻ 644 px", () => {
  const titles = ["Nga tấn công Ukraine bằng UAV và tên lửa, hạ tầng năng lượng bị đánh", "Triều Tiên: ông Kim Jong Un thăm Trung Quốc", "Ba Lan báo động an ninh biên giới Baltic", "NATO họp bàn nguy cơ lan rộng", "Iran dọa đánh hạ tầng năng lượng", "Hòa đàm Nga–Ukraine", "Israel: liên minh mới", "Ngắn"];
  assert.ok(titles.every((t) => [...t].length <= 70));
  const r = C.introCards({ titles, date: "03/12/2026" });
  assert.deepEqual(r.errors, [], JSON.stringify(r.errors));
  assert.equal(r.pages.length, 2);
  assert.ok(r.pages.every((p) => p.height === 644 && p.seconds === 4.5) && r.seconds === 9);
  const lines = (svg) => [...svg.matchAll(/font-size="48" font-weight="700" fill="#FFFFFF"[^>]*>([^<]+)</g)].map((m) => m[1]);
  for (const pg of r.pages) for (const ln of lines(pg.svg)) assert.ok(textWidth(ln, 48, 700) <= 1164, ln);
  assert.ok(lines(r.pages[0].svg).length > 4, "tin dài xuống 2 dòng");
  // một trang ≤ 4 tin: thẻ co theo số hàng 132
  assert.equal(C.introCards({ titles: titles.slice(0, 3), date: "03/12/2026" }).pages[0].height, 116 + 3 * 132);
});

test("mở đầu: > 70 ký tự hoặc > 2 dòng → E_INTRO_LINE_LONG (không cắt chữ); có ảnh nền thì giữ dòng gộp credit", () => {
  const credit = { time: "14:05", creditText: "Ảnh: A · CC0", label: C.MEDIA_LABEL.image };
  const long = C.introCards({ titles: ["Tiêu đề này dài hơn bảy mươi ký tự nên bị từ chối vì quá giới hạn của Designer chốt"], date: "03/12/2026", credit });
  assert.ok(codes(long).includes("E_INTRO_LINE_LONG"));
  assert.match(long.pages[0].svg, /ẢNH TƯ LIỆU/);
  assert.match(long.pages[0].svg, /fill-opacity="0.55"/);
  const wide = C.introCards({ titles: ["WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW"], date: "03/12/2026" });
  assert.ok(codes(wide).includes("E_INTRO_LINE_LONG"), "69 ký tự nhưng xuống 3 dòng ở 48/700");
});

test("thẻ kết: ≤ 4 nguồn đủ tên, từ 5 nguồn thì 3 tên + +N; chữ nhỏ nhất 48 px; 5 s", () => {
  assert.equal(C.outroSources(["A", "B", "C"]), "A · B · C");
  assert.equal(C.outroSources(["A", "B", "C", "D"]), "A · B · C +1");
  assert.equal(C.outroSources(["BBC News", "Al Jazeera", "VnExpress", "Reuters", "AP", "TASS", "Kyodo"]), "BBC News · Al Jazeera · VnExpress +4");
  const r = C.outroCard({ sources: ["BBC News", "Al Jazeera", "VnExpress", "Reuters"] });
  assert.deepEqual(r.errors, []);
  assert.equal(r.seconds, 5);
  const sizes = [...r.svg.matchAll(/font-size="(\d+)"/g)].map((m) => +m[1]);
  assert.ok(Math.min(...sizes) >= 48, sizes.join());
  const bad = C.outroCard({ sources: ["Một tên nguồn rất dài dòng văn tự không thể vừa một dòng chữ bốn mươi tám pixel được đâu"] });
  assert.ok(codes(bad).includes("E_OUTRO_LONG"));
});

test("đồ họa thay thế: chữ lớn ≤ 2 dòng, có nhãn ĐỒ HỌA MINH HỌA", () => {
  const r = C.graphicLayer({ ...base, creditText: "Đồ họa: OpenReup", subtitle: "Nga phóng thêm UAV" });
  assert.deepEqual(r.errors, []);
  assert.match(r.svg, /ĐỒ HỌA MINH HỌA/);
  assert.ok(codes(C.graphicLayer({ ...base, region: "Một khu vực có tên dài vô cùng dài dòng không thể vừa hai dòng ở cỡ chữ một trăm hai mươi tám pixel đâu" })).includes("E_GRAPHIC_LONG"));
});

test("rebalanceBlock: mọi cảnh 5–8 s khi có thể; gộp câu ngắn, tách câu dài ở ranh giới câu", () => {
  const seg = (d, ref = "v1") => ({ duration: d, topic_id: "t", section: "body", visual: { ref } });
  const g = rebalanceBlock([seg(2), seg(3), seg(2), seg(4), seg(3.5), seg(3.5), seg(7)]);
  for (const x of g) { const s = x.segs.reduce((a, b) => a + b.duration, 0); assert.ok(s >= 5 && s <= 8, `${s}`); }
  assert.equal(g.flatMap((x) => x.segs).length, 7, "không mất câu");
  const one = rebalanceBlock([seg(9)]);
  assert.equal(one.length, 1, "một câu >8 s không tách được: validateScenes báo E_PACING");
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
test("rasterize: lớp phủ SVG ra PNG 1920×1080 có kênh alpha", { skip: !hasFfmpeg }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pd-cards-"));
  try {
    const f = path.join(dir, "a.svg"), o = path.join(dir, "a.png");
    await writeFile(f, C.steadyLayer({ ...base, subtitle: "Nga" }).svg);
    assert.equal(spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", f, "-frames:v", "1", "-pix_fmt", "rgba", o]).status, 0);
    const png = await readFile(o);
    assert.equal(png.readUInt32BE(16), 1920);
    assert.equal(png.readUInt32BE(20), 1080);
    assert.equal(png[25], 6, "color type RGBA");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("rebalanceBlock: tách run quá dài, cảnh con cùng hình (việc không gộp khác hình do toScenes, xem video-scenes.test)", () => {
  const seg = (d, ref) => ({ duration: d, topic_id: "t", section: "body", visual: { ref } });
  const split = rebalanceBlock([seg(4, "a"), seg(4, "a"), seg(4, "a"), seg(4, "a")]);
  assert.equal(split.length, 2);
  for (const x of split) assert.equal(new Set(x.segs.map((s) => s.visual.ref)).size, 1);
});

test("thiếu nguồn/tiêu đề/trích dẫn/người nói → E_SOURCE_MISSING / E_FIELD; dòng đầu trích dài → E_QUOTE_HEADER_LONG", () => {
  assert.ok(codes(C.steadyLayer({ ...base, sources: [] })).includes("E_SOURCE_MISSING"));
  assert.ok(codes(C.steadyLayer({ ...base, sources: ["", "  "].filter(Boolean) })).includes("E_SOURCE_MISSING"));
  assert.ok(codes(C.titleLayer({ ...base, title: "  " })).includes("E_FIELD"));
  const q = { ...base, speaker: "Ông A", quote: "Một câu trích ngắn.", quoteSource: "Reuters", quoteTime: "10:00" };
  assert.deepEqual(codes(C.quoteLayer(q)), []);
  assert.ok(codes(C.quoteLayer({ ...q, quote: "" })).includes("E_FIELD"));
  assert.ok(codes(C.quoteLayer({ ...q, speaker: "" })).includes("E_FIELD"));
  assert.ok(codes(C.quoteLayer({ ...q, quoteSource: "" })).includes("E_FIELD"));
  assert.ok(codes(C.quoteLayer({ ...q, speaker: "Tổng thư ký Liên minh Châu Âu phụ trách chính sách đối ngoại và an ninh chung" })).includes("E_QUOTE_HEADER_LONG"));
});

test("trường thiếu trả mã lỗi, không ném TypeError: sources undefined/rỗng, region rỗng, tiêu đề mở đầu rỗng", () => {
  const { sources, ...noSrc } = base;
  assert.ok(codes(C.steadyLayer(noSrc)).includes("E_SOURCE_MISSING"));
  assert.ok(codes(C.steadyLayer({ ...base, region: "  " })).includes("E_FIELD"));
  assert.ok(codes(C.titleLayer({ ...base, title: "Tiêu đề", region: "" })).includes("E_FIELD"));
  assert.ok(codes(C.quoteLayer({ ...base, quote: "Câu.", speaker: "A", quoteSource: "B", sources: undefined })).includes("E_SOURCE_MISSING"));
  assert.ok(codes(C.outroCard({ sources: [] })).includes("E_SOURCE_MISSING"));
  assert.ok(codes(C.outroCard({ sources: undefined })).includes("E_SOURCE_MISSING"));
  assert.ok(codes(C.introCards({ titles: ["Tin một", "  "], date: "03/12/2026" })).includes("E_FIELD"));
});

test("thẻ mở đầu: ngắt dòng cân bằng (không dòng cuối một từ), titles rỗng báo lỗi, thông báo đúng", () => {
  const t = "Mỹ và Ukraine họp khẩn về kế hoạch hòa bình mới tại Geneva";
  const r = C.introCards({ titles: [t], date: "03/12/2026" });
  assert.deepEqual(r.errors, []);
  const lines = [...r.pages[0].svg.matchAll(/>([^<>]+)<\/text>/g)].map((m) => m[1]).filter((x) => t.includes(x.trim()) && x.trim().length > 3);
  if (lines.length >= 2) assert.ok(lines.at(-1).trim().split(/\s+/).length >= 2, `dòng cuối: ${lines.at(-1)}`);
  assert.equal(C.introCards({ titles: [], date: "03/12/2026" }).errors[0].code, "E_FIELD");
  const w = C.introCards({ titles: ["Siêu" + "a".repeat(80)], date: "03/12/2026" }).errors[0];
  assert.equal(w.code, "E_INTRO_LINE_LONG");
});

test("clearRatio: bản quét theo hộp cho đúng kết quả của bản quét từng điểm (hộp lẻ, chồng nhau, ngoài khung, alpha < 0,2)", () => {
  const ref = (boxes) => { const solid = boxes.filter((b) => b.a >= 0.2); let clear = 0, total = 0; for (let y = 2; y < C.H; y += 4) for (let x = 2; x < C.W; x += 4) { total++; if (!solid.some((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h)) clear++; } return clear / total; };
  let s = 12345; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let k = 0; k < 300; k++) {
    const boxes = Array.from({ length: Math.floor(rnd() * 6) }, () => ({ x: rnd() * 2200 - 150, y: rnd() * 1300 - 100, w: rnd() * 900, h: rnd() * 400, a: rnd() < 0.3 ? 0.1 : 0.2 + rnd() * 0.8 }));
    if (k % 7 === 0) boxes.push({ x: 96, y: 952, w: 532.9, h: 64, a: 1 }, { x: 0, y: 0, w: C.W, h: C.H, a: 0.2 }, { x: 4, y: 6, w: 8, h: 4, a: 1 }); // đúng biên lưới mẫu
    assert.equal(C.clearRatio(boxes), ref(boxes), JSON.stringify(boxes));
  }
});

test("N8: clearRatio chỉ tính che khi alpha ≥ 0,2; NaN/thiếu alpha không bị tính che (8 giá trị)", () => {
  const covered = (a) => C.clearRatio([{ x: 0, y: 0, w: 1920, h: 1080, a }]) < 0.5; // hộp phủ kín: che → tỉ lệ ảnh rõ ≈ 0
  const cases = [[0.2, true], [0.19, false], [0, false], [-1, false], [NaN, false], [undefined, false], ["0.5", true], [1, true]];
  for (const [a, want] of cases) assert.equal(covered(a), want, `a=${String(a)}`);
});
