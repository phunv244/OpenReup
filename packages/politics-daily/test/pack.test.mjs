import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_OUT, DEFAULT_SRC } from "../src/pack/build.mjs";
import { parseFact, parseImages } from "../src/pack/parse-md.mjs";
import { imageBlockReason, imageCredit, renderFact, speakableFacts, validateTopic } from "../src/pack/rules.mjs";

const SHA = "3c4814af3ef7f412a914aa9169f5f1b0985c157b3eb99e813a2a047ee02aee9f";
const topics = readdirSync(DEFAULT_OUT).filter((f) => /^T\d\.json$/.test(f)).sort()
  .map((f) => JSON.parse(readFileSync(`${DEFAULT_OUT}/${f}`, "utf8")));
const byId = Object.fromEntries(topics.map((t) => [t.topic_id, t]));
const img = (t, id) => byId[t].images.find((i) => i.id === id);

test("đủ 4 chủ đề, hợp lệ, ghi source_sha256 đúng bản Research", () => {
  assert.deepEqual(topics.map((t) => t.topic_id), ["T1", "T2", "T3", "T4"]);
  for (const t of topics) {
    assert.equal(t.source_sha256, SHA);
    assert.deepEqual(validateTopic(t), []);
  }
  if (existsSync(DEFAULT_SRC)) assert.equal(createHash("sha256").update(readFileSync(DEFAULT_SRC)).digest("hex"), SHA, "file Research đã bị đổi");
});

test("(1) CẦN KIỂM luôn ẩn + gắn cờ unverified, không ra như sự thật", () => {
  const all = topics.flatMap((t) => t.facts);
  const unsure = all.filter((f) => f.status === "CAN_KIEM");
  assert.ok(unsure.length >= 6);
  for (const f of unsure) { assert.equal(f.unverified, true); assert.equal(f.speakable, false); assert.equal(renderFact(f), null); }
  for (const t of topics) assert.ok(speakableFacts(t).every((f) => f.status !== "CAN_KIEM"));
  // 57,8 tỷ euro (TASS) và radar Patriot (NYT) phải nằm trong nhóm ẩn.
  assert.ok(byId.T1.facts.find((f) => f.text.startsWith("57,8 tỷ")).unverified);
  assert.ok(byId.T3.facts.find((f) => f.text.startsWith("Radar Patriot")).unverified);
  // Dữ kiện không gắn nhãn mặc định là CẦN KIỂM; THEO_BEN luôn đọc kèm tên bên.
  const bare = parseFact("Một dữ kiện không có nhãn (BBC).");
  assert.equal(bare.status, "CAN_KIEM"); assert.equal(bare.speakable, false);
  const theo = parseFact("Con số X: **[THEO CENTCOM]** (VietnamPlus).");
  assert.match(renderFact(theo), /^Theo CENTCOM:/);
  // Nhãn mạnh nhất thắng: THEO + CẦN KIỂM → ẩn.
  assert.equal(parseFact("A: [THEO Meduza]. [CẦN KIỂM]: chưa đủ.").status, "CAN_KIEM");
  // Fixture sửa tay thành CAN_KIEM mà quên cờ → validator bắt.
  const bad = structuredClone(byId.T1); bad.facts.find((f) => f.status === "CAN_KIEM").speakable = true;
  assert.ok(validateTopic(bad).some((e) => /CAN_KIEM phải unverified/.test(e)));
});

test("(2) thương vong thiếu party → lỗi", () => {
  const cas = topics.flatMap((t) => t.facts).filter((f) => f.casualty);
  assert.ok(cas.length >= 5);
  for (const f of cas) assert.ok(f.party.trim(), f.text);
  const bad = structuredClone(byId.T3);
  bad.facts.find((f) => f.casualty).party = "";
  assert.ok(validateTopic(bad).some((e) => /thương vong thiếu party/.test(e)));
  assert.equal(parseFact("Có 5 người chết ở Kiev.").casualty, true);
});

test("(3) ảnh CC BY-SA (T3-4, T4-2) giữ license + attribution_text hiển thị", () => {
  for (const [t, id, author] of [["T3", "T3-4", "Zairon"], ["T4", "T4-2", "Coolcaesar"]]) {
    const i = img(t, id);
    assert.equal(i.license, "CC BY-SA 4.0");
    assert.equal(i.license_url, "https://creativecommons.org/licenses/by-sa/4.0");
    assert.equal(i.excluded, false);
    assert.equal(imageCredit(i), i.attribution_text);
    assert.ok(i.attribution_text.includes(author) && i.attribution_text.includes("CC BY-SA 4.0"));
  }
  const bad = structuredClone(byId.T3); bad.images.find((i) => i.id === "T3-4").attribution_text = "Ảnh: Zairon";
  assert.ok(validateTopic(bad).some((e) => /attribution_text/.test(e)));
});

test("(4) T1-5 Pistorius excluded=true kèm lý do; ảnh tư liệu có cờ is_archive", () => {
  const p = img("T1", "T1-5");
  assert.equal(p.excluded, true); assert.ok(p.exclude_reason);
  assert.equal(imageCredit(p), null);
  assert.equal(img("T1", "T1-1").is_archive, false); // ảnh sự kiện
  assert.equal(img("T1", "T1-4").is_archive, true);
  assert.deepEqual(topics.flatMap((t) => t.images).filter((i) => i.excluded).map((i) => i.id), ["T1-5"]);
});

test("(5) chặn ảnh domain/tác giả Reuters, AP, AFP, Getty, TTXVN", () => {
  const hosts = ["https://www.reuters.com/x.jpg", "https://static.reuters.com/a", "https://apnews.com/p", "https://i.ap.org/p", "https://www.afp.com/p",
    "https://media.gettyimages.com/p", "https://ttxvn.vn/p", "https://media.vnanet.vn/p"];
  for (const h of hosts) assert.ok(imageBlockReason({ page_url: "https://commons.wikimedia.org/wiki/File:x.jpg", file_url: h, author: "x" }), h);
  for (const a of ["Reuters/Jane", "Getty Images", "AFP", "Associated Press", "TTXVN"]) assert.ok(imageBlockReason({ page_url: "https://a.org", file_url: "https://b.org", author: a }), a);
  assert.equal(imageBlockReason({ page_url: "https://commons.wikimedia.org/wiki/File:x.jpg", file_url: "https://upload.wikimedia.org/x.jpg", author: "NASA" }), null);
  assert.equal(imageBlockReason({ page_url: "https://notreuters.com/a", file_url: "https://b.org", author: "X" }), null); // không khớp đuôi domain
  // Parser tự loại ảnh bị chặn; validator bắt ảnh bị chặn mà chưa excluded.
  const row = "| X-1 | Ảnh sự kiện: demo | [p](https://commons.wikimedia.org/wiki/File:a.jpg) | [file](https://www.gettyimages.com/a.jpg) | Getty Images | CC BY 4.0 ([link](https://creativecommons.org/licenses/by/4.0)) |";
  const [parsed] = parseImages(["| # | a | b | c | d | e |", "|---|---|---|---|---|---|", row]);
  assert.equal(parsed.excluded, true); assert.match(parsed.exclude_reason, /bị chặn/);
  const bad = structuredClone(byId.T2); Object.assign(bad.images[0], { file_url: "https://www.reuters.com/a.jpg", excluded: false });
  assert.ok(validateTopic(bad).some((e) => /bị chặn/.test(e)));
  assert.ok(topics.flatMap((t) => t.images).filter((i) => !i.excluded).every((i) => !imageBlockReason(i)));
});
