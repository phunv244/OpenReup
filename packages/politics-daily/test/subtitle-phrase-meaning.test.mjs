import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chunkSubtitlePhrases, gapCost } from "../src/video/subtitle-phrase.mjs";
import { SUBTITLE_MAX_W, chunkSubtitle, subtitleWidth } from "../src/video/overlay-plan.mjs";

const fits = (parts) => parts.every((p) => subtitleWidth(p) <= SUBTITLE_MAX_W);

test("chunkSubtitlePhrases: 'London và Paris bác bỏ, gọi đây là đồ giả;' ở cùng một khung, không dừng giữa mệnh đề", () => {
  const parts = chunkSubtitlePhrases("London và Paris bác bỏ, gọi đây là đồ giả; BBC cũng nhận định như vậy.");
  assert.deepEqual(parts, ["London và Paris bác bỏ, gọi đây là đồ giả;", "BBC cũng nhận định như vậy."]);
});

test("chunkSubtitlePhrases: ngày/tháng đọc bằng chữ không bị ngắt ('ngày | hai mươi mốt', 'hai | tháng')", () => {
  const text = "New York Times dẫn hai quan chức Mỹ giấu tên nói một radar Patriot ở Bahrain bị phá hủy trong đòn tập kích khoảng ngày hai mươi mốt tháng mười một.";
  const parts = chunkSubtitlePhrases(text);
  assert.ok(fits(parts));
  assert.equal(parts.join(" "), text);
  for (const p of parts) { assert.doesNotMatch(p, /ngày$/); assert.doesNotMatch(p, /^(mươi|mốt|tháng)\b/); }
  assert.ok(parts.some((p) => p.includes("giấu tên")), "từ ghép 'giấu tên' giữ liền");
  assert.ok(parts.some((p) => p.includes("ngày hai mươi mốt tháng mười một")), "cụm ngày tháng giữ liền");
});

test("chunkSubtitlePhrases: không để mảnh một từ lẻ ('Ukrenergo' đứng riêng) khi có cách chia khác", () => {
  const parts = chunkSubtitlePhrases("Đêm ba rạng sáng bốn tháng mười hai, Ukrenergo của Ukraine báo mất điện ở một số khu vực; Bộ Quốc phòng Nga nói đã đánh các trạm biến áp.");
  assert.ok(fits(parts));
  assert.ok(parts.every((p) => p.split(" ").length > 1), JSON.stringify(parts));
});

test("chunkSubtitlePhrases: câu ngắn giữ nguyên một khung; mọi mảnh ghép lại đúng chữ gốc", () => {
  assert.deepEqual(chunkSubtitlePhrases("Đức triệu tập đại sứ Nga."), ["Đức triệu tập đại sứ Nga."]);
  assert.deepEqual(chunkSubtitlePhrases("   "), []);
  const long = "Theo Tổ chức Hàng hải Quốc tế, đến ngày hai tháng mười hai có ít nhất một trăm năm mươi vụ tấn công tàu thuyền, ít nhất hai mươi sáu thủy thủ thiệt mạng.";
  assert.equal(chunkSubtitlePhrases(long).join(" "), long);
});

/** Snapshot đầu ra chunkSubtitle (D9) lấy từ commit 589a319; chỉ chunkSubtitle và planOverlays không đổi hành vi so với 589a319 (sceneCues có thêm đường minCueSec chỉ dành cho Canvas). */
const D9_SNAPSHOT = [
 [
  "London và Paris bác bỏ, gọi đây là đồ giả; BBC cũng nhận định như vậy.",
  [
   "London và Paris bác bỏ, gọi đây là đồ",
   "giả; BBC cũng nhận định như vậy."
  ]
 ],
 [
  "Ukrenergo của Ukraine báo mất điện ở một số khu vực; Bộ Quốc phòng Nga nói đã đánh các mục tiêu quân sự trên lãnh thổ nước này trong đêm qua.",
  [
   "Ukrenergo của Ukraine báo mất điện ở",
   "một số khu vực; Bộ Quốc phòng Nga nói",
   "đã đánh các mục tiêu quân sự trên lãnh",
   "thổ nước này trong đêm qua."
  ]
 ],
 [
  "Mỹ cấm giao hàng của Nvidia sang Trung Quốc từ tháng sau theo lệnh mới của Bộ Thương mại Mỹ, ông nói với phóng viên.",
  [
   "Mỹ cấm giao hàng của Nvidia sang Trung",
   "Quốc từ tháng sau theo lệnh mới của Bộ",
   "Thương mại Mỹ, ông nói với phóng viên."
  ]
 ]
];

test("chunkSubtitle của D9 không đổi so với snapshot 589a319", () => {
  for (const [text, expected] of D9_SNAPSHOT) assert.deepEqual(chunkSubtitle(text), expected, text);
});

