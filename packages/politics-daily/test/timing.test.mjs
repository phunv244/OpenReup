import test from "node:test";
import assert from "node:assert/strict";
import { TIMING_DEFAULTS, JUNO_TIMING, applyPronunciations, planSceneTiming, rateFactor, resolveTiming, targetOf } from "../src/script-video/timing.mjs";
import { chunkSubtitlePhrases } from "../src/video/subtitle-phrase.mjs";
import { mergeShortCues, sceneCues } from "../src/video/overlay-plan.mjs";
import { shownSubtitle } from "../src/video/overlay-generic.mjs";
import { checkSpeechFields } from "../src/script-video/input.mjs";

const sum = (a) => a.reduce((x, y) => x + y, 0);

test("planSceneTiming: mặc định lõi = hành vi cũ (không nghỉ thêm, đuôi 0)", () => {
  const p = planSceneTiming({ sentenceSecs: [3, 4, 2] });
  assert.deepEqual(p.gaps, [0, 0, 0]); assert.equal(p.padSec, 0); assert.equal(p.totalSec, 9);
});

test("planSceneTiming: Juno — nghỉ cảnh 0,8 s, nghỉ câu 0,2 s, khớp độ dài kịch bản, không cắt lời", () => {
  const p = planSceneTiming({ sentenceSecs: [4, 4, 4, 4], targetSec: 22, timing: JUNO_TIMING });
  assert.ok(Math.abs(p.totalSec - 22) < 1e-6, String(p.totalSec));
  assert.ok(p.gaps.slice(0, -1).every((g) => g >= 0.2 && g <= 0.8) && p.gaps.at(-1) === 0);
  assert.ok(p.padSec >= 0.8);
  assert.ok(Math.abs(p.voiceSec + sum(p.gaps) + p.padSec - p.totalSec) < 1e-6);
});

test("planSceneTiming: lời đọc dài hơn đích thì không cắt; cảnh cuối có đuôi ≥ fade_out", () => {
  const p = planSceneTiming({ sentenceSecs: [20, 20], targetSec: 22, timing: JUNO_TIMING, isLast: true });
  assert.equal(p.voiceSec, 40); assert.ok(p.totalSec >= 40 + 0.2 + 1 - 1e-6); assert.ok(p.padSec >= 1);
  const q = planSceneTiming({ sentenceSecs: [2], targetSec: 1, timing: { ...JUNO_TIMING, scene_gap_sec: 0.3 }, isLast: true });
  assert.equal(q.padSec, 1);
});

test("planSceneTiming: minSec nâng tổng; phần dư vượt trần nghỉ câu thành đuôi im lặng", () => {
  const p = planSceneTiming({ sentenceSecs: [1, 1], targetSec: 20, timing: JUNO_TIMING });
  assert.equal(p.gaps[0], 0.8); assert.ok(Math.abs(p.totalSec - 20) < 1e-6); assert.ok(p.padSec > 15);
  assert.equal(planSceneTiming({ sentenceSecs: [1], minSec: 3 }).totalSec, 3);
});

test("targetOf: duration_sec đặt tay luôn thắng; meta.target_sec chỉ khi duration_mode script", () => {
  assert.equal(targetOf({ duration_sec: 7, meta: { target_sec: 20 } }, JUNO_TIMING), 7);
  assert.equal(targetOf({ duration_sec: null, meta: { target_sec: 20 } }, JUNO_TIMING), 20);
  assert.equal(targetOf({ duration_sec: null, meta: { target_sec: 20 } }, TIMING_DEFAULTS), null);
});

test("resolveTiming: hợp nhất với base, báo lỗi có vị trí, bỏ qua khoá lạ", () => {
  assert.deepEqual(resolveTiming(undefined).timing, TIMING_DEFAULTS);
  assert.equal(resolveTiming({ scene_gap_sec: 1.5, xyz: 1 }, JUNO_TIMING).timing.scene_gap_sec, 1.5);
  const r = resolveTiming({ scene_gap_sec: -1, duration_mode: "x", fade_out_sec: "a" });
  assert.equal(r.errors.length, 3); assert.ok(r.errors[0].startsWith("timing.scene_gap_sec"));
  assert.equal(resolveTiming([]).errors.length, 1);
});

test("applyPronunciations: khớp nguyên từ, không phân biệt hoa/thường; không đổi chữ khác", () => {
  const m = { Ukrenergo: "U-cren-ner-gô" };
  assert.equal(applyPronunciations("Công ty Ukrenergo cho biết. ukrenergo!", m), "Công ty U-cren-ner-gô cho biết. U-cren-ner-gô!");
  assert.equal(applyPronunciations("Ukrenergos", m), "Ukrenergos");
  assert.equal(applyPronunciations("abc", undefined), "abc");
});

test("rateFactor", () => { assert.equal(rateFactor("-10%"), 0.9); assert.equal(rateFactor("+0%"), 1); assert.equal(rateFactor("lạ"), 1); assert.equal(rateFactor(undefined), 1); });

