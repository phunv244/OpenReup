import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { loadApprovedBrief } from "../src/adapter/research-brief.mjs";
import { buildCreditText, buildSourcesLine, formatUpdatedVN, graphicVisual, toScriptVisual } from "../src/script/format.mjs";
import { buildScript } from "../src/script/build.mjs";
import { DISPUTED_MAX_WORDS, applyWordBudget, assignVisuals, disputedChunks, pickShortCut, dropCopied, dropCopiedShort, speechUnits, splitForSpeech, splitWords, topicItems } from "../src/script/template.mjs";
import { splitSentences, splitSubtitle, validateChunks, wrapLines } from "../src/script/subtitle.mjs";
import { findCopied, ngramSet, scanCopied, validateScript } from "../src/script/validate.mjs";

const FX = new URL("./fixtures/", import.meta.url).pathname;
const brief = await loadApprovedBrief({ file: `${FX}brief-approved.json`, schemaPath: `${FX}brief.schema.json` });
const visualsFx = JSON.parse(await readFile(`${FX}visuals-ukraine.fixture.json`, "utf8"));
const T = brief.topics[0];

// ---- subtitle ----
test("subtitle: cắt theo câu rồi mệnh đề, không vắt câu, vừa khung 42/28 ký tự", () => {
  const text = "Mặt tiền Đại sứ quán Đức ở trung tâm Kyiv bị hư hại, không ai bị thương. Số người chết tăng dần theo giờ.";
  for (const maxChars of [42, 28]) {
    const chunks = splitSubtitle(text, { maxChars });
    assert.deepEqual(validateChunks(text, chunks, { maxChars }), []);
    for (const c of chunks) { assert.equal(splitSentences(c).length, 1); assert.ok(wrapLines(c, maxChars).length <= 2); }
  }
  assert.equal(splitSubtitle(text, { maxChars: 42 }).length, 2);
  assert.deepEqual(splitSubtitle(text, { maxChars: 28 }), ["Mặt tiền Đại sứ quán Đức ở trung tâm Kyiv bị hư hại,", "không ai bị thương.", "Số người chết tăng dần theo giờ."]);
});

test("subtitle: câu dài không dấu phẩy vẫn được cắt theo từ, và validateChunks bắt chunk vắt câu / sai nội dung / quá dòng", () => {
  const long = "Một câu rất dài không hề có dấu ngắt nào cả nhưng vẫn phải được chia nhỏ thành nhiều phần vừa khung hiển thị trên màn hình điện thoại dọc";
  const chunks = splitSubtitle(long, { maxChars: 28 });
  assert.ok(chunks.length >= 2);
  assert.deepEqual(validateChunks(long, chunks, { maxChars: 28 }), []);
  const two = "Câu một kết thúc. Câu hai bắt đầu.";
  assert.match(validateChunks(two, [two], { maxChars: 42 }).join(), /vắt qua nhiều câu/);
  assert.match(validateChunks(two, ["Câu một kết thúc."], { maxChars: 42 }).join(), /không khớp/);
  assert.match(validateChunks(long, [long], { maxChars: 28 }).join(), /dòng/);
  assert.match(validateChunks("x", [], { maxChars: 28 }).join(), /rỗng/);
});

// ---- format helpers ----
test("giờ cập nhật lấy từ updated_at theo giờ VN; dòng nguồn có tên đầu báo", () => {
  assert.equal(formatUpdatedVN("2026-12-03T11:15:00+07:00"), "11:15 03/12");
  assert.equal(formatUpdatedVN("2026-12-03T00:15:00Z"), "07:15 03/12");
  const line = buildSourcesLine(T);
  assert.match(line, /^BBC News · .* · cập nhật 11:15 03\/12 \(giờ VN\)$/);
});

test("ghi công = tác giả + giấy phép, không URL; hình minh họa có chữ 'Ảnh minh họa'", () => {
  const v = { kind: "image", match: "event", author: "Jane Doe", license: "CC BY 4.0" };
  assert.equal(buildCreditText(v), "Ảnh: Jane Doe · CC BY 4.0");
  assert.equal(buildCreditText({ ...v, kind: "video" }), "Video: Jane Doe · CC BY 4.0");
  assert.match(buildCreditText({ ...v, match: "illustration" }), /^Ảnh minh họa · Jane Doe · CC BY 4\.0$/);
  assert.doesNotMatch(buildCreditText({ ...v, author: "A" }), /https?:/);
});

// ---- trùng 8 từ ----
test("dup8: bắt chuỗi 8 từ liên tiếp trùng tiêu đề nguồn, bỏ qua dấu câu/hoa thường; 7 từ thì không", () => {
  const set = ngramSet(["Rubio claims Trump ‘not desperate’ to schedule meeting with Kim Jong-un"]);
  assert.equal(findCopied("Ông nói: rubio claims trump not desperate to schedule meeting", set).length, 1);
  assert.equal(findCopied("rubio claims trump not desperate to schedule", set).length, 0);
});

const SRC = ["Iran cảnh báo gây khủng hoảng kinh tế tồi tệ nhất nếu Mỹ tái chiến"];
test("dup8 chạy trên lời đọc nối liền: chuỗi bị ngắt giữa hai câu vẫn bị bắt", () => {
  const set = ngramSet(["một hai ba bốn năm sáu bảy tám chín"]);
  assert.equal(scanCopied(["Câu đầu một hai ba bốn", "năm sáu bảy tám chín xong"], set).hits.length, 2);
  assert.equal(scanCopied(["một hai ba bốn năm sáu bảy"], set).hits.length, 0);
});

const REZAEI = { speaker: "Mohsen Rezaei", role: "Quan chức an ninh Iran", text_vi: "Nếu Mỹ nối lại tấn công, cuộc khủng hoảng kinh tế tồi tệ nhất thế kỷ sẽ bắt đầu từ Mỹ." };
test("dup8: trích dẫn trực tiếp chỉ được miễn khi nằm nguyên văn trong text_vi của mục quotes, có người nói của mục đó gần đó, ≤15 từ", () => {
  const set = ngramSet(SRC);
  const ok = scanCopied(["Ông Mohsen Rezaei cảnh báo gây “khủng hoảng kinh tế tồi tệ nhất” cho Mỹ."], set, { quotes: [REZAEI] });
  assert.equal(ok.hits.length, 0);
  assert.deepEqual(ok.exempt.map((x) => [x.speaker, x.words]), [["Mohsen Rezaei", 7]]);
  assert.equal(scanCopied(["Ông Rezaei cảnh báo gây “khủng hoảng kinh tế tồi tệ nhất” cho Mỹ."], set, { quotes: [REZAEI] }).hits.length, 0, "chỉ họ cũng nhận");
  const noSpeaker = scanCopied(["Một quan chức cảnh báo gây “khủng hoảng kinh tế tồi tệ nhất” cho Mỹ."], set, { quotes: [REZAEI] });
  assert.ok(noSpeaker.hits.length > 0);
  const noQuote = scanCopied(["Ông Rezaei cảnh báo gây khủng hoảng kinh tế tồi tệ nhất cho Mỹ."], set, { quotes: [REZAEI] });
  assert.ok(noQuote.hits.length > 0);
  const longText = "a b c d e f g h i j k l m n o p";
  const q = scanCopied([`Rezaei nói “${longText}” hôm qua.`], ngramSet([longText]), { quotes: [{ ...REZAEI, text_vi: longText }] });
  assert.ok(q.hits.length > 0, "trích dẫn dài hơn 15 từ không được miễn");
});