test("chunkSubtitlePhrases: 'giao hàng' liền nhau; không ngắt ngay sau giới từ hay giữa 'nói | với'", () => {
  const a = chunkSubtitlePhrases("Mỹ cấm giao hàng của Nvidia sang Trung Quốc từ tháng sau theo lệnh mới của Bộ Thương mại Mỹ.");
  assert.ok(a.some((p) => p.includes("giao hàng")));
  const b = chunkSubtitlePhrases("Ukrenergo của Ukraine báo mất điện ở một số khu vực; Bộ Quốc phòng Nga nói đã đánh các mục tiêu.");
  for (const p of b) assert.doesNotMatch(p, /(?<![\p{L}\p{N}])(ở|của|với|để)$/u);
  const c = chunkSubtitlePhrases("Ông nói với phóng viên rằng Moskva sẽ không đàm phán khi quân đội Ukraine còn tấn công vào lãnh thổ Nga.");
  for (const p of c) assert.doesNotMatch(p, /nói$/);
});

test("N6: 'cho biết' không đứng cuối mảnh khi sau nó là 'với/rằng/về' (SAY_VERBS khớp từ cuối của cụm hai từ)", () => {
  const p = chunkSubtitlePhrases("Bộ trưởng Quốc phòng Mỹ cho biết với phóng viên rằng quân đội sẽ rút khỏi khu vực trong vòng một tháng tới");
  for (const x of p) assert.doesNotMatch(x, /cho biết$/, JSON.stringify(p));
  assert.ok(p.some((x) => x.includes("cho biết với")), JSON.stringify(p));
});

test("N5: regex kiểm 'ở/để' cuối mảnh phải dùng ranh giới Unicode — \\b không bao giờ khớp chữ có dấu", () => {
  assert.equal(/\b(ở|để)$/.test("khu vực ở"), false); // bằng chứng \b hỏng
  assert.equal(/(?<![\p{L}\p{N}])(ở|để)$/u.test("khu vực ở"), true);
  assert.equal(/(?<![\p{L}\p{N}])(ở|để)$/u.test("khu vực mở"), false);
});

// T2+F6 (v2.5): đo trên toàn bộ ranh giới giữa các mảnh, không chỉ kiểm cuối mảnh.
const boundaries = (parts) => parts.slice(1).map((p, k) => `${parts[k].split(" ").slice(-2).join(" ")} | ${p.split(" ").slice(0, 2).join(" ")}`);
const longPad = "Thông tấn xã nhà nước cùng nhiều hãng tin quốc tế đã đưa tin về diễn biến mới nhất tại khu vực này trong tuần qua và";

test("T2: 'có | mọi' và 'nói | có mọi' không bao giờ là ranh giới mảnh (câu thật s03#4 và câu dài chứa nó)", () => {
  const s = "Ngoại trưởng Nga Láp-rốp nói có mọi lý do để tin văn bản là thật.";
  const variants = [s, `${longPad} ${s}`, `${s} ${longPad} nhiều bên chưa lên tiếng.`, `Ông Láp-rốp ${s.replace("Ngoại trưởng Nga Láp-rốp ", "")} ${longPad}`];
  for (const t of variants) {
    const parts = chunkSubtitlePhrases(t);
    assert.equal(parts.join(" "), t);
    assert.ok(fits(parts));
    for (const p of parts) { assert.doesNotMatch(p, /(^|\s)có$/u, JSON.stringify(parts)); assert.doesNotMatch(p, /(^|\s)nói$/u, JSON.stringify(parts)); }
    assert.ok(boundaries(parts).every((b) => !/nói có \| mọi|có \| mọi|nói \| có/.test(b)), JSON.stringify(parts));
  }
});

test("T2: 'có' trước từ chỉ lượng khác ('có nhiều', 'có các') cũng bị giữ liền", () => {
  for (const q of ["nhiều", "các", "những", "vài"]) {
    const t = `${longPad} nói có ${q} nước đã phản đối kế hoạch này vì lo ngại cho an ninh chung của khu vực`;
    for (const p of chunkSubtitlePhrases(t)) assert.doesNotMatch(p, /(^|\s)(có|nói)$/u, p);
  }
});

test("T2: 'công bố', 'thương thuyền', 'công khai', 'thương lượng' không bị ngắt giữa từ ghép", () => {
  const pairs = ["công bố", "thương thuyền", "công khai", "thương lượng"];
  for (const w of pairs) {
    const [x, y] = w.split(" ");
    for (const lead of ["Điện Kremlin sẽ", "Các bên đã", "Hải quân cho biết nhiều"]) {
      const t = `${longPad} ${lead} ${w} chi tiết thỏa thuận vào cuối tuần sau khi các bên hoàn tất vòng đàm phán căng thẳng kéo dài.`;
      const parts = chunkSubtitlePhrases(t);
      assert.equal(parts.join(" "), t);
      assert.ok(boundaries(parts).every((b) => !b.endsWith(`${x} | ${y}`) && !new RegExp(`${x} \\| ${y}`).test(b)), `${w}: ${JSON.stringify(parts)}`);
      for (const p of parts) assert.doesNotMatch(p, new RegExp(`(^|\\s)${x}$`, "u"), JSON.stringify(parts));
    }
  }
});

test("T2: câu thật s02#6 'công bố' giữ liền", () => {
  const parts = chunkSubtitlePhrases(`${longPad} Đức triệu tập đại sứ Nga và công bố gửi thêm tên lửa I-rít Tê.`);
  for (const p of parts) assert.doesNotMatch(p, /(^|\s)công$/u);
});

