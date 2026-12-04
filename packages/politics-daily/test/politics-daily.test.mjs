import assert from "node:assert/strict";
import { test } from "node:test";
import { assertCredit } from "../src/media/index.mjs";
import { checkLicense } from "../src/media/license.mjs";
import { chunkWords } from "../src/ass.mjs";
import { findVerbatimOverlap } from "../src/script.mjs";
import { matchTopics, parseRss } from "../src/sample/news.mjs";

const meta = (short, artist = "A", url = "https://x") => ({ LicenseShortName: { value: short }, Artist: { value: artist }, LicenseUrl: { value: url } });

test("license: nhận CC BY/SA, PD; từ chối NC/ND/fair use", () => {
  assert.equal(checkLicense(meta("CC BY-SA 4.0")).ok, true);
  assert.equal(checkLicense(meta("Public domain", "A", "")).licenseUrl, "https://creativecommons.org/publicdomain/mark/1.0/");
  for (const bad of ["CC BY-NC 4.0", "CC BY-ND 2.0", "Fair use", ""]) assert.equal(checkLicense(meta(bad)).ok, false, bad);
});

test("credit thiếu trường thì lỗi", () => {
  assert.throws(() => assertCredit({ file: "a.jpg", sourceUrl: "u", author: "Unknown", license: "CC BY 4.0", licenseUrl: "l" }));
  assert.doesNotThrow(() => assertCredit({ file: "a.jpg", sourceUrl: "u", author: "B", license: "CC BY 4.0", licenseUrl: "l" }));
});

test("phát hiện chuỗi 8 từ trùng nguồn", () => {
  assert.ok(findVerbatimOverlap("một hai ba bốn năm sáu bảy tám chín", ["x hai ba bốn năm sáu bảy tám chín y"]));
  assert.equal(findVerbatimOverlap("một hai ba bốn năm sáu bảy", ["một hai ba bốn năm sáu bảy tám"]), null);
});

test("chủ đề cần ≥2 nguồn độc lập", () => {
  const xml = (t) => `<rss><channel><item><title>${t}</title><link>https://a/1</link></item></channel></rss>`;
  const a = parseRss(xml("Rubio on Ukraine"), { id: "a", outlet: "A", lang: "en" });
  const b = parseRss(xml("Rubio at NATO Ukraine"), { id: "b", outlet: "B", lang: "en" });
  const topic = { id: "t", match: ["rubio"], mustMatch: ["ukraine"] };
  assert.throws(() => matchTopics(a, [topic]));
  assert.deepEqual(matchTopics([...a, ...b], [topic])[0].outlets, ["A", "B"]);
});

test("chia phụ đề theo cụm", () => assert.ok(chunkWords("a b c d e f g h i j k l m n", 7).every((c) => c.split(" ").length <= 7)));
