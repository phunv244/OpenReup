import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { DEFAULT_OUT, DEFAULT_SHA, DEFAULT_SRC, buildPack } from "../src/pack/build.mjs";
import { creditLines, voiceScript } from "../src/pack/export.mjs";
import { toJunoTopic, validateJuno } from "../src/pack/juno.mjs";
import { applyFactOverrides, applyQuoteOverrides, normalizeTimeVn, parseFact, parseImages, parsePack, parsePackDate, parseSources } from "../src/pack/parse-md.mjs";
import { imageBlockReason, imageCredit, isAllowedImageHost, isAttributed, renderFact, scrubNarrative, speakableFacts, validateTopic } from "../src/pack/rules.mjs";

const SHA = "3c4814af3ef7f412a914aa9169f5f1b0985c157b3eb99e813a2a047ee02aee9f";
const topics = readdirSync(DEFAULT_OUT).filter((f) => /^T\d\.audit\.json$/.test(f)).sort()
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
  assert.equal(parseFact("Có 5 người chết ở Kiev.").casualty_suspect, true);
});

test("(3) ảnh CC BY-SA (T3-4, T4-2) giữ license + attribution_text hiển thị", () => {
  // T3-4 giữ license/attribution_text nhưng bị loại theo R1 (không ghi công vì không hiển thị); T4-2 hiển thị.
  const z = img("T3", "T3-4");
  assert.equal(z.license, "CC BY-SA 4.0"); assert.ok(z.attribution_text.includes("Zairon")); assert.equal(z.excluded, true); assert.equal(imageCredit(z), null);
  for (const [t, id, author] of [["T4", "T4-2", "Coolcaesar"]]) {
    const i = img(t, id);
    assert.equal(i.license, "CC BY-SA 4.0");
    assert.equal(i.license_url, "https://creativecommons.org/licenses/by-sa/4.0");
    assert.equal(i.excluded, false);
    assert.equal(imageCredit(i), i.attribution_text);
    assert.ok(i.attribution_text.includes(author) && i.attribution_text.includes("CC BY-SA 4.0"));
  }
  const bad = structuredClone(byId.T4); bad.images.find((i) => i.id === "T4-2").attribution_text = "Ảnh: Coolcaesar";
  assert.ok(validateTopic(bad).some((e) => /attribution_text/.test(e)));
});

test("(4) T1-5 Pistorius excluded=true kèm lý do; ảnh tư liệu có cờ is_archive", () => {
  const p = img("T1", "T1-5");
  assert.equal(p.excluded, true); assert.ok(p.exclude_reason);
  assert.equal(imageCredit(p), null);
  assert.equal(img("T1", "T1-1").is_archive, false); // ảnh sự kiện
  assert.equal(img("T1", "T1-4").is_archive, true);
  assert.deepEqual(topics.flatMap((t) => t.images).filter((i) => i.excluded).map((i) => i.id), ["T1-5", "T3-2", "T3-3", "T3-4"]);
  assert.equal(JSON.parse(readFileSync(`${DEFAULT_OUT}/T1.json`, "utf8")).images.find((i) => i.image_id === "T1-5").excluded_reason, p.exclude_reason);
});

