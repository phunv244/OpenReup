import test from "node:test";
import assert from "node:assert/strict";
import { chunkSubtitlePhrases } from "../src/video/subtitle-phrase.mjs";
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

/** Snapshot đầu ra chunkSubtitle (D9) lấy từ commit 589a319; overlay-plan.mjs không đổi so với 589a319. */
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