test("chunkSubtitlePhrases: không ngắt giữa cụm 'lý do', 'giấu tên', 'ba tiếng', 'chip của Nvidia'; không khối 1 từ", () => {
  const cases = ["Ông Lavrov của Nga nói có mọi lý do để tin rằng Kyiv đã chuẩn bị tấn công trước.", "Một quan chức giấu tên cho biết cuộc họp kéo dài ba tiếng liên tục tại Brussels hôm qua.", "Washington đã cấm xuất khẩu chip của Nvidia sang nhiều nước trong khu vực Trung Đông.", "Công ty điện lực Ukrenergo cho biết hệ thống đã được khôi phục sau vụ tấn công."];
  for (const t of cases) {
    const c = chunkSubtitlePhrases(t, 700);
    assert.equal(c.join(" "), t);
    for (const bad of ["lý|do", "giấu|tên", "ba|tiếng", "của|Nvidia"]) { const [a, b] = bad.split("|"); assert.ok(!c.some((x, i) => x.endsWith(a) && c[i + 1]?.startsWith(b)), `${bad} bị ngắt: ${c.join(" / ")}`); }
    assert.ok(c.length < 2 || c.every((x) => x.split(" ").length > 1), `khối 1 từ: ${c.join(" / ")}`);
  }
});

test("mergeShortCues: gộp khối ngắn vào khối kề cùng câu; tắt khi minSec=0; không gộp khác câu", () => {
  const cues = [{ from: 0, to: 0.5, text: "Ukrenergo", seg: 0 }, { from: 0.5, to: 3, text: "cho biết hệ thống đã phục hồi", seg: 0 }, { from: 3.2, to: 3.6, text: "Ngắn", seg: 1 }];
  assert.deepEqual(mergeShortCues(cues, 0), cues);
  const m = mergeShortCues(cues, 1, 2000);
  assert.equal(m.length, 2); assert.equal(m[0].text, "Ukrenergo cho biết hệ thống đã phục hồi"); assert.equal(m[0].from, 0); assert.equal(m[0].to, 3);
  assert.equal(m[1].text, "Ngắn");
});

test("sceneCues: cue dời đúng seg.gap (nghỉ sau câu trước); không cue nằm trong khoảng nghỉ", () => {
  const sc = { meta: { segments: [{ text: "Câu một ở đây.", duration: 2, gap: 0.5 }, { text: "Câu hai ở đây.", duration: 2, gap: 0 }] } };
  const c = sceneCues(sc);
  const two = c.filter((x) => x.text.startsWith("Câu hai"));
  assert.ok(two.length && Math.abs(two[0].from - 2.5) < 1e-6, JSON.stringify(c));
});

test("shownSubtitle: ';' cuối khối hiển thị thành ','", () => { assert.equal(shownSubtitle("Nga tấn công;"), "Nga tấn công,"); assert.equal(shownSubtitle("A; B"), "A; B"); });

test("checkSpeechFields: tts_text phải cùng số câu; pronunciations không làm đổi số câu; timing sai báo lỗi", () => {
  const ok = { scenes: [{ narration: "Một. Hai.", tts_text: "Một. Hai." }], pronunciations: { A: "ây" } };
  assert.deepEqual(checkSpeechFields(ok), []);
  assert.equal(checkSpeechFields({ scenes: [{ narration: "Một. Hai.", tts_text: "Một." }] }).length, 1);
  assert.equal(checkSpeechFields({ scenes: [{ narration: "A b." }], pronunciations: { A: "x. y" } }).length, 1);
  assert.equal(checkSpeechFields({ scenes: [{ narration: "A." }], pronunciations: { A: 5 } }).length, 1);
  assert.equal(checkSpeechFields({ scenes: [{ narration: "A." }], timing: { scene_gap_sec: 99 } }).length, 1);
});

import { checkRate } from "../src/script-video/timing.mjs";
test("checkRate: ±50 nhận; ngoài ±50 hoặc sai dạng bị từ chối", () => {
  for (const ok of ["-50%", "+50%", "-10%", "+0%"]) assert.equal(checkRate(ok), null, ok);
  for (const bad of ["+999%", "-60%", "+51%", "10%", "abc", 5, null]) assert.ok(checkRate(bad), String(bad));
});

test("chunkSubtitlePhrases: 'của' không đứng cuối khối, vẫn giữ 'của Nvidia' liền", () => {
  for (const t of ["Báo cáo của ủy ban cho biết hệ thống điện của Ukraine đã bị tấn công nặng nề trong đêm qua, theo đại diện của Bộ Quốc phòng Nga.", "Đại diện của Bộ Quốc phòng Nga nói rằng đòn tấn công của lực lượng Nga nhằm vào các trạm biến áp và nhà máy điện lớn."]) {
    const c = chunkSubtitlePhrases(t);
    assert.equal(c.join(" "), t);
    assert.ok(c.every((x) => !/(^|\s)của$/.test(x)), c.join(" / "));
  }
});