test("dup8: trích dẫn BỊA (không có trong text_vi) không được miễn dù có tên người nói", () => {
  const TAP = { speaker: "Marco Rubio", role: "Ngoại trưởng Mỹ", text_vi: "Ông Trump không nóng lòng sắp xếp một cuộc gặp với ông Kim." };
  const set = ngramSet(["Tập Cận Bình cam kết kiên định ủng hộ Triều Tiên trên mọi mặt trận"]);
  const fake = scanCopied(['Ông Marco Rubio nói Bắc Kinh "cam kết kiên định ủng hộ Triều Tiên trên mọi mặt trận".'], set, { quotes: [TAP] });
  assert.ok(fake.hits.length > 0 && fake.exempt.length === 0);
  // đúng người nói + đoạn có thật trong text_vi nhưng ghép thêm chữ ngoài text_vi vẫn không được miễn
  const q2 = { ...TAP, text_vi: "Bắc Kinh cam kết kiên định ủng hộ Triều Tiên" };
  assert.ok(scanCopied(['Rubio nói "cam kết kiên định ủng hộ Triều Tiên trên mọi mặt trận".'], set, { quotes: [q2] }).hits.length > 0, "đoạn trong ngoặc phải nằm trọn trong text_vi");
  assert.equal(scanCopied(['Rubio nói "cam kết kiên định ủng hộ Triều Tiên".'], set, { quotes: [q2] }).hits.length, 0, "đoạn có thật thì miễn");
  // text_vi của người khác không cứu được
  const other = { speaker: "Mark Rutte", role: "Tổng thư ký NATO", text_vi: "cam kết kiên định ủng hộ Triều Tiên trên mọi mặt trận" };
  assert.ok(scanCopied(['Rubio nói "cam kết kiên định ủng hộ Triều Tiên trên mọi mặt trận".'], set, { quotes: [other] }).hits.length > 0, "người nói gần đó không phải chủ của đoạn trích");
});

test("dup8: nhận người nói bằng họ tên đầy đủ/tên riêng; từ thông dụng, địa danh, tổ chức không đủ", () => {
  const qt = "cam kết kiên định ủng hộ triều tiên trên mọi mặt trận";
  const set = ngramSet([qt]);
  const run = (speaker, role, lead) => scanCopied([`${lead} nói “${qt}”.`], set, { quotes: [{ speaker, role, text_vi: qt }] }).hits.length > 0 ? 1 : 0;
  assert.equal(run("Bộ Quốc phòng Nga", "Cơ quan quân sự", "Nga"), 1, "tổ chức: từ 'Nga' không đủ");
  assert.equal(run("Bộ Quốc phòng Nga", "Cơ quan quân sự", "Bộ Quốc phòng Nga"), 1, "tổ chức không được miễn dù gọi đủ tên");
  assert.equal(run("Tập Cận Bình", "Chủ tịch Trung Quốc", "Bình Nhưỡng"), 1, "'Bình Nhưỡng' không phải Tập Cận Bình");
  assert.equal(run("Tập Cận Bình", "Chủ tịch Trung Quốc", "Chủ tịch Tập Cận Bình"), 0, "họ tên đầy đủ");
  assert.equal(run("Tập Cận Bình", "Chủ tịch Trung Quốc", "Ông Cận Bình"), 0, "cặp từ liền của tên tiếng Việt");
  assert.equal(run("Trụ sở Điều phối đối xử với tù binh chiến tranh", "Cơ quan nhà nước Ukraine", "Cuộc chiến tranh"), 1, "từ cuối 'tranh' không đủ");
  assert.equal(run("Kim Jong Un", "Chủ tịch Triều Tiên", "Ông Kim"), 0, "trích dẫn thật của Kim được miễn");
  assert.equal(run("Kim Jong Un", "Chủ tịch Triều Tiên", "Ông Un"), 0);
  assert.equal(run("Kim Jong Un", "Chủ tịch Triều Tiên", "Thủ tướng Nga"), 1);
});

test("dropCopied: bỏ NGUYÊN câu trùng nguồn (cả các đoạn nói của câu), giữ nguyên chữ các câu còn lại, ghi lại câu đã bỏ", () => {
  const topic = { id: "t", shortTitle: "Tin T", title: "Tin T", summary: "Câu một an toàn. Hai bên cam kết kiên định ủng hộ Triều Tiên trên mọi mặt trận và còn thúc đẩy hợp tác hạ tầng xuyên biên giới. Câu ba cũng an toàn.", background: "", parties: [], facts: [], sources: [], quotes: [] };
  const set = ngramSet(["Ông Tập cam kết kiên định ủng hộ Triều Tiên"]);
  const before = topicItems(topic, 1, "long");
  const { items, dropped } = dropCopied(before, set, topic);
  assert.equal(dropped.length, 1);
  assert.match(dropped[0].text, /cam kết kiên định ủng hộ Triều Tiên.*xuyên biên giới\.$/);
  assert.deepEqual(items.map((x) => x.text), before.filter((x) => !dropped[0].text.includes(x.text)).map((x) => x.text));
  assert.ok(items.every((x) => !("unit" in x)));
});

test("splitForSpeech: mệnh đề quá dài chia đều, ≤18 từ, ưu tiên cắt trước từ nối (không chẻ từ ghép), không mất chữ", () => {
  const text = "Hai quả tên lửa đã làm mặt tiền Đại sứ quán Đức và Nhà hát Opera Quốc gia ở trung tâm Kyiv bị hư hại nặng trong đêm qua khi lực lượng phòng không không kịp đánh chặn";
  const parts = splitForSpeech(text);
  assert.equal(parts.join(" "), text);
  assert.ok(parts.length >= 2 && parts.every((p) => p.split(" ").length <= 18 && p.split(" ").length >= 4), JSON.stringify(parts));
  for (const p of parts.slice(1)) assert.match(p, /^(và|của|ở|tại|với|để|cho|trong|từ|khi|bị|được|đã|sẽ|đang|nhưng|sau|giữa|về|theo|do|nếu|mà|cùng|hoặc|trên|dưới|sang|vào|ra)\s/);
});

// ---- validateScript ----
const mkSeg = (id, section, text, ref, extra = {}) => ({
  id, topic_id: ["intro", "headlines", "outro"].includes(section) ? null : "t", section, text, source_ids: ["s1"], visual: { ref, motion: "zoom_in", focus: [0.5, 0.5] },
  overlay: { type: "none" }, subtitle_chunks: splitSubtitle(text, { maxChars: 42 }), ...extra,
});
const miniBrief = { topics: [{ id: "t", quotes: [{ speaker: "Văn Nam", role: "Nhà phân tích", text_vi: "Một tiêu đề nguồn khá là dài để thử nghiệm kiểm tra" }], sources: [{ id: "s1", outlet: "BBC", title: "Một tiêu đề nguồn khá là dài để thử nghiệm kiểm tra trùng chuỗi tám từ" }, { id: "s2", outlet: "AP", title: "x" }], parties: [{ name: "Bên A (ghi chú)" }, { name: "Bên B" }], updatedAt: "2026-12-03T11:15:00+07:00" }] };
const vis = (id, over = {}) => ({ id, kind: "image", file: null, match: "event", author: "An", license: "CC BY 4.0", credit_text: "Ảnh: An · CC BY 4.0", source_page: "https://commons.wikimedia.org/wiki/File:x.jpg", illustration: false, ...over });
const goodScript = () => ({
  schema: "openreup.politics-script/2", date: "2026-12-03", format: "short", script_mode: "template", script_mode_reason: "thử nghiệm",
  topics: [{ id: "t", script_mode: "template", reason: "thử nghiệm", card: { title: "Tin T", sources_line: "BBC · AP · cập nhật 11:15 03/12 (giờ VN)" } }],
  segments: [mkSeg("t-s1", "title", "Tin số một.", "v1", { source_ids: [] }), mkSeg("t-s2", "body", "Đây là câu thân bài đầu tiên của tin thử nghiệm.", "v1", { duration: 6 }), mkSeg("t-s3", "body", "Câu thứ hai nói thêm một chút diễn biến.", "v1", { duration: 3 })],
  visuals: [vis("v1")],
});
const codes = (r) => r.errors.map((e) => e.code);
const check = (s, o = {}) => validateScript(s, { brief: miniBrief, format: "short", ...o });

test("validateScript: script hợp lệ không có lỗi", () => {
  const s = goodScript();
  assert.deepEqual(check(s).errors, []);
});

test("validateScript: mỗi câu đúng 1 hình, hình phải tồn tại, motion/focus/overlay hợp lệ", () => {
  for (const [mut, code] of [
    [(s) => { s.segments[1].visual.ref = "khong-co"; }, "visual_ref"],
    [(s) => { s.segments[1].visual = { ref: ["v1", "v2"], motion: "zoom_in" }; }, "visual_ref"],
    [(s) => { delete s.segments[1].visual; }, "visual_ref"],
    [(s) => { s.segments[1].visual.motion = "xoay"; }, "motion"],
    [(s) => { s.segments[1].visual.focus = [2, 0]; }, "motion"],
    [(s) => { s.segments[1].overlay.type = "nhay"; }, "overlay"],
    [(s) => { s.segments[1].source_ids = ["nguồn-lạ"]; }, "sources"],
    [(s) => { s.segments[1].source_ids = []; }, "sources"],
  ]) { const s = goodScript(); mut(s); assert.ok(codes(check(s)).includes(code), `${code}: ${JSON.stringify(check(s).errors)}`); }
});