test("(5) chặn ảnh domain/tác giả Reuters, AP, AFP, Getty, TTXVN", () => {
  const hosts = ["https://www.reuters.com/x.jpg", "https://static.reuters.com/a", "https://apnews.com/p", "https://i.ap.org/p", "https://www.afp.com/p",
    "https://media.gettyimages.com/p", "https://ttxvn.vn/p", "https://media.vnanet.vn/p"];
  for (const h of hosts) assert.ok(imageBlockReason({ page_url: "https://commons.wikimedia.org/wiki/File:x.jpg", file_url: h, author: "x" }), h);
  for (const a of ["Reuters/Jane", "Getty Images", "AFP", "Associated Press", "TTXVN"]) assert.ok(imageBlockReason({ page_url: "https://a.org", file_url: "https://b.org", author: a }), a);
  assert.equal(imageBlockReason({ page_url: "https://commons.wikimedia.org/wiki/File:x.jpg", file_url: "https://upload.wikimedia.org/x.jpg", author: "NASA" }), null);
  assert.equal(imageBlockReason({ page_url: "https://notreuters.com/a", file_url: "https://b.org", author: "X" }), null); // không khớp đuôi domain
  // Parser KHÔNG tự loại ảnh bị chặn; validator báo lỗi (build fail) nếu ảnh bị chặn mà gói chưa excluded (F3).
  const row = "| X-1 | Ảnh sự kiện: demo | [p](https://commons.wikimedia.org/wiki/File:a.jpg) | [file](https://www.gettyimages.com/a.jpg) | Getty Images | CC BY 4.0 ([link](https://creativecommons.org/licenses/by/4.0)) |";
  const [parsed] = parseImages(["| # | a | b | c | d | e |", "|---|---|---|---|---|---|", row]);
  assert.equal(parsed.excluded, false); assert.match(imageBlockReason(parsed), /bị chặn|hãng/);
  const bad = structuredClone(byId.T2); Object.assign(bad.images[0], { file_url: "https://www.reuters.com/a.jpg", excluded: false });
  assert.ok(validateTopic(bad).some((e) => /bị chặn/.test(e)));
  assert.ok(topics.flatMap((t) => t.images).filter((i) => !i.excluded).every((i) => !imageBlockReason(i)));
});

const junoOf = (id) => JSON.parse(readFileSync(`${DEFAULT_OUT}/${id}.json`, "utf8"));
const LOW = (t) => JSON.stringify(t).toLowerCase();

test("(C1) 4 fixture khớp schema Juno; file Juno không chứa trường kiểm toán; ghi đúng bằng toJunoTopic", () => {
  for (const t of topics) {
    const j = junoOf(t.topic_id);
    assert.deepEqual(validateJuno(j), [], t.topic_id);
    assert.deepEqual(j, toJunoTopic(t));
    assert.ok(!/unverified|speakable|source_sha256|"raw"|"override"|status_inferred/.test(JSON.stringify(j)));
  }
  assert.ok(validateJuno({ ...junoOf("T1"), thua: 1 }).length, "additionalProperties:false phải bắt trường lạ");
  const bad = junoOf("T1"); delete bad.facts.find((f) => f.status === "MAU_THUAN").variants;
  assert.ok(validateJuno(bad).length, "MAU_THUAN thiếu variants phải lỗi");
  const mt = junoOf("T1").facts.filter((f) => f.status === "MAU_THUAN");
  assert.equal(mt.length, 2);
  assert.deepEqual(mt[0].casualty.killed, [9, 10]); assert.equal(mt[0].variants.length, 2);
});