test("T2: lưới 280 câu (5 mở đầu × 14 cụm × 4 đuôi) không có ranh giới cấm; bản 42087f8 sai 43 câu trong lưới này", () => {
  const pads = ["Thông tấn xã nhà nước cùng nhiều hãng tin quốc tế", "Bộ Ngoại giao nước này hôm qua", "Hải quân Hy Lạp và Thổ Nhĩ Kỳ", "Tổng thống Mỹ Donald Trump", "Văn phòng thủ tướng Anh đã"];
  const mids = ["sẽ công bố", "sẽ công bố kết quả", "đã công bố", "sẽ công bố danh sách", "cho biết sẽ công bố", "các tàu thương thuyền", "nhiều tàu thương thuyền", "hai tàu thương thuyền", "tàu thương thuyền nước ngoài", "đoàn tàu thương thuyền", "nói có mọi lý do", "ông nói có mọi lý do", "nói có nhiều lý do", "nói có các lý do"];
  const tails = ["vào cuối tuần này theo kế hoạch đã thống nhất", "trong khu vực eo biển hẹp", "sau cuộc họp kéo dài nhiều giờ", "để tin văn bản là thật"];
  const banned = /(công \| bố|thương \| thuyền|có \| (mọi|nhiều|các)|nói \| có (mọi|nhiều|các))/;
  let checked = 0;
  for (const p of pads) for (const m of mids) for (const t of tails) {
    const s = `${p} ${m} ${t}.`, parts = chunkSubtitlePhrases(s);
    assert.equal(parts.join(" "), s);
    assert.ok(fits(parts));
    for (const b of boundaries(parts)) assert.doesNotMatch(b, banned, JSON.stringify(parts));
    checked++;
  }
  assert.equal(checked, 280);
});

// M1: "X | có <lượng từ>" chỉ bị phạt điểm, không cấm cứng — cấm cứng làm cụm "…tháng mười hai có ít nhất một trăm…" hết chỗ ngắt hợp lệ và ngắt giữa số.
const MID_NUMBER = /\b(hai|ba|bốn|năm|sáu|bảy|tám|chín|mười|một|trăm|nghìn|ít nhất một) \| (mươi|mốt|trăm|nghìn|mười|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|tư|lăm)\b/;
const hasForbiddenGap = (text, parts) => {
  const words = text.split(" ");
  let k = 0;
  for (let i = 0; i < parts.length - 1; i++) {
    k += parts[i].split(" ").length;
    if (gapCost(words, k - 1) === Infinity) return true;
  }
  return false;
};
const here = dirname(fileURLToPath(import.meta.url));
const v25 = JSON.parse(readFileSync(join(here, "fixtures/v25-sentences.json"), "utf8")).map((x) => x.text);
const v22Path = join(here, "fixtures/kich-ban-v22-narration.json");

test("M1: câu thật v2.5 không có ranh giới bị cấm (gapCost = Infinity) và không ngắt giữa số đọc bằng chữ", () => {
  for (const t of v25) {
    const parts = chunkSubtitlePhrases(t);
    assert.equal(parts.join(" "), t);
    assert.equal(hasForbiddenGap(t, parts), false, JSON.stringify(parts));
    assert.doesNotMatch(parts.join(" | "), MID_NUMBER, JSON.stringify(parts));
  }
});

test("M1: câu thật kịch bản v2.2 không có ranh giới bị cấm và không ngắt giữa số", () => {
  for (const t of JSON.parse(readFileSync(v22Path, "utf8"))) {
    const parts = chunkSubtitlePhrases(t);
    assert.equal(hasForbiddenGap(t, parts), false, JSON.stringify(parts));
    assert.doesNotMatch(parts.join(" | "), MID_NUMBER, JSON.stringify(parts));
  }
});

test("M1: lưới 'có ít nhất/hơn/khoảng/gần/tới' + số: 0 lần ngắt giữa số, 0 ranh giới bị cấm", () => {
  const leads = ["Theo Tổ chức Hàng hải Quốc tế, đến ngày hai tháng mười hai", "Bộ Quốc phòng Nga cho biết trong tuần qua", "Ông nói rằng tính đến tháng mười một năm nay"];
  const quant = ["ít nhất", "hơn", "khoảng", "gần", "tới"];
  const nums = ["một trăm năm mươi vụ tấn công tàu thuyền", "hai mươi sáu thủy thủ thiệt mạng", "ba nghìn hai trăm binh sĩ"];
  let n = 0;
  for (const l of leads) for (const q of quant) for (const m of nums) {
    const t = `${l} có ${q} ${m}, theo số liệu mới nhất.`;
    const parts = chunkSubtitlePhrases(t);
    assert.ok(fits(parts));
    assert.equal(hasForbiddenGap(t, parts), false, JSON.stringify(parts));
    assert.doesNotMatch(parts.join(" | "), MID_NUMBER, JSON.stringify(parts));
    n++;
  }
  assert.equal(n, 45);
});