test("validateScript: ghi công không URL, đủ tác giả + giấy phép; minh họa có chữ; thiếu source_page", () => {
  const cases = [
    [{ credit_text: "Ảnh: An · CC BY 4.0 https://commons.wikimedia.org/x" }, /URL/],
    [{ credit_text: "Ảnh: An" }, /giấy phép/],
    [{ credit_text: "Ảnh: Ai đó · CC BY 4.0" }, /tác giả/],
    [{ illustration: true }, /minh họa/],
    [{ source_page: "" }, /source_page/],
  ];
  for (const [over, re] of cases) { const s = goodScript(); s.visuals = [vis("v1", over)]; assert.match(check(s).errors.map((e) => e.message).join("|"), re); }
});

test("validateScript: sources_line phải khớp updated_at/nguồn; thẻ phải có tiêu đề; template phải ghi lý do", () => {
  let s = goodScript(); s.topics[0].card.sources_line = "BBC · cập nhật 10:00 03/12 (giờ VN)";
  assert.match(check(s).errors.map((e) => e.message).join(), /không khớp updated_at/);
  s = goodScript(); s.topics[0].card.sources_line = "BBC";
  assert.ok(codes(check(s)).includes("card"));
  s = goodScript(); s.topics[0].reason = ""; assert.ok(codes(check(s)).includes("script_mode"));
  s = goodScript(); s.script_mode_reason = ""; assert.ok(codes(check(s)).includes("script_mode"));
});

test("validateScript: phụ đề cắt sai (vắt câu/không khớp) bị chặn", () => {
  const s = goodScript(); s.segments[1].text = "Câu một. Câu hai.";
  s.segments[1].subtitle_chunks = ["Câu một. Câu hai."];
  assert.match(check(s).errors.map((e) => e.message).join(), /vắt qua nhiều câu/);
});

test("validateScript: trùng chuỗi 8 từ với nguồn bị chặn, trích dẫn đánh dấu thì được", () => {
  const corpus = [miniBrief.topics[0].sources[0].title];
  const s = goodScript(); s.segments[1].text = "Một tiêu đề nguồn khá là dài để thử nghiệm kiểm tra"; s.segments[1].subtitle_chunks = splitSubtitle(s.segments[1].text, { maxChars: 42 });
  assert.ok(codes(check(s, { corpus })).includes("dup8"));
  // trích dẫn trực tiếp trong ngoặc kép có tên người nói (quotes của brief) thì được miễn; cờ `quote` tự gắn trên câu không còn tác dụng
  s.segments[1].text = "Ông Văn Nam nói “một tiêu đề nguồn khá là dài để thử nghiệm” hôm qua."; s.segments[1].subtitle_chunks = splitSubtitle(s.segments[1].text, { maxChars: 42 });
  const ok = check(s, { corpus });
  assert.ok(!codes(ok).includes("dup8"));
  assert.equal(ok.quoteExempt.length, 1);
  s.segments[1].quote = true; s.segments[1].text = "Một tiêu đề nguồn khá là dài để thử nghiệm kiểm tra";
  assert.ok(codes(check(s, { corpus })).includes("dup8"), "cờ quote không còn miễn dup8");
});

test("validateScript: thứ tự phần và parties", () => {
  let s = goodScript(); s.segments.push(mkSeg("t-s4", "background", "Bối cảnh.", "v1")); s.format = "long";
  assert.ok(codes(validateScript(s, { brief: miniBrief, format: "short" })).includes("order"), "short chỉ title/body");
  s = goodScript(); [s.segments[1], s.segments[2]] = [s.segments[2], s.segments[1]];
  assert.deepEqual(check(s).errors.filter((e) => e.code === "order"), [], "hai body hoán đổi vẫn hợp lệ");
  s = goodScript(); s.segments.unshift(s.segments.splice(1, 1)[0]);
  assert.ok(codes(check(s)).includes("order"), "tin phải mở bằng title");
  // long: parties phải có overlay.party và đủ các bên
  const long = (segs) => ({ ...goodScript(), format: "long", segments: segs });
  const base = [mkSeg("i", "intro", "Xin chào.", "v1", { source_ids: [] }), mkSeg("h", "headlines", "Điểm tin.", "v1", { source_ids: [], topic_id: null }),
    mkSeg("a", "title", "Tin.", "v1", { source_ids: [] }), mkSeg("b", "body", "Thân bài.", "v1")];
  const p1 = mkSeg("p1", "parties", "Phía A nói gì đó.", "v1", { overlay: { type: "lower_third", party: "Bên A" } });
  const noParty = mkSeg("p2", "parties", "Phía B nói gì đó.", "v1");
  assert.ok(check(long([...base, p1, noParty]), { format: "long" }).errors.some((e) => e.code === "parties" && /overlay\.party/.test(e.message)));
  const onlyA = check(long([...base, p1, mkSeg("o", "outro", "Hết.", "v1", { source_ids: [] })]), { format: "long" });
  assert.ok(onlyA.errors.some((e) => e.code === "parties" && /Bên B/.test(e.message)), "thiếu bên B");
  assert.ok(!onlyA.errors.some((e) => /Bên A/.test(e.message)), "tên có ghi chú trong ngoặc vẫn khớp");
  const full = check(long([...base, p1, mkSeg("p3", "parties", "Phía B nói gì đó.", "v1", { overlay: { type: "lower_third", party: "Bên B" } }), mkSeg("o", "outro", "Hết.", "v1", { source_ids: [] })]), { format: "long" });
  assert.deepEqual(full.errors.filter((e) => e.code === "parties" || e.code === "order"), []);
});

test("validateScript: cảnh 5–8 s — lỗi với thời lượng TTS thật, chỉ cảnh báo với số ước tính", () => {
  const s = goodScript();
  s.segments[1].duration = 9; s.segments[2].duration = 2; // cùng hình v1 → cảnh 11 s (title ~1 s ước tính)
  assert.ok(!codes(check(s)).includes("scene_long"), "ước tính: không phải lỗi");
  assert.ok(check(s).warnings.some((w) => w.code === "scene_long"));
  assert.ok(codes(check(s, { actualDurations: true })).includes("scene_long"));
  // cảnh ngắn gộp được vào cảnh trước (≤ 8 s) → lỗi khi có số đo thật
  const t = goodScript(); t.visuals.push(vis("v2"));
  t.segments[0].duration = 0.5; t.segments[1].duration = 5.5; t.segments[2].duration = 2; t.segments[2].visual.ref = "v2";
  assert.ok(codes(check(t, { actualDurations: true })).includes("scene_short"));
  t.segments[1].duration = 7.5; // gộp sẽ vượt 8 s → chỉ cảnh báo
  assert.ok(!codes(check(t, { actualDurations: true })).includes("scene_short"));
});

test("validateScript: mỗi hình tối đa 2 cảnh/tin (đồ họa tự tạo được miễn)", () => {
  const s = goodScript(); s.visuals.push(vis("v2"));
  const seg = (id, ref) => mkSeg(id, "body", "Câu thân bài.", ref, { duration: 6 });
  s.segments = [mkSeg("a", "title", "Tin.", "v1", { source_ids: [], duration: 6 }), seg("b", "v2"), seg("c", "v1"), seg("d", "v2")];
  assert.ok(!codes(check(s)).includes("visual_reuse"), "mỗi hình 2 cảnh vẫn được");
  s.segments.push(seg("e", "v1"));
  assert.ok(codes(check(s)).includes("visual_reuse"), "v1 lần thứ 3 bị chặn");
  s.visuals[0] = { ...s.visuals[0], kind: "graphic" };
  assert.ok(!codes(check(s)).includes("visual_reuse"), "đồ họa tự tạo được miễn");
});