test("(C2) ghi chú biên tập không lọt vào lời đọc; nằm ở read_note", () => {
  const f = parseFact("Văn bản là giả: [THEO Anh và Pháp]. Khi đọc, nên nói \"x\". Không được đọc như sự thật.");
  assert.equal(f.text, "Văn bản là giả."); assert.match(f.read_note, /Khi đọc.*Không được đọc/);
  for (const t of topics) for (const fact of t.facts) assert.doesNotMatch(renderFact(fact) ?? "", /Khi đọc|Không được đọc|Lưu ý cách đếm|\[/);
  assert.ok(byId.T3.facts[0].read_note.startsWith("Lưu ý cách đếm"));
  assert.doesNotMatch(voiceScript(byId.T1), /Khi đọc|Không được|\[THEO|\[XÁC/);
});

test("(C3) nhiều nhãn THEO giữ đủ mọi bên; T1 lưới điện nêu cả Ukraine và Bộ Quốc phòng Nga", () => {
  assert.equal(parseFact("Mất điện: [THEO Ukraine] (Ukrinform) và [THEO Bộ Quốc phòng Nga] (TASS).", ["Ukrinform", "TASS"]).party, "Ukraine và Bộ Quốc phòng Nga");
  const grid = byId.T1.facts.filter((f) => /lưới điện|trạm biến áp/.test(f.text));
  assert.ok(grid.some((f) => /Ukraine/.test(f.party) && /Bộ Quốc phòng Nga/.test(f.party)));
  assert.ok(grid.some((f) => f.party === "Bộ Quốc phòng Nga"));
  assert.ok(byId.T1.facts.some((f) => f.party === "Nga" && /hạ tầng năng lượng/.test(f.text)), "phía Nga tách thành dữ kiện riêng");
});

test("(C4) thương vong XAC_NHAN render kèm bên công bố, không phụ thuộc text", () => {
  const f = { text: "Nghệ sĩ A thiệt mạng", status: "XAC_NHAN", party: "BBC, Meduza", casualty: { killed: [1], injured: null, scope: "Kiev" } };
  assert.equal(renderFact(f), "Theo BBC, Meduza: Nghệ sĩ A thiệt mạng");
  for (const t of topics) for (const x of t.facts.filter((y) => y.casualty && y.status !== "CAN_KIEM")) assert.match(renderFact(x), /^(Theo |.*\(theo )/, x.text);
  const mau = byId.T1.facts.find((x) => x.status === "MAU_THUAN");
  assert.match(renderFact(mau), /10 người \(theo BBC, Meduza\); 9 người/);
});

test("(M1) summary/timeline/quotes không còn dữ kiện CẦN KIỂM hay nhãn thô; '20 người' vẫn ẩn", () => {
  for (const t of topics) {
    const narrative = JSON.stringify([t.summary, t.timeline_vn, t.quotes]).toLowerCase();
    assert.doesNotMatch(narrative, /\[(xác nhận|theo|mâu thuẫn|cần kiểm)/i, t.topic_id);
    for (const f of t.facts.filter((x) => x.status === "CAN_KIEM")) for (const h of f.hidden_terms) assert.ok(!narrative.includes(h.toLowerCase()), `${t.topic_id}: ${h}`);
    assert.ok(t.summary.length >= 3);
  }
  assert.ok(!LOW(junoOf("T1").summary).includes("ít nhất 20 người"));
  assert.ok(byId.T1.narrative_removed.some((r) => /20 người/.test(r.text)));
  assert.ok(!LOW(junoOf("T3").summary).includes("52 người"));
  assert.ok(!LOW(junoOf("T3").timeline).includes("radar"));
  assert.ok(!LOW(junoOf("T2")).includes("social design agency") || byId.T2.facts.find((f) => /Social Design/.test(f.text)).status === "CAN_KIEM");
  assert.ok(!LOW(junoOf("T2").timeline).includes("social design agency"));
});

test("(M2) overrides: thiếu decided_by/reason, khớp mơ hồ/không khớp/quá ngắn → lỗi; mọi override đều có tác giả", () => {
  const facts = [parseFact("Một dữ kiện đủ dài để khớp tiền tố (BBC): [XÁC NHẬN]."), parseFact("Một dữ kiện đủ dài khác nữa: [XÁC NHẬN].")];
  const ok = { topic: "T1", match: "Một dữ kiện đủ dài để khớp", decided_by: "PM", reason: "r", set: { party: "BBC" } };
  assert.equal(applyFactOverrides(facts, [ok], "T1")[0].party, "BBC");
  for (const bad of [{ ...ok, match: "không khớp dữ kiện nào cả đâu" }, { ...ok, match: "Một dữ kiện đủ dài" }, { ...ok, match: "Một dữ kiện" }, { ...ok, decided_by: "" }, { ...ok, reason: undefined }]) {
    assert.throws(() => applyFactOverrides(facts, [bad], "T1"), /Overrides không hợp lệ/);
  }
  const all = JSON.parse(readFileSync(new URL("../config/pack/overrides.json", import.meta.url), "utf8"));
  assert.ok(all.entries.length >= 15 && all.entries.every((e) => e.decided_by && e.reason && e.match.length >= 20));
  // override trỏ tới người nói/chủ đề không có → pack lỗi
  const md = "---\ndate: 2026-12-04\n---\n## CHỦ ĐỀ 1 — A\n\n**Dữ kiện chính:**\n- Một dữ kiện (BBC): [XÁC NHẬN].\n";
  assert.throws(() => parsePack(md, { sha256: "x", sourceFile: "x", overrides: { entries: [], speakers: { "T1|Ai đó": { party: "p", decided_by: "d", reason: "r" } } } }), /không khớp/);
  assert.equal(byId.T2.quotes.find((q) => /Galeotti/.test(q.speaker)).party, "Chuyên gia (bình luận trên The Spectator)");
  assert.equal(byId.T2.quotes.find((q) => /Galeotti/.test(q.speaker)).reported_by, "BBC");
  assert.ok(!/độc lập/.test(byId.T2.quotes.find((q) => /Galeotti/.test(q.speaker)).party));
});

test("(M4/m1) sha bắt buộc, so không phân biệt hoa/thường; năm của published_at lấy từ ngày của gói", () => {
  assert.equal(DEFAULT_SHA, SHA);
  if (existsSync(DEFAULT_SRC)) {
    const out = `${process.env.TMPDIR ?? "/tmp"}/pack-test-${process.pid}`;
    assert.equal(buildPack({ out, expectSha: ` ${SHA.toUpperCase()} ` }).sha256, SHA);
    assert.throws(() => buildPack({ out, expectSha: "abc" }), /sha256 lệch/);
    assert.throws(() => buildPack({ out, expectSha: "" }), /Thiếu sha256/);
    assert.ok(buildPack({ out }).topics.length === 4, "mặc định lấy sha trong config");
  }
  assert.deepEqual(parsePackDate("---\ndate: 2027-01-02\n---"), { y: 2027, m: 1, d: 2 });
  assert.throws(() => parsePackDate("không có ngày"), /front-matter/);
  const rows = ["| N | T | G | L |", "|---|---|---|---|", "| BBC — x | 1 | 31/12 23:00 | https://a.org/x |", "| TASS — y | 1 | 01/01 02:00 | https://a.org/y |"];
  const s = parseSources(rows, { y: 2027, m: 1, d: 2 });
  assert.equal(s[0].published_at, "2026-12-31T23:00:00Z"); assert.equal(s[1].published_at, "2027-01-01T02:00:00Z");
  assert.equal(normalizeTimeVn("04/12 14:39", { y: 2026, m: 12 }), "2026-12-04 14:39");
  for (const keep of ["02/2026", "06/2025", "12/11/2026", "Đêm 03–rạng sáng 04/12", "Tuần đến 29/11"]) assert.equal(normalizeTimeVn(keep, { y: 2026, m: 12 }), keep);
  for (const t of topics) for (const x of t.sources) assert.match(x.published_at, /^2026-12-0\dT\d\d:\d\d:00Z$/);
});

test("(E2E) T1: lệnh xuất ra Juno + lời đọc + dòng ghi công; CẦN KIỂM không có trong lời đọc", () => {
  const out = `${process.env.TMPDIR ?? "/tmp"}/pack-export-${process.pid}`;
  execFileSync("node", ["src/pack/export.mjs", "--topic", "T1", "--out", out], { cwd: new URL("..", import.meta.url).pathname });
  const voice = readFileSync(`${out}/T1.voice.txt`, "utf8");
  assert.doesNotMatch(voice, /57,8|300 tên lửa|ít nhất 20 người/i);
  assert.match(voice, /Theo Ukraine và Bộ Quốc phòng Nga:/);
  assert.deepEqual(validateJuno(JSON.parse(readFileSync(`${out}/T1.json`, "utf8"))), []);
  const credits = readFileSync(`${out}/T1.credits.txt`, "utf8");
  assert.match(credits, /T1-4: Ảnh tư liệu: nạp đạn/); assert.doesNotMatch(credits, /T1-5/);
  const sa = creditLines(byId.T4).find((l) => l.startsWith("T4-2:"));
  assert.match(sa, /Coolcaesar · CC BY-SA 4\.0/); assert.match(sa, /giữ cùng giấy phép/);
});

// ---------- N1–N5 (Review 0666658) ----------
const MD = existsSync(DEFAULT_SRC) ? readFileSync(DEFAULT_SRC, "utf8") : null;
const mdSection = (n) => MD.split(/^## CHỦ ĐỀ /m).find((x) => x.startsWith(`${n} `));

test("(N1) mỗi lời trích có reported_by khớp ngoặc nguồn của chính câu đó trong md", { skip: !MD }, () => {
  const want = [
    ["T1", "Các cuộc không kích dữ dội", "Ukrinform dẫn Die Welt"], ["T1", "Không quan trọng là cố ý", "BBC"],
    ["T1", "hạ tầng năng lượng phục vụ", "TASS"], ["T1", "cơ sở hậu cần", "TASS"],
    ["T2", "Đây dĩ nhiên là đồ giả", "BBC"], ["T2", "giả mạo thô thiển", "Meduza; TASS dẫn AFP"],
    ["T2", "chủ nghĩa sô vanh", "BBC"], ["T2", "hành động cụ thể", "TASS"], ["T4", "dấu hiệu cảnh báo", "BBC"],
  ];
  for (const [t, frag, via] of want) {
    const qs = byId[t].quotes.filter((q) => q.text.includes(frag));
    assert.equal(qs.length, 1, `${t} ${frag}`); assert.equal(qs[0].reported_by, via, `${t} ${frag}`);
    // đối chiếu md: ngoặc đầu tiên sau lời trích trong md phải chứa đúng nguồn này
    const full = mdSection(t.slice(1)); const sec = full.slice(full.indexOf("Phát ngôn các bên")); const at = sec.indexOf(`"${qs[0].text}`) >= 0 ? sec.indexOf(`"${qs[0].text}`) : sec.indexOf(qs[0].text);
    assert.ok(at >= 0, `${t} ${frag} có trong md`);
    assert.ok(sec.slice(at).match(/\((?:Nguồn: )?([^()"]+?)\.?\)/)[1].includes(via.split(";")[0].split(" dẫn")[0]), `${t} ${frag} khớp ngoặc md`);
  }
  assert.equal(byId.T2.quotes.find((q) => /giả mạo thô thiển/.test(q.text)).speaker, "Bộ Ngoại giao Pháp");
  assert.equal(byId.T2.quotes.find((q) => /đồ giả trắng trợn/.test(q.text)).speaker, "Élysée");
  for (const t of topics) for (const q of t.quotes) assert.ok(q.reported_by, `${t.topic_id} ${q.speaker}: thiếu nguồn lời trích`);
  const qs = [{ speaker: "A", text: "một lời trích dài", party: "p" }, { speaker: "B", text: "lời khác dài", party: "p" }];
  assert.throws(() => applyQuoteOverrides(qs, [{ topic: "T1", match: "không khớp lời nào", decided_by: "d", reason: "r", set: { party: "x" } }], "T1"), /khớp 0/);
  assert.throws(() => applyQuoteOverrides(qs, [{ topic: "T1", match: "lời trích dài", set: { party: "x" } }], "T1"), /thiếu decided_by/);
});

test("(N2) tiêu đề không chứa hidden_terms của dữ kiện CẦN KIỂM; T3 bỏ cụm radar Patriot; override có người quyết", () => {
  for (const t of topics) {
    const terms = t.facts.filter((f) => f.status === "CAN_KIEM").flatMap((f) => f.hidden_terms ?? []);
    assert.ok(terms.every((h) => !t.title.toLowerCase().includes(h.toLowerCase())), `${t.topic_id}: ${t.title}`);
    assert.ok(terms.every((h) => !junoOf(t.topic_id).title.toLowerCase().includes(h.toLowerCase())), `${t.topic_id} title Juno`);
  }
  assert.doesNotMatch(byId.T3.title, /radar|Patriot/i);
  assert.match(byId.T3.title_original, /radar Patriot/);
  assert.match(byId.T3.title_override.decided_by, /^Juno duyệt 05\/12 03:45 theo gói Research 3c4814af$/);
  assert.equal(byId.T3.title, "Eo biển Hormuz sau 9 tháng chiến tranh Mỹ–Iran: khoảng 150 vụ tấn công nhằm vào tàu, Mỹ phong tỏa");
  assert.doesNotMatch(voiceScript(byId.T3), /radar|Patriot/i);
  const bad = structuredClone(byId.T3); bad.title = byId.T3.title_original;
  assert.ok(validateTopic(bad).some((e) => /tiêu đề chứa dữ kiện CAN_KIEM/.test(e)));
});

test("(N3) isAttributed theo tên bên/nguồn, không theo động từ; thương vong trong timeline kèm bên", () => {
  assert.equal(isAttributed("Còi báo động đã tắt; ít nhất 5 người chết.", ["BBC"]), false);
  assert.equal(isAttributed("Các nguồn nói 5 người chết.", ["BBC"]), false);
  assert.equal(isAttributed("Ít nhất 5 người chết (theo BBC).", []), true);
  assert.equal(isAttributed("BBC đưa tin 5 người chết.", ["BBC"]), true);
  assert.equal(isAttributed("Tin từ APPLE: 5 người chết.", ["AP"]), false);
  const row = byId.T1.timeline_vn.find((r) => /còi báo động/.test(r.event));
  assert.match(row.event, /ít nhất 5 người chết \(theo BBC, Meduza/);
  assert.match(row.event, /Klitschko nói có 31 người bị thương[^.]*\(theo /);
  const bad = structuredClone(byId.T1); bad.timeline_vn[0].event = "Còi báo động đã tắt; ít nhất 5 người chết.";
  assert.ok(validateTopic(bad).some((e) => /thương vong không kèm bên/.test(e)));
});

test("(N4) summary T1 nêu bên cho từng con số, không còn 'các nguồn đưa con số khác nhau'", () => {
  const s = byId.T1.summary.join(" ");
  assert.doesNotMatch(s, /các nguồn đưa con số khác nhau/);
  assert.match(s, /10 theo BBC và Meduza/); assert.match(s, /9 theo Tuổi Trẻ dẫn Kyiv Independent/);
  assert.match(s, /25 theo BBC/); assert.match(s, /24 theo Tuổi Trẻ dẫn AFP/);
  assert.doesNotMatch(s, /ít nhất 20 người/);
  for (const t of topics) for (const item of t.summary) for (const sent of item.split(/(?<=[.!?])\s+/)) {
    if (/thiệt mạng|người chết|bị thương|thủy thủ/.test(sent)) assert.ok(isAttributed(sent, t.sources.map((x) => x.outlet)), `${t.topic_id}: ${sent}`);
  }
  assert.match(byId.T3.summary[0], /Cũng theo Al Jazeera dẫn IMO, ít nhất 26 thủy thủ/);
  const k = byId.T1.facts.find((f) => f.status === "MAU_THUAN" && /Kiev ngày 2\/12/.test(f.text));
  assert.deepEqual(k.casualty.injured, [59]);
});

test("(N5) bỏ nhãn [THEO <bên>] thì thay bằng '(theo <bên>)', không mất bên công bố", () => {
  const topic = {
    sources: [{ outlet: "Meduza" }], facts: [], quotes: [],
    summary: ["Tấn công Obolon: 5 người chết [THEO số liệu Ukraine, Meduza tổng hợp]."],
    timeline_vn: [{ time_vn: "01/12", event: "Tấn công: 5 người chết [THEO số liệu Ukraine, Meduza tổng hợp]. Câu khác theo Meduza: 3 người [THEO Meduza].", source_refs: ["Meduza"] }],
  };
  const r = scrubNarrative(topic);
  assert.equal(r.summary[0], "Tấn công Obolon: 5 người chết (theo số liệu Ukraine, Meduza tổng hợp).");
  assert.match(r.timeline_vn[0].event, /5 người chết \(theo số liệu Ukraine, Meduza tổng hợp\)\./);
  assert.doesNotMatch(r.timeline_vn[0].event, /\(theo Meduza\)/, "câu đã có 'theo Meduza' thì không lặp");
  assert.match(byId.T1.timeline_vn.find((x) => x.time_vn.startsWith("2026-12-01")).event, /\(theo số liệu Ukraine, Meduza tổng hợp\)/);
});

test("(N6) party thương vong T3: thủy thủ chỉ Al Jazeera/IMO; 150 vụ tách riêng", () => {
  const sailors = byId.T3.facts.find((f) => /26 thủy thủ/.test(f.text));
  assert.equal(sailors.party, "Al Jazeera dẫn IMO"); assert.deepEqual(sailors.casualty.killed, [26]);
  const attacks = byId.T3.facts.find((f) => /150 vụ/.test(f.text));
  assert.ok(!attacks.casualty && /VietnamPlus dẫn Anadolu/.test(attacks.party));
  assert.match(renderFact(sailors), /^Theo Al Jazeera dẫn IMO: 26 thủy thủ/);
});

// ---------- F1–F4, R1, decided_by (Tester FAIL 1189a56) ----------
test("(R1) T3: chỉ giữ T3-1; T3-2/3/4 excluded kèm excluded_reason, có người quyết; override ảnh sai → lỗi", () => {
  assert.deepEqual(byId.T3.images.filter((i) => !i.excluded).map((i) => i.id), ["T3-1"]);
  for (const id of ["T3-2", "T3-3", "T3-4"]) {
    const i = img("T3", id);
    assert.equal(i.excluded, true); assert.ok(i.exclude_reason); assert.match(i.override.decided_by, /Juno/);
    assert.equal(junoOf("T3").images.find((x) => x.image_id === id).excluded, true);
    assert.ok(junoOf("T3").images.find((x) => x.image_id === id).excluded_reason);
  }
  const md = "---\ndate: 2026-12-04\n---\n## CHỦ ĐỀ 1 — A\n\n**Ảnh:**\n| # | a | b | c | d | e |\n|---|---|---|---|---|---|\n| T1-1 | c | [p](https://commons.wikimedia.org/wiki/File:a.jpg) | [f](https://upload.wikimedia.org/a.jpg) | X | CC BY 4.0 |\n";
  const run = (images) => parsePack(md, { sha256: "x", sourceFile: "x", overrides: { images } });
  assert.throws(() => run([{ id: "T1-9", exclude_reason: "r", decided_by: "d", reason: "r" }]), /không tồn tại/);
  assert.throws(() => run([{ id: "T1-1", exclude_reason: "r", reason: "r" }]), /thiếu/);
  assert.equal(run([{ id: "T1-1", exclude_reason: "r", decided_by: "d", reason: "r" }])[0].images[0].excluded, true);
});

test("(decided_by) 22 override Juno duyệt ghi đúng người duyệt, không còn 'chờ … xác nhận'", () => {
  const all = JSON.parse(readFileSync(new URL("../config/pack/overrides.json", import.meta.url), "utf8"));
  const J = "Juno duyệt 05/12 03:45 theo gói Research 3c4814af";
  const items = [...all.entries, ...Object.values(all.speakers), ...all.quotes];
  assert.equal(items.length, 22);
  assert.ok(items.every((e) => e.decided_by === J));
  assert.doesNotMatch(JSON.stringify(all), /chờ (Research Lead|Juno)/);
});

test("(F1) credits/chú thích ảnh qua hidden_terms: không lọt radar/Patriot/MQ-9; validator báo lỗi ảnh chưa loại", () => {
  for (const t of topics) {
    const terms = t.facts.filter((f) => f.status === "CAN_KIEM").flatMap((f) => f.hidden_terms ?? []);
    const credits = creditLines(t).join("\n").toLowerCase();
    assert.ok(terms.every((h) => !credits.includes(h.toLowerCase())), `${t.topic_id} credits chứa từ ẩn`);
    assert.ok(t.images.filter((i) => !i.excluded).every((i) => !terms.some((h) => `${i.caption} ${i.attribution_text}`.toLowerCase().includes(h.toLowerCase()))));
  }
  const bad = structuredClone(byId.T3); Object.assign(bad.images.find((i) => i.id === "T3-2"), { excluded: false, exclude_reason: null });
  assert.ok(validateTopic(bad).some((e) => /chú thích\/ghi công chứa dữ kiện CAN_KIEM/.test(e)));
  assert.ok(!creditLines(bad).some((l) => /radar|Patriot/i.test(l))); // bộ xuất cũng lọc
});

test("(F2) override speakers thiếu decided_by/reason/party → lỗi build", () => {
  const md = "---\ndate: 2026-12-04\n---\n## CHỦ ĐỀ 1 — A\n\n**Dữ kiện chính:**\n- Một dữ kiện (BBC): [XÁC NHẬN].\n";
  const full = { party: "p", decided_by: "d", reason: "r" };
  for (const miss of ["decided_by", "reason", "party"]) {
    const v = { ...full, [miss]: undefined };
    assert.throws(() => parsePack(md, { sha256: "x", sourceFile: "x", overrides: { speakers: { "T1|Ai đó": v } } }), /thiếu/, miss);
  }
});

test("(F3) chặn tác giả dạng chứa chuỗi: 'Reuters/Jane Doe', 'Getty Images', 'AP Photo/X'; ảnh bị chặn mà chưa excluded → build lỗi", () => {
  const ok = { page_url: "https://commons.wikimedia.org/wiki/File:x.jpg", file_url: "https://upload.wikimedia.org/x.jpg" };
  for (const a of ["Reuters/Jane Doe", "Getty Images", "Getty Images/Jane", "AP Photo/Jane", "John Smith / AP", "AFP/Jane", "Jane (TTXVN)", "Associated Press"]) {
    assert.ok(imageBlockReason({ ...ok, author: a }), a);
  }
  for (const a of ["Capt. William Leasure", "Zairon", "Apple Daily", "NASA"]) assert.equal(imageBlockReason({ ...ok, author: a }), null, a);
  const bad = structuredClone(byId.T4); Object.assign(bad.images.find((i) => !i.excluded), { author: "Reuters/Jane Doe" });
  assert.ok(validateTopic(bad).some((e) => /bị chặn/.test(e)));
});

test("(F4) file_url/page_url ảnh phải thuộc wikimedia.org/wikipedia.org", () => {
  for (const key of ["file_url", "page_url"]) {
    const bad = structuredClone(byId.T4); bad.images.find((i) => !i.excluded)[key] = "https://example.com/a.jpg";
    assert.ok(validateTopic(bad).some((e) => new RegExp(`${key} không thuộc wikimedia`).test(e)), key);
  }
  const good = structuredClone(byId.T4); good.images.find((i) => !i.excluded).page_url = "https://en.wikipedia.org/wiki/File:x.jpg";
  assert.ok(!validateTopic(good).some((e) => /không thuộc wikimedia/.test(e)));
  const bad2 = structuredClone(byId.T4); bad2.images.find((i) => !i.excluded).file_url = "https://evilwikimedia.org/a.jpg";
  assert.ok(validateTopic(bad2).some((e) => /không thuộc wikimedia/.test(e)));
  assert.ok(topics.flatMap((t) => t.images).filter((i) => !i.excluded).every((i) => isAllowedImageHost(i.file_url) && isAllowedImageHost(i.page_url)));
});