// ---- ghép cả bản tin từ brief thật (template) ----
test("buildScript template từ bản tin approved thật: short hợp lệ; long bỏ nguyên câu trùng nguồn (dup8_dropped), không cắt câu", async () => {
  const short = await buildScript({ brief, format: "short", templateReason: "thử nghiệm" });
  assert.deepEqual(short.errors, []);
  assert.equal(short.script.script_mode, "template");
  assert.equal(short.script.topics.length, 6);
  assert.equal(short.script.agy, null);
  assert.ok(short.script.segments.every((s) => s.visual.ref && s.subtitle_chunks.length));
  assert.deepEqual([...new Set(short.script.segments.map((s) => s.section))].sort(), ["body", "intro", "outro", "title"]);

  const long = await buildScript({ brief, format: "long", visualsByTopic: visualsFx, templateReason: "thử nghiệm" });
  assert.ok(!long.errors.some((e) => e.code === "dup8"), JSON.stringify(long.errors));
  // Câu trùng tiêu đề nguồn bị bỏ NGUYÊN câu và ghi lại; nếu câu đó là toàn bộ lập trường của một bên thì chỉ còn lỗi `parties` (Research phải viết lại).
  assert.ok(long.report.dup8_dropped.length > 0 && long.warnings.some((w) => w.code === "dup8_dropped"));
  assert.ok(long.errors.every((e) => e.code === "parties"), JSON.stringify(long.errors));
  const sections = long.script.segments.map((s) => s.section);
  assert.equal(sections[0], "intro"); assert.equal(sections.at(-1), "outro");
  assert.ok(sections.includes("headlines"));
  assert.ok(long.script.visuals.some((v) => v.id === "v-kyiv-embassy"), "dùng hình của brief/fixture");
  const t1 = long.script.segments.filter((s) => s.topic_id === T.id);
  assert.ok(new Set(t1.map((s) => s.visual.ref)).size >= 4, "hình chọn theo nội dung, nhiều hơn 1 hình/tin");
  for (const p of T.parties) assert.ok(t1.some((s) => s.section === "parties" && s.overlay.party), p.name);
});

test("buildScript: bản long ước tính 8–15 phút", async () => {
  const { script } = await buildScript({ brief, format: "long", templateReason: "thử nghiệm" });
  const total = script.segments.reduce((a, s) => a + s.text.split(/\s+/).length / 2.7, 0);
  assert.ok(total >= 480 && total <= 900, `ước tính ${Math.round(total)} s`);
});

test("validateScript: tổng thời lượng theo format (số đo thật): long 8–15 phút, short 60–120 s", () => {
  const s = goodScript();
  s.segments.forEach((x, i) => { x.duration = 10; });
  assert.ok(codes(check(s, { actualDurations: true })).includes("duration"), "30 s < 60 s");
  s.segments.forEach((x) => { x.duration = 30; });
  assert.ok(!codes(check(s, { actualDurations: true })).includes("duration"), "90 s trong khoảng");
  s.segments.forEach((x) => { x.duration = 50; });
  assert.ok(codes(check(s, { actualDurations: true })).includes("duration"), "150 s > 120 s");
  const long = { ...goodScript(), format: "long" };
  long.segments.forEach((x) => { x.duration = 100; });
  assert.ok(codes(validateScript(long, { brief: miniBrief, format: "long", actualDurations: true })).includes("duration"), "300 s < 480 s");
});

test("splitWords/speechUnits: không cắt giữa từ ghép, tên riêng, ngoặc; không để đoạn 2 từ", () => {
  const cut = (text) => splitForSpeech(text);
  // "chuyến | thăm" (loại từ + danh từ)
  const a = cut("Lãnh đạo Triều Tiên Kim Jong Un thăm cấp nhà nước Trung Quốc từ 1/12 – chuyến thăm cấp nhà nước đầu tiên của một lãnh đạo Triều Tiên kể từ năm 1982.");
  assert.ok(a.length >= 2 && a.every((p) => !/\s(chuyến|cuộc|vụ|việc)$/i.test(p)), JSON.stringify(a));
  // "Tuổi | Trẻ" (hai từ viết hoa liền nhau là một tên riêng)
  const b = splitWords("Việc truyền thông nhà nước hai nước không nhắc hạt nhân theo Tuổi Trẻ là chi tiết đáng chú ý với Mỹ và Hàn Quốc nhất là trong bối cảnh hiện nay".split(" "), 12);
  assert.ok(b.every((p) => !/Tuổi$/.test(p)), JSON.stringify(b));
  // không cắt giữa ngoặc đơn / ngoặc kép
  const c = cut("Cần theo dõi: Có xác nhận độc lập (chủ tàu, UKMTO, CENTCOM) về các tàu trúng thủy lôi không và có ai chịu trách nhiệm hay không.");
  for (const p of c) assert.equal((p.match(/\(/g) ?? []).length, (p.match(/\)/g) ?? []).length, JSON.stringify(c));
  const d = cut('Ông Nam nói "chúng tôi không chấp nhận điều này, vì lợi ích đất nước" và sẽ đáp trả mạnh mẽ ngay trong tuần tới tại thủ đô.');
  for (const p of d) assert.equal((p.match(/"/g) ?? []).length % 2, 0, JSON.stringify(d));
  // mệnh đề đầu quá ngắn ("Ngày 2/12,") ghép với mệnh đề sau, không đứng riêng
  const e = cut("Ngày 2/12, Tổng tham mưu trưởng lực lượng vũ trang Iran tuyên bố sẽ tấn công hạ tầng năng lượng toàn khu vực, kể cả cảng xuất khẩu dầu.");
  assert.ok(e.every((p) => p.split(" ").length >= 4), JSON.stringify(e));
  assert.equal(e.join(" "), "Ngày 2/12, Tổng tham mưu trưởng lực lượng vũ trang Iran tuyên bố sẽ tấn công hạ tầng năng lượng toàn khu vực, kể cả cảng xuất khẩu dầu.");
  assert.ok(speechUnits("Ngắn thôi.").length === 1);
});

test("dropCopiedShort: bỏ câu trùng, chọn trọn câu vừa chỗ (không cắt dở); hết câu thì thin", () => {
  const topic = { id: "t", shortTitle: "Tin T", title: "Tin T", summary: "Hai bên cam kết kiên định ủng hộ Triều Tiên trên mọi mặt trận. Câu hai an toàn, nêu sự kiện thứ nhất. Câu ba cũng an toàn, nêu sự kiện thứ hai.", background: "", parties: [], facts: [], sources: [], quotes: [] };
  const set = ngramSet(["Ông Tập cam kết kiên định ủng hộ Triều Tiên trên mọi mặt trận"]);
  const r = dropCopiedShort(topicItems(topic, 1, "short"), set, topic);
  assert.equal(r.dropped.length, 1);
  const body = r.items.filter((x) => x.section === "body").map((x) => x.text);
  assert.deepEqual(body, ["Câu hai an toàn, nêu sự kiện thứ nhất.", "Câu ba cũng an toàn, nêu sự kiện thứ hai."]);
  assert.ok(r.items.every((x) => !("unit" in x)) && !r.thin && !r.cut);
  const one = { ...topic, summary: "Hai bên cam kết kiên định ủng hộ Triều Tiên trên mọi mặt trận." };
  const thin = dropCopiedShort(topicItems(one, 1, "short"), set, one);
  assert.ok(thin.thin && thin.items.filter((x) => x.section === "body").length === 0);
});

test("dropCopiedShort: ưu tiên câu dẫn — câu dẫn quá dài thì cắt ở ranh giới mệnh đề và kết dấu chấm, không thay bằng câu phụ", () => {
  const long = "Ngày 2/12, Tổng tham mưu trưởng lực lượng vũ trang Iran tuyên bố sẽ tấn công hạ tầng năng lượng toàn khu vực, kể cả cảng xuất khẩu dầu lớn nhất vùng Vịnh, trong bối cảnh Mỹ tiếp tục phong tỏa hải quân quanh các cảng của nước này";
  assert.ok(speechUnits(long).flat().length > 2);
  const mk = (summary) => ({ id: "t", shortTitle: "Tin T", title: "Tin T", summary, background: "", parties: [], facts: [], sources: [], quotes: [] });
  const set = ngramSet(["không liên quan gì cả ở đây hết"]);
  const both = mk(`${long}. Câu ngắn an toàn, nêu một sự kiện.`);
  const a = dropCopiedShort(topicItems(both, 1, "short"), set, both);
  const aa = a.items.filter((x) => x.section === "body").map((x) => x.text);
  assert.ok(a.cut && aa.length <= 2 && aa[0].startsWith("Ngày 2/12") && /[.!?…]$/.test(aa.at(-1)), aa.join(" | "));
  assert.ok(!aa.some((x) => x.startsWith("Câu ngắn")));
  // câu dẫn đã bị dropRaw loại (chép nguyên văn) thì câu sau thế chỗ
  const copied = ngramSet([long]);
  const c = dropCopiedShort(topicItems(both, 1, "short"), copied, both);
  assert.deepEqual(c.items.filter((x) => x.section === "body").map((x) => x.text), ["Câu ngắn an toàn, nêu một sự kiện."]);
  const only = mk(`${long}.`);
  const b = dropCopiedShort(topicItems(only, 1, "short"), set, only);
  const bb = b.items.filter((x) => x.section === "body").map((x) => x.text);
  assert.equal(bb.length, 2);
  assert.ok(b.cut && /[.!?…]$/.test(bb.at(-1)) && !/[,;:]\.$/.test(bb.at(-1)), bb.at(-1));
});

test("splitWords: không có vị trí hợp lệ ở k đoạn thì tăng số đoạn, không cắt cứng giữa tên riêng/ngoặc", () => {
  const w = ("Một hai ba bốn năm sáu bảy tám chín mười mười_một (" + "x ".repeat(12) + ") mười_ba mười_bốn mười_lăm").replace(/_/g, " ").split(" ").filter(Boolean);
  const parts = splitWords(w, 18);
  assert.equal(parts.join(" "), w.join(" "));
  for (const p of parts) { const o = (p.match(/\(/g) ?? []).length, c = (p.match(/\)/g) ?? []).length; assert.equal(o, c, p); }
  const names = "Alpha Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliet Kilo Lima Mike November Oscar Papa Quebec Romeo Sierra Tango Uniform Victor Whiskey Xray";
  const parts2 = splitWords(names.split(" "), 18);
  assert.ok(parts2.every((p) => p.split(" ").length <= 18) && parts2.join(" ") === names);
});

test("validateScript: dòng chữ trên hình (overlay.lines) trùng 8 từ với nguồn bị chặn", () => {
  const corpus = [miniBrief.topics[0].sources[0].title];
  const s = goodScript();
  s.segments[0].overlay = { type: "lower_third", lines: ["Một tiêu đề nguồn khá là dài để thử nghiệm kiểm tra"] };
  const r = check(s, { corpus });
  assert.ok(r.errors.some((e) => e.code === "dup8" && /overlay\.lines/.test(e.at)), JSON.stringify(r.errors));
});

test("validateScript: overlay.lines nối liền và overlay.party được quét dup8", () => {
  const src = "Tổng tham mưu trưởng Iran tuyên bố sẽ tấn công hạ tầng năng lượng khu vực";
  const base = goodScript();
  const run = (overlay) => { const s = structuredClone(base); s.segments[0].overlay = overlay; return validateScript(s, { corpus: [src], brief: miniBrief }); };
  const lines = run({ type: "lower_third", lines: ["Tổng tham mưu trưởng Iran tuyên bố", "sẽ tấn công hạ tầng năng lượng khu vực"] });
  assert.ok(lines.errors.some((e) => e.code === "dup8" && /overlay\.lines/.test(e.at)), JSON.stringify(lines.errors));
  const party = run({ type: "lower_third", party: "Tổng tham mưu trưởng Iran tuyên bố sẽ tấn công hạ tầng năng lượng khu vực", lines: ["x"] });
  assert.ok(party.errors.some((e) => e.code === "dup8" && /overlay\.party/.test(e.at)), JSON.stringify(party.errors));
});

test("validateScript: nhiều chuỗi dup8 trong một lớp phủ chỉ báo 1 lỗi", () => {
  const src = "Tổng tham mưu trưởng Iran tuyên bố sẽ tấn công hạ tầng năng lượng khu vực và ngay sau đó Mỹ đã triển khai thêm tàu chiến tới vùng Vịnh";
  const s = structuredClone(goodScript());
  s.segments[0].overlay = { type: "lower_third", lines: ["Tổng tham mưu trưởng Iran tuyên bố sẽ tấn công hạ tầng năng lượng khu vực", "ngay sau đó Mỹ đã triển khai thêm tàu chiến tới vùng Vịnh"] };
  const r = validateScript(s, { corpus: [src], brief: miniBrief });
  assert.equal(r.errors.filter((e) => e.code === "dup8" && /overlay/.test(e.at)).length, 1, JSON.stringify(r.errors));
});

const mkTopic = (summary) => ({ id: "t", shortTitle: "Tin T", title: "Tin T", summary, background: "", parties: [], facts: [], sources: [], quotes: [] });
const bodyOf = (r) => r.items.filter((x) => x.section === "body").map((x) => x.text);
const NOCOPY = ngramSet(["không liên quan gì cả ở đây hết"]);

test("dropCopiedShort: câu Iran thật — không bỏ mệnh đề điều kiện 'nếu…' (nới 3 đoạn)", () => {
  const t = mkTopic("Ngày 2/12, Tổng tham mưu trưởng lực lượng vũ trang Iran tuyên bố sẽ tấn công hạ tầng năng lượng toàn khu vực, kể cả cảng xuất khẩu dầu, nếu cơ sở năng lượng của Iran bị đánh. Lực lượng Vệ binh Cách mạng (IRGC) tuyên bố ba tàu chở dầu trúng thủy lôi ở eo Hormuz ngày 1/12.");
  const r = dropCopiedShort(topicItems(t, 1, "short"), NOCOPY, t);
  const body = bodyOf(r).join(" ");
  assert.match(body, /nếu cơ sở năng lượng của Iran bị đánh\.$/);
  assert.equal(bodyOf(r).length, 3);
  assert.ok(r.extended && !r.unsafe && !r.cut);
});

test("dropCopiedShort: câu Israel thật — giữ ý Eisenkot công bố liên minh, không chỉ 'Sau bầu cử 27/10.'", () => {
  const t = mkTopic("Sau bầu cử 27/10, lãnh đạo đảng Yashar Gadi Eisenkot công bố thỏa thuận liên minh ngày 1/12 và chuẩn bị lập chính phủ thay ông Netanyahu. Ngày 2/12, đồng minh then chốt Naftali Bennett tuyên bố không ủng hộ.");
  const r = dropCopiedShort(topicItems(t, 1, "short"), NOCOPY, t);
  const body = bodyOf(r).join(" ");
  assert.match(body, /Eisenkot công bố thỏa thuận liên minh/);
  assert.ok(body.split(/\s+/).length >= 8 && /[.!?]$/.test(body) && r.cut && !r.unsafe);
});

test("dropCopiedShort: phần bị bỏ mở bằng từ điều kiện mà 3 đoạn vẫn không đủ → short_unsafe_cut, không tự cắt", () => {
  const lead = ["a", "b", "c", "d"].map((x, i) => ({ text: ["Bộ trưởng Quốc phòng tuyên bố sẽ triển khai quân đội tới vùng biên giới phía bắc,", "kể cả các đơn vị tên lửa phòng không tầm xa của quân khu,", "nếu đối phương không rút quân khỏi khu vực,", "trừ khi hai bên đạt được thỏa thuận."][i] }));
  const k = pickShortCut(lead, 2);
  assert.ok(k.unsafe && k.n === lead.length);
  const cond = pickShortCut(lead.slice(0, 3).concat({ text: "trừ khi hai bên đạt thỏa thuận." }), 2);
  assert.ok(cond.unsafe || cond.extended);
});

test("pickShortCut: phần giữ lại phải ≥ 8 từ; ngắn quá thì lấy đủ 2 đoạn", () => {
  const lead = [{ text: "Sau bầu cử 27/10," }, { text: "lãnh đạo đảng Eisenkot công bố thỏa thuận liên minh ngày 1/12" }, { text: "và chuẩn bị lập chính phủ." }];
  assert.equal(pickShortCut(lead, 2).n, 2);
  const ok = [{ text: "Tổng thống Mỹ tuyên bố sẽ áp thuế mới lên hàng nhập khẩu," }, { text: "bắt đầu từ tuần sau," }, { text: "theo văn phòng báo chí." }];
  assert.equal(pickShortCut(ok, 2).n, 2);
});

test("pickShortCut: kiểm toàn bộ phần bị bỏ và động từ tường thuật (5 ca Review)", () => {
  const L = (...t) => t.map((text) => ({ text }));
  // Lavrov: giữ "tuyên bố," thì mất vế điều kiện → nới đủ 3 đoạn, không cắt
  const lavrov = pickShortCut(L("Ngoại trưởng Nga Lavrov tuyên bố,", "Moscow sẵn sàng ký ngay thỏa thuận hòa bình,", "khi Kyiv rút quân khỏi các vùng đã bị chiếm đóng."), 2);
  assert.ok(lavrov.n === 3 && !lavrov.unsafe);
  // Peskov: "cho biết," là động từ tường thuật; nội dung bị bỏ có "do" + "khi"
  const peskov = pickShortCut(L("Người phát ngôn Điện Kremlin Peskov cho biết,", "Nga bác bỏ đề xuất ngừng bắn trên bộ vào dịp cuối năm,", "do Mỹ chưa đưa ra bảo đảm an ninh,", "khi chưa có lệnh ngừng bắn đối ứng."), 2);
  assert.ok(peskov.unsafe);
  // Iran: "nếu" ở đoạn cuối trong 4 đoạn
  const iran = pickShortCut(L("Tehran tuyên bố sẽ tiếp tục làm giàu urani ở mức hiện nay,", "phục vụ mục đích dân sự theo như phía Iran khẳng định,", "và sẽ không đóng eo biển,", "nếu các lệnh trừng phạt mới không được áp dụng."), 2);
  assert.ok(iran.unsafe);
  // Israel: "trừ phi" ở đoạn cuối
  const lebanon = pickShortCut(L("Israel nói sẽ không rút quân khỏi miền nam Liban sau chiến dịch,", "kể cả khi lực lượng Liban triển khai trở lại,", "trừ phi Hezbollah giải giáp hoàn toàn."), 2);
  assert.ok(lebanon.unsafe || lebanon.n === 3);
  // "ngay cả khi" ở đoạn bị bỏ
  const evenIf = pickShortCut(L("Washington cam kết tiếp tục viện trợ quân sự cho Kyiv trong năm tới,", "bao gồm cả hệ thống phòng không tầm xa,", "ngay cả khi Quốc hội bất đồng về ngân sách,", "theo quan chức cấp cao."), 2);
  assert.ok(evenIf.unsafe || evenIf.n >= 3);
});

test("applyWordBudget: bỏ nguyên câu background/watch_next trước, giữ title/body/mỗi bên parties/analysis/câu rào đón", async () => {
  const { applyWordBudget } = await import("../src/script/template.mjs");
  const it = (section, text, unit, extra = {}) => ({ section, topic_id: "t", text, source_ids: [], overlay: { type: "none" }, unit, ...extra });
  const items = [
    it("title", "Tin số 1: Một.", "u0"), it("body", "Nội dung chính của tin này khá dài.", "u1"),
    it("background", "Bối cảnh một có nhiều chữ hơn mức cần thiết rất nhiều.", "u2"), it("background", "Bối cảnh hai cũng dài tương tự như câu trước đó nhiều.", "u3"),
    it("parties", "Phía A: lập trường của A.", "u4", { overlay: { party: "A" } }), it("parties", "Phía A: thêm một câu nữa của A khá dài dòng.", "u5", { overlay: { party: "A" } }),
    it("parties", "Phía B: lập trường của B.", "u6", { overlay: { party: "B" } }),
    it("analysis", "Nhận định: chưa có xác nhận độc lập về việc này.", "u7"),
    it("watch_next", "Cần theo dõi: diễn biến tiếp theo của vụ việc.", "u8"),
  ];
  const total = (x) => x.reduce((n, i) => n + i.text.split(/\s+/).length, 0);
  const r = applyWordBudget(items, 30);
  const secs = r.items.map((x) => x.section);
  for (const s of ["title", "body", "analysis"]) assert.ok(secs.includes(s), s);
  assert.deepEqual(r.items.filter((x) => x.section === "parties").map((x) => x.overlay.party).filter((v, i, a) => a.indexOf(v) === i), ["A", "B"]);
  assert.ok(!secs.includes("background") && !secs.includes("watch_next"));
  assert.ok(r.items.every((x) => items.some((o) => o.text === x.text)), "không viết lại chữ");
  assert.equal(r.budgetDropped.filter((d) => d.section === "background").length, 2);
  assert.equal(r.words, total(r.items));
  // ngân sách rộng: không bỏ gì
  assert.equal(applyWordBudget(items, 999).budgetDropped.length, 0);
  // thứ tự bỏ: dừng ngay khi đủ ngân sách (từ cuối lên đầu)
  const r2 = applyWordBudget(items, total(items) - 5);
  assert.equal(r2.budgetDropped.length, 1); assert.equal(r2.budgetDropped[0].section, "background"); assert.match(r2.budgetDropped[0].text, /hai/);
});

test("validateScript short: 3 đoạn body chỉ hợp lệ với tin short_extended", async () => {
  const { buildScript } = await import("../src/script/build.mjs");
  const { validateScript } = await import("../src/script/validate.mjs");
  assert.equal(typeof validateScript, "function");
  // kiểm qua checkOrder: dùng script giả tối thiểu với partial=false sẽ báo nhiều lỗi khác; chỉ lọc lỗi order của topic
  const mk = (n) => ({ schema: "openreup.politics-script/2", format: "short", topics: [], segments: [{ id: "a", section: "title", topic_id: "t", text: "Tin.", source_ids: [], visual: { ref: "x", motion: "still" } }, ...Array.from({ length: n }, (_, i) => ({ id: `b${i}`, section: "body", topic_id: "t", text: "Câu.", source_ids: ["s"], visual: { ref: "x", motion: "still" } }))], visuals: [] });
  const ord = (n, ext) => validateScript(mk(n), { format: "short", extendedTopics: ext, partial: false }).errors.filter((e) => e.code === "order" && e.at === "topic:t").length;
  assert.equal(ord(2, []), 0); assert.equal(ord(3, []), 1); assert.equal(ord(3, ["t"]), 0); assert.equal(ord(4, ["t"]), 1);
  void buildScript;
});

test("S1: 'nhưng' nằm giữa phần bị bỏ (cả hai vế cùng bỏ) không chặn — ca thật ukraine-peace-talks-prisoner-swap", () => {
  const t = mkTopic("Đặc phái viên Steve Witkoff và Jared Kushner lần đầu báo cáo kín trước Ủy ban Đối ngoại Thượng viện Mỹ về đàm phán Nga–Ukraine; ông Kushner nói có \"tiến triển rất, rất tích cực\" nhưng Ngoại trưởng Rubio thừa nhận thỏa hiệp vẫn \"khó nắm bắt\". Cùng lúc, trợ lý Medinsky nói Kyiv chỉ chọn 117 tù binh.");
  const r = dropCopiedShort(topicItems(t, 1, "short"), NOCOPY, t);
  assert.ok(!r.unsafe && r.cut, JSON.stringify(r));
  assert.match(bodyOf(r).join(" "), /Nga–Ukraine\.$/);
  // 'nhưng' mở ngay chunk bị bỏ đầu tiên (đối lập với phần giữ) vẫn phải chặn/nới
  const L = (...x) => x.map((text) => ({ text }));
  const k = pickShortCut(L("Mỹ tuyên bố sẽ tiếp tục viện trợ quân sự cho Ukraine trong năm tới,", "bao gồm cả hệ thống phòng không tầm xa,", "nhưng Quốc hội chưa thông qua ngân sách.", "theo nguồn tin."), 2);
  assert.ok(k.extended || k.unsafe);
});

test("S1: tin short_unsafe_cut không bị báo thêm lỗi order '> 3 đoạn' (chỉ một lỗi do build ghi)", () => {
  const mk = () => { const s = goodScript(); const seg = s.segments.find((x) => x.section === "body"); const idx = s.segments.indexOf(seg); s.segments.splice(idx, 1, ...[0, 1, 2, 3].map((i) => ({ ...structuredClone(seg), id: `${seg.id}-${i}`, text: `${seg.text} ${i}` }))); return s; };
  const base = check(mk());
  assert.ok(base.errors.some((e) => e.code === "order" && /tối đa 3 đoạn/.test(e.message)), JSON.stringify(base.errors));
  const quiet = check(mk(), { unsafeTopics: ["t"] });
  assert.ok(!quiet.errors.some((e) => e.code === "order" && /đoạn body/.test(e.message)), JSON.stringify(quiet.errors));
});

test("S2: 'sau khi', 'từ khi', 'trước khi', 'khi đó', 'song phương', 'song song' không còn là từ giới hạn", () => {
  const L = (...x) => x.map((text) => ({ text }));
  for (const w of ["sau khi hai bên gặp nhau tại Geneva.", "từ khi chiến sự bùng phát.", "trước khi hội nghị khai mạc.", "khi đó Moscow đã rút quân.", "trong khuôn khổ đối thoại song phương.", "và song song với đó là các cuộc đàm phán."]) {
    const k = pickShortCut(L("Tổng thống Mỹ tuyên bố sẽ áp thuế mới lên hàng nhập khẩu từ châu Âu,", "bắt đầu từ tuần sau theo văn phòng báo chí,", w), 2);
    assert.ok(!k.unsafe && !k.extended, `${w} → ${JSON.stringify(k)}`);
  }
  // vẫn chặn: 'khi' đơn lẻ, 'song' đơn lẻ
  for (const w of ["khi Kyiv rút quân khỏi vùng chiếm đóng.", "song Moscow chưa phản hồi."]) {
    const k = pickShortCut(L("Tổng thống Mỹ tuyên bố sẽ áp thuế mới lên hàng nhập khẩu từ châu Âu,", "bắt đầu từ tuần sau theo văn phòng báo chí,", w), 2);
    assert.ok(k.extended || k.unsafe, w);
  }
});

// ---- câu disputed (Tester A3-01) ----
const DISP_TEXT = "Số người chết được cập nhật tăng dần và khác nhau giữa các nguồn.";
const DISP_FIG = "Reuters: ≥21 (15:39 giờ VN 2/12, chỉ tiêu đề); BBC: ≥25 (07:15 giờ VN 3/12). Tất cả dẫn lời quan chức Ukraine, chưa kiểm chứng độc lập.";
const dispTopic = (extra = {}) => ({ ...mkTopic("Một câu tóm tắt ngắn gọn về sự kiện."), shortTitle: "Tin D", facts: [{ text: DISP_TEXT, status: "disputed", figures: DISP_FIG, source_ids: ["s1"] }, { text: "Một fact khác đã xác nhận.", status: "confirmed", source_ids: ["s2"] }], ...extra });
const spoken = (items, only) => items.filter(only ?? (() => true)).map((x) => x.text).join(" ");

test("topicItems: câu disputed lấy nguyên văn text + figures (long), text + câu 'chưa kiểm chứng' cuối (short); không đưa fact khác", () => {
  const long = topicItems(dispTopic(), 1, "long"), short = topicItems(dispTopic(), 1, "short");
  const L = spoken(long, (x) => x.disputed), S = spoken(short, (x) => x.disputed);
  assert.ok(L.includes(DISP_TEXT) && L.includes("Reuters: ≥21 (15:39 giờ VN 2/12, chỉ tiêu đề); BBC: ≥25 (07:15 giờ VN 3/12).") && L.includes("chưa kiểm chứng độc lập."));
  assert.ok(S.includes(DISP_TEXT) && S.includes("Tất cả dẫn lời quan chức Ukraine, chưa kiểm chứng độc lập.") && !S.includes("Reuters"));
  assert.ok(!L.includes("fact khác") && long.filter((x) => x.disputed).every((x) => x.section === "body" && x.source_ids.join() === "s1"));
  assert.equal(topicItems(mkTopic("Một câu ngắn."), 1, "long").filter((x) => x.disputed).length, 0);
});

test("câu disputed không bao giờ bị bỏ: applyWordBudget ngân sách 0, dropCopied trùng nguồn, dropCopiedShort", () => {
  const items = topicItems(dispTopic({ background: "Bối cảnh khá dài để bị bỏ khi vượt ngân sách của tin này." }), 1, "long");
  const r = applyWordBudget(items, 0);
  assert.ok(r.items.filter((x) => x.disputed).length === items.filter((x) => x.disputed).length);
  assert.ok(r.budgetDropped.every((d) => !d.text.includes("khác nhau giữa các nguồn")));
  // trùng ≥ 8 từ với nguồn: câu disputed vẫn được giữ (validator báo dup8 để Research sửa)
  const corpus = ngramSet([DISP_TEXT]);
  const kept = dropCopied(topicItems(dispTopic(), 1, "long"), corpus, dispTopic());
  assert.ok(spoken(kept.items).includes(DISP_TEXT));
  const sh = dropCopiedShort(topicItems(dispTopic(), 1, "short"), NOCOPY, dispTopic());
  assert.ok(spoken(sh.items, (x) => x.disputed).includes("chưa kiểm chứng độc lập."));
  assert.ok(sh.items.filter((x) => x.section === "body" && !x.disputed).length <= 2);
  assert.ok(sh.items.at(-1).disputed, "câu disputed đứng sau các câu body thường");
});

test("applyWordBudget: câu rào đón 'trái ngược/mâu thuẫn/khác nhau giữa' ở phần parties/analysis không bị bỏ", () => {
  const it = (section, text, unit, extra = {}) => ({ section, topic_id: "t", text, source_ids: [], overlay: { type: "none" }, unit, ...extra });
  const items = [it("title", "Tin số 1: Một.", "u0"), it("body", "Nội dung chính.", "u1"), it("analysis", "Nhận định đầu tiên khá dài dòng văn tự.", "u2"), it("analysis", "Hai bên đưa số liệu trái ngược nhau về vụ này.", "u3"), it("analysis", "Các nguồn mâu thuẫn về số người chết trong vụ này.", "u4"), it("analysis", "Con số khác nhau giữa các nguồn tin tức.", "u5"), it("analysis", "Một câu nhận định thường có thể bỏ được.", "u6")];
  const r = applyWordBudget(items, 0);
  assert.deepEqual(r.items.map((x) => x.unit), ["u0", "u1", "u2", "u3", "u4", "u5"]);
});

test("assignVisuals: không đổi hình giữa câu khi còn cách cắt ở ranh giới câu", () => {
  const mk = (text) => ({ section: "body", topic_id: "t", text, source_ids: [], overlay: { type: "none" } });
  // 3 câu, mỗi câu 2 đoạn ≈ 3,6 s; cắt cảnh sau đoạn 1 của câu (giữa câu) làm cảnh 3,6 s, bị phạt; cắt ở hết câu cho cảnh 7,2 s hợp khung
  const items = ["Một đoạn đầu của câu thứ nhất gồm khá nhiều chữ,", "một đoạn sau của câu thứ nhất cũng gồm khá nhiều chữ.", "Một đoạn đầu của câu thứ hai gồm khá nhiều chữ,", "một đoạn sau của câu thứ hai cũng gồm khá nhiều chữ.", "Một đoạn đầu của câu thứ ba gồm khá nhiều chữ,", "một đoạn sau của câu thứ ba cũng gồm khá nhiều chữ."].map(mk);
  const durations = items.map(() => 3.6);
  const { items: out } = assignVisuals(items, [], { durations });
  out.forEach((x, i) => { if (i && !/[.!?…]$/.test(out[i - 1].text)) assert.equal(x.visual.ref, out[i - 1].visual.ref, `đổi hình giữa câu tại ${i}`); });
});

// ---- Review 1cf9f98: phạt cắt giữa câu không được làm mất ảnh; cờ disputed tính lại từ brief; dropRaw ----
test("assignVisuals: phạt đổi hình giữa câu không làm bỏ sót hình (mỗi hình chưa dùng đáng giá hơn một lần cắt giữa câu)", () => {
  const mk = (i) => ({ section: "body", topic_id: "t", text: i % 2 ? `Mệnh đề số ${i} chưa xong,` : `Mệnh đề số ${i} đã xong.`, source_ids: ["s1"], overlay: { type: "none" } });
  const items = Array.from({ length: 20 }, (_, i) => mk(i + 1));
  const visuals = Array.from({ length: 8 }, (_, i) => ({ id: `v${i}`, depicts: "", match: "event" }));
  const durations = items.map(() => 2.5);
  const used = (ids) => new Set(ids).size;
  const out = assignVisuals(structuredClone(items), visuals, { durations });
  const refs = out.items.map((x) => x.visual.ref);
  assert.equal(used(refs.filter((r) => r.startsWith("v"))), 8, "dùng đủ 8 hình");
});

test("validateScript: cờ disputed do segment tự gắn không được miễn giới hạn body short; chỉ miễn khi lời nằm trong fact disputed của brief", () => {
  const body = (id, text, extra = {}) => mkSeg(id, "body", text, "v1", { duration: 4, ...extra });
  const mk = () => {
    const s = goodScript();
    s.segments.push(body("t-s4", "Câu thân bài thứ ba nói thêm."), body("t-s5", "Các nguồn đưa số khác nhau và chưa kiểm chứng độc lập.", { disputed: true }));
    return s;
  };
  const orderErr = (r) => r.errors.filter((e) => e.code === "order");
  assert.ok(orderErr(validateScript(mk(), { brief: miniBrief, format: "short" })).length, "không có fact disputed trong brief: cờ tự gắn không được tin");
  const brief = { topics: [{ ...miniBrief.topics[0], facts: [{ status: "disputed", text: "Các nguồn đưa số khác nhau và chưa kiểm chứng độc lập.", figures: "" }] }] };
  const s = mk(); s.segments.splice(2, 1); // còn 2 body thường + 1 disputed
  assert.deepEqual(orderErr(validateScript(s, { brief, format: "short" })), []);
});

test("dropRaw (qua dropCopied): câu thường chung vùng trùng 8 từ với câu disputed vẫn bị bỏ, câu disputed được giữ", () => {
  const topic = { id: "t", facts: [], quotes: [], sources: [] };
  const item = (section, text, extra = {}) => ({ section, topic_id: "t", text, source_ids: ["s1"], overlay: { type: "none" }, unit: `u${text.length}`, ...extra });
  const items = [item("title", "Tin số một."), item("body", "Câu mở đầu alpha beta gamma delta."), item("body", "epsilon zeta eta theta iota.", { disputed: true })];
  const corpus = ngramSet(["alpha beta gamma delta epsilon zeta eta theta iota"]);
  const r = dropCopied(items, corpus, topic);
  assert.deepEqual(r.items.map((x) => x.text), ["Tin số một.", "epsilon zeta eta theta iota."]);
  assert.equal(r.dropped.length, 1);
});

test("disputedChunks: câu số liệu dài tách ở ';' và ':' (không đổi chữ), mỗi đoạn ≤ giới hạn, câu ngắn giữ nguyên", () => {
  const w = (t) => t.trim().split(/\s+/).length;
  const text = "Reuters: ≥21 (15:39 giờ VN 2/12, chỉ tiêu đề); France 24 dẫn Bộ trưởng Nội vụ Vyhivskyi: 24 chết, 90 bị thương (cập nhật 2/12); SCMP: ≥24; BBC: ≥25 (07:15 giờ VN 3/12).";
  const parts = disputedChunks(text);
  assert.equal(parts.join(" "), text);
  assert.ok(parts.every((p) => w(p) <= DISPUTED_MAX_WORDS), JSON.stringify(parts));
  assert.deepEqual(parts, ["Reuters: ≥21 (15:39 giờ VN 2/12, chỉ tiêu đề);", "France 24 dẫn Bộ trưởng Nội vụ Vyhivskyi:", "24 chết, 90 bị thương (cập nhật 2/12);", "SCMP: ≥24; BBC: ≥25 (07:15 giờ VN 3/12)."]);
  assert.deepEqual(disputedChunks("Hai bên đưa ra thông tin trái ngược."), ["Hai bên đưa ra thông tin trái ngược."]);
  const noPunct = "một hai ba bốn năm sáu bảy tám chín mười mười_một mười_hai.";
  assert.equal(disputedChunks(noPunct).join(" "), noPunct);
  assert.ok(disputedChunks(noPunct).every((p) => w(p) <= 18), "không có ; : thì chia như câu thường");
});

test("disputedChunks không tách ; hoặc : nằm trong ngoặc đơn, không đổi chữ", () => {
  const t = "Reuters: ≥21 (cập nhật: 15:39 giờ VN; chỉ tiêu đề) theo hãng tin quốc tế; France 24 dẫn Bộ trưởng Nội vụ cho biết con số này còn thay đổi";
  const parts = disputedChunks(t);
  assert.equal(parts.join(" "), t);
  for (const p of parts) assert.equal((p.match(/\(/g) ?? []).length, (p.match(/\)/g) ?? []).length, `ngoặc lệch: ${p}`);
  assert.ok(parts.length >= 2);
  assert.ok(parts.some((p) => p.includes("15:39 giờ VN; chỉ tiêu đề)")), "dấu ; trong ngoặc bị tách");
});

test("validateScript: tin agy (llm) có fact disputed trong brief mà thiếu câu nêu tranh cãi → disputed_missing; đủ câu → qua; template không bị luật này", () => {
  const disputedBrief = { topics: [{ ...miniBrief.topics[0], facts: [{ status: "disputed", text: "Reuters: ≥21; BBC: ≥25 người chết.", figures: "", source_ids: ["s1"] }] }] };
  const llm = () => { const s = goodScript(); s.script_mode = "llm"; s.script_mode_reason = ""; s.topics[0].script_mode = "llm"; s.topics[0].reason = ""; return s; };
  const missing = (r) => r.errors.filter((e) => e.code === "disputed_missing");
  // chiều 1: thiếu → lỗi
  assert.equal(missing(validateScript(llm(), { brief: disputedBrief, format: "short" })).length, 1);
  // chiều 2a: có câu nêu chưa kiểm chứng → qua
  const ok = llm(); ok.segments.push(mkSeg("t-s9", "body", "Số người chết giữa các nguồn khác nhau giữa Reuters và BBC, chưa kiểm chứng độc lập.", "v1", { duration: 4 }));
  assert.deepEqual(missing(validateScript(ok, { brief: disputedBrief, format: "short" })), []);
  // chiều 2b: lấy nguyên văn fact disputed → qua
  const verbatim = llm(); verbatim.segments.push(mkSeg("t-s9", "body", "Reuters: ≥21; BBC: ≥25 người chết.", "v1", { duration: 4 }));
  assert.deepEqual(missing(validateScript(verbatim, { brief: disputedBrief, format: "short" })), []);
  // không có fact disputed trong brief → không đòi; tin template → không áp dụng luật
  assert.deepEqual(missing(validateScript(llm(), { brief: miniBrief, format: "short" })), []);
  assert.deepEqual(missing(validateScript(goodScript(), { brief: disputedBrief, format: "short" })), []);
});

test("buildScript: lowerThird=false → 0 lớp lower_third ở long và short, vẫn qua validator, giữ tên bên; mặc định/true giữ nguyên như cũ", async () => {
  const count = (script) => script.segments.filter((s) => s.overlay?.type === "lower_third").length;
  for (const format of ["long", "short"]) {
    const def = await buildScript({ brief, format });
    const on = await buildScript({ brief, format, lowerThird: true });
    const off = await buildScript({ brief, format, lowerThird: false });
    assert.ok(count(def.script) > 0, `${format}: mặc định có lower_third`);
    assert.deepEqual(on.script.segments, def.script.segments, `${format}: lowerThird=true giống mặc định`);
    assert.equal(count(off.script), 0, `${format}: tắt cờ không còn lower_third`);
    assert.deepEqual(off.errors, def.errors, `${format}: tắt cờ không thêm/bớt lỗi validator so với mặc định`);
    assert.ok(!off.errors.some((e) => e.code === "overlay"), `${format}: không lỗi overlay`);
    assert.deepEqual(off.script.segments.map((s) => s.text), def.script.segments.map((s) => s.text), `${format}: lời đọc không đổi`);
    if (format === "long") assert.ok(off.script.segments.some((s) => s.section === "parties" && s.overlay.party), "giữ overlay.party");
  }
});

test("validateScript: opts.lowerThird=false mà còn lớp lower_third → lỗi overlay", async () => {
  const { script } = await buildScript({ brief, format: "short" });
  assert.ok(validateScript(script, { brief, format: "short", lowerThird: false }).errors.some((e) => e.code === "overlay"));
});
