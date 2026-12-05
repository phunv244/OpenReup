/** Vòng v2.2 làm lại: khớp tốc độ đọc theo cảnh, phụ đề ≥ subtitle_min_sec, nhãn/ghi công trong credits.json. */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { JUNO_TIMING, TIMING_DEFAULTS, fitSceneSpeech, planSceneTiming, resolveTiming } from "../src/script-video/timing.mjs";
import { FPS, sceneCues, stretchShortCues } from "../src/video/overlay-plan.mjs";
import { chunkSubtitlePhrases } from "../src/video/subtitle-phrase.mjs";
import { narrateScenes, tempoClip } from "../src/script-video/narrate.mjs";
import { onScreenCredit } from "../src/script-video/media.mjs";
import { planSceneOverlays } from "../src/video/overlay-generic.mjs";
import { SAMPLE_RATE } from "../src/video/audio.mjs";

const hasFfmpeg = (() => { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();
const J = { ...JUNO_TIMING };

// ───── (b) fitSceneSpeech ─────
test("fitSceneSpeech: tắt khi fit_speech=false, duration_mode natural hoặc không có độ dài đích", () => {
  for (const timing of [{ ...J, fit_speech: false }, { ...J, duration_mode: "natural" }, TIMING_DEFAULTS]) assert.equal(fitSceneSpeech({ sentenceSecs: [3, 4], targetSec: 20, timing }).reason, "off");
  assert.equal(fitSceneSpeech({ sentenceSecs: [3, 4], targetSec: null, timing: J }).factor, 1);
  assert.equal(fitSceneSpeech({ sentenceSecs: [], targetSec: 10, timing: J }).factor, 1);
});

test("fitSceneSpeech: dư nằm trong sức chứa của nghỉ câu + đuôi thì giữ nguyên tốc độ", () => {
  const r = fitSceneSpeech({ sentenceSecs: [4, 4, 4], targetSec: 14.5, timing: J, baseTempo: 0.9 });
  assert.equal(r.factor, 1); assert.equal(r.reason, "fits"); assert.ok(r.tailSec <= J.max_tail_sec);
});

test("fitSceneSpeech: lời ngắn hơn đích nhiều → làm chậm trong giới hạn, im lặng cuối ≤ 1,2 s, tốc độ cuối ≥ fit_min_tempo", () => {
  const r = fitSceneSpeech({ sentenceSecs: [3, 4, 4, 3, 3], targetSec: 22, timing: J, baseTempo: 0.9 });
  assert.equal(r.reason, "slow"); assert.ok(r.factor < 1 && r.factor >= 0.75 / 0.9 - 1e-9);
  assert.ok(Math.abs(r.tempo - 0.9 * r.factor) < 0.002); assert.ok(r.tempo >= J.fit_min_tempo - 1e-9 && r.tempo <= J.fit_max_tempo + 1e-9);
  assert.equal(r.clamped, false); assert.ok(r.tailSec <= J.max_tail_sec, String(r.tailSec));
  const p = planSceneTiming({ sentenceSecs: [3, 4, 4, 3, 3].map((x) => x / r.factor), targetSec: 22, timing: J });
  assert.ok(Math.abs(p.totalSec - 22) < 0.01, String(p.totalSec));
});

test("fitSceneSpeech: chạm giới hạn thì kẹp và báo clamped (đuôi còn dài để cảnh báo), không vượt ±50 % / atempo 0,5–2", () => {
  const r = fitSceneSpeech({ sentenceSecs: [5, 5], targetSec: 25, timing: J, baseTempo: 0.9 });
  assert.equal(r.clamped, true); assert.ok(Math.abs(r.tempo - 0.75) < 0.01); assert.ok(r.tailSec > J.max_tail_sec);
  for (const base of [0.5, 0.9, 1, 1.5]) for (const target of [3, 12, 45]) {
    const x = fitSceneSpeech({ sentenceSecs: [5, 5], targetSec: target, timing: { ...J, fit_min_tempo: 0.5, fit_max_tempo: 1.5 }, baseTempo: base });
    assert.ok(x.factor >= 0.5 && x.factor <= 2); assert.ok(x.tempo >= 0.5 - 0.005 && x.tempo <= 1.5 + 0.005, `${base}/${target}: ${x.tempo}`);
  }
});

test("fitSceneSpeech: lời dài hơn đích → tăng tốc vừa đủ (không cắt lời), kẹp ở fit_max_tempo", () => {
  const r = fitSceneSpeech({ sentenceSecs: [6, 6], targetSec: 11.8, timing: J, baseTempo: 0.9 });
  assert.equal(r.reason, "fast"); assert.ok(r.factor > 1 && r.tempo <= J.fit_max_tempo + 1e-9);
  assert.equal(fitSceneSpeech({ sentenceSecs: [9, 9], targetSec: 15, timing: J, baseTempo: 0.9 }).clamped, true);
});

test("fitSceneSpeech: cảnh cuối (có fade) không bị ràng buộc đuôi: không làm chậm quá mức", () => {
  const r = fitSceneSpeech({ sentenceSecs: [1, 1], targetSec: 5, timing: J, isLast: true });
  assert.equal(r.factor, 1);
});

test("resolveTiming: fit_speech/fit_min_tempo/fit_max_tempo/max_tail_sec đúng kiểu và khoảng", () => {
  const ok = resolveTiming({ fit_speech: false, fit_min_tempo: 0.5, fit_max_tempo: 1.5, max_tail_sec: 2 }, J);
  assert.deepEqual(ok.errors, []); assert.equal(ok.timing.fit_speech, false); assert.equal(ok.timing.fit_min_tempo, 0.5);
  for (const bad of [{ fit_speech: "yes" }, { fit_min_tempo: 0.4 }, { fit_min_tempo: 1.2 }, { fit_max_tempo: 0.9 }, { fit_max_tempo: 2 }, { max_tail_sec: -1 }]) assert.equal(resolveTiming(bad, J).errors.length, 1, JSON.stringify(bad));
  assert.equal(JUNO_TIMING.fit_speech, true); assert.equal(TIMING_DEFAULTS.fit_speech, false);
});

async function wavs(dir, secs) {
  await mkdir(dir, { recursive: true });
  return secs.map((sec, i) => { const f = path.join(dir, `in${i}.wav`); execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `anullsrc=r=${SAMPLE_RATE}:cl=mono`, "-t", String(sec), f]); return f; });
}

test("narrateScenes: khớp tốc độ từng cảnh → im lặng sau tiếng cuối ≤ 1,2 s, tổng ≈ Σ duration_sec, có meta.speech_fit; cảnh không khớp nổi có cảnh báo tail_silence", { skip: !hasFfmpeg && "thiếu ffmpeg" }, async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), "fit-")), secs = { "s1#0": 4, "s1#1": 4, "s2#0": 2, "s2#1": 2, "s3#0": 3 };
  const files = await wavs(path.join(out, "src"), Object.values(secs)), byId = new Map(Object.keys(secs).map((k, i) => [k, files[i]]));
  const synth = async (list) => list.map((s) => ({ id: s.id, file: byId.get(s.id), dur: secs[s.id] }));
  const mk = (id, narration, target) => ({ id, type: "card", narration, card: { kind: "title" }, meta: { target_sec: target } });
  const doc = { schema: "openreup.scenes/1", aspect: "16:9", kind: "video", voice: "v", date: "2026-12-04", timing: { ...J, fade_in_sec: 0, fade_out_sec: 0 },
    scenes: [mk("s1", "Câu một. Câu hai.", 12), mk("s2", "Câu ba. Câu bốn.", 30), mk("s3", "Câu năm.", 4)] };
  const r = await narrateScenes(doc, { voice: "v", rate: "+0%", outDir: out, minSec: 0, synth });
  const [a, b, c] = r.doc.scenes;
  assert.ok(a.meta.speech_fit.factor < 1 && a.meta.speech_fit.clamped === false);
  assert.ok(a.meta.pad_sec <= 1.2 + 1e-6, String(a.meta.pad_sec)); assert.ok(Math.abs(a.tts_sec - 12) < 0.1, String(a.tts_sec));
  assert.equal(b.meta.speech_fit.clamped, true); assert.ok(b.meta.pad_sec > 1.2);
  assert.deepEqual(r.warnings.map((w) => [w.code, w.scene_id]), [["tail_silence", "s2"]]);
  assert.match(r.warnings[0].message, /s2/);
  assert.ok(c.meta.pad_sec >= 0.8); // cảnh cuối: không cảnh báo
  assert.ok(Math.abs(a.meta.segments[0].duration - 4 / a.meta.speech_fit.factor) < 0.05);
});

test("narrateScenes: duration_mode natural không đổi tốc độ (không meta.speech_fit, không cảnh báo)", { skip: !hasFfmpeg && "thiếu ffmpeg" }, async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), "fit-")), [f] = await wavs(path.join(out, "src"), [3]);
  const r = await narrateScenes({ schema: "openreup.scenes/1", aspect: "16:9", kind: "video", voice: "v", date: "2026-12-04", timing: { ...J, duration_mode: "natural" },
    scenes: [{ id: "s1", type: "card", narration: "Một câu.", card: { kind: "title" }, meta: { target_sec: 30 } }] }, { voice: "v", rate: "-10%", outDir: out, minSec: 0, synth: async (l) => l.map((s) => ({ id: s.id, file: f })) });
  assert.equal(r.doc.scenes[0].meta.speech_fit, undefined); assert.deepEqual(r.warnings, []);
});

// ───── (a) phụ đề ≥ subtitle_min_sec ─────
const framesOf = (c) => Math.round(c.to * FPS) - Math.round(c.from * FPS);

test("stretchShortCues: kéo đuôi vào khoảng nghỉ, rồi kéo đầu; không chồng khối kề; hết chỗ thì ghi log", () => {
  const log = [];
  const r = stretchShortCues([{ from: 0, to: 0.93, text: "Tin thứ tư." }, { from: 2, to: 3.5, text: "b" }], 1.0334, 10, log);
  assert.ok(r[0].to - r[0].from >= 1.0334 - 1e-9 && r[0].to <= 2); assert.deepEqual(log, []);
  const tight = stretchShortCues([{ from: 0, to: 2, text: "a" }, { from: 2, to: 2.5, text: "b" }, { from: 2.5, to: 4, text: "c" }], 1, 4, log);
  assert.equal(tight[1].to - tight[1].from, 0.5); assert.equal(log.length, 1); assert.equal(log[0].reason, "no_room"); assert.equal(log[0].text, "b");
  assert.ok(tight.every((c, i) => i === 0 || c.from >= tight[i - 1].to - 1e-9));
  assert.equal(stretchShortCues([{ from: 0, to: 0.2, text: "a" }], 0).at(0).to, 0.2);
});

test("sceneCues: câu 0,93–0,97 s vẫn ≥ 1,0 s sau làm tròn khung hình khi có nghỉ kề; 0 ngắt giữa từ, 0 khối 1 từ, 0 khối kết thúc bằng 'của'", () => {
  const texts = ["Ukraine cho biết, theo phía Ukraine, hệ thống đã ngừng.", "Bộ Quốc phòng Nga nói của Nga.", "Tin thứ tư."], durs = [4.12, 0.97, 0.93];
  let t = 0;
  const segments = texts.map((text, i) => { const seg = { id: `s#${i}`, text, duration: durs[i], gap: i < 2 ? 0.2 : 0 }; t += durs[i] + 0.2; return seg; });
  const scene = { id: "s", tts_sec: t + 1, meta: { segments } }, log = [];
  const cues = sceneCues(scene, chunkSubtitlePhrases, { minCueSec: 1, log });
  assert.deepEqual(log, []);
  for (const c of cues) assert.ok(framesOf(c) >= FPS, `${c.text}: ${framesOf(c)} khung`);
  assert.ok(cues.every((c, i) => i === 0 || c.from >= cues[i - 1].to - 1e-9));
  for (const c of cues) { assert.ok(c.text.split(" ").length >= 2 || texts.some((x) => x === c.text)); assert.doesNotMatch(c.text, /\bcủa$/); }
  assert.equal(cues.map((c) => c.text).join(" "), texts.join(" "));
});

test("planSceneOverlays: cảnh không đủ chỗ → cảnh báo subtitle_short kèm lý do; còn chỗ → không cảnh báo", () => {
  const mkDoc = (sec) => ({ timing: { subtitle_min_sec: 1 }, scenes: [{ id: "s1", type: "image", file: "/x.jpg", narration: "Tin thứ tư.", caption: "Tiêu đề", credit: { author: "A", license: "CC0" }, tts_sec: sec, meta: { audio_start: 0, segments: [{ id: "s1#0", text: "Tin thứ tư.", duration: 0.5 }] } }] });
  assert.deepEqual(planSceneOverlays(mkDoc(3)).warnings, []);
  const w = planSceneOverlays(mkDoc(0.5)).warnings;
  assert.equal(w.length, 1); assert.equal(w[0].code, "subtitle_short"); assert.equal(w[0].scene_id, "s1"); assert.match(w[0].message, /không đủ chỗ/);
});

// ───── (c) credits.json ─────
test("onScreenCredit: label và credit_text của credits.json khớp đúng chữ trên màn hình từng ảnh", () => {
  const ev = { id: "s2", type: "image", archival: false, credit: { label: "ẢNH SỰ KIỆN", author: "A", license: "CC BY 4.0" } };
  const ar = { id: "s1", type: "image", archival: true, credit: { author: "B", license: "CC0", credit_text: "Nguồn: X" } };
  const none = { id: "s3", type: "image", credit: { author: "C", license: "CC0" } };
  assert.deepEqual(onScreenCredit(ev, ev.credit), { label: "ẢNH SỰ KIỆN", credit_text: "Ảnh: A · CC BY 4.0" });
  assert.deepEqual(onScreenCredit(ar, ar.credit), { label: "ẢNH TƯ LIỆU", credit_text: "Nguồn: X" });
  assert.deepEqual(onScreenCredit(none, none.credit), { label: null, credit_text: "Ảnh: C · CC0" });
  assert.deepEqual(onScreenCredit(undefined, {}), {});
});

// ───── fitSceneSpeech × speech_rate (không ghi đè rate hợp lệ) ─────
const RATES = [-50, -35, -10, 15, 30, 50];
const fitAt = (pct, sentenceSecs, targetSec, extra = {}) => fitSceneSpeech({ sentenceSecs, targetSec, timing: { ...J, ...extra }, baseTempo: 1 + pct / 100 });

test("fitSceneSpeech × speech_rate: cảnh vừa khớp luôn factor 1 ở mọi rate hợp lệ", () => {
  for (const pct of RATES) {
    const r = fitAt(pct, [4, 4, 4], 14.5);
    assert.equal(r.factor, 1, `rate ${pct}%`); assert.equal(r.reason, "fits"); assert.equal(r.clamped, false);
  }
});

test("fitSceneSpeech × speech_rate: lời ngắn chỉ chậm lại (factor ≤ 1), không bao giờ nhanh hơn rate người dùng", () => {
  for (const pct of RATES) {
    const r = fitAt(pct, [3, 3], 25);
    assert.ok(r.factor <= 1, `rate ${pct}%: factor ${r.factor}`); assert.equal(r.reason, "slow");
    assert.ok(r.tempo <= (1 + pct / 100) + 0.005);
  }
  const lo = fitAt(-50, [3, 3], 25); assert.equal(lo.factor, 1); assert.equal(lo.clamped, true); assert.ok(lo.tailSec > J.max_tail_sec); // rate −50 % đã dưới sàn: giữ nguyên, báo kẹp
  const m35 = fitAt(-35, [3, 3], 25); assert.equal(m35.factor, 1); assert.equal(m35.clamped, true);
  const hi = fitAt(30, [3, 3], 25); assert.ok(hi.factor < 1 && hi.tempo >= J.fit_min_tempo - 0.005);
});

test("fitSceneSpeech × speech_rate: lời dài chỉ nhanh lên (factor ≥ 1), không bị làm chậm thêm; rate đã ≥ fit_max thì giữ nguyên + clamped", () => {
  for (const pct of RATES) {
    const r = fitAt(pct, [9, 9], 15);
    assert.ok(r.factor >= 1, `rate ${pct}%: factor ${r.factor}`); assert.equal(r.reason, "fast");
    assert.ok(r.tempo >= (1 + pct / 100) - 0.005);
  }
  for (const pct of [30, 50]) { const r = fitAt(pct, [9, 9], 15); assert.equal(r.factor, 1); assert.equal(r.clamped, true); }
});

test("fitSceneSpeech: bị kẹp mà |factor−1| < 0,02 vẫn giữ clamped (không mất thành 'fits' sai)", () => {
  const r = fitAt(-35, [3, 3], 25);
  assert.equal(r.clamped, true); assert.equal(r.factor, 1); assert.equal(r.reason, "slow");
});

test("fitSceneSpeech: factor lượng tử hoá 0,01 và nằm trong biên", () => {
  for (const pct of RATES) for (const target of [8, 14, 20, 30]) for (const v of [[3, 3], [5, 4], [9, 9]]) {
    const r = fitAt(pct, v, target), b = 1 + pct / 100;
    assert.equal(Math.round(r.factor * 100) / 100, r.factor);
    assert.ok(r.tempo >= Math.min(b, J.fit_min_tempo) - 0.006 && r.tempo <= Math.max(b, J.fit_max_tempo) + 0.006, `${pct}/${target}: ${r.tempo}`);
  }
});

test("fitSceneSpeech: rate chậm −40 % + lời dài hơn đích không đẩy tốc độ cuối vượt giọng gốc (≤ 1,0)", () => {
  const r = fitAt(-40, [12, 12], 12); // trước sửa: factor 1.91, tempo 1.146
  assert.equal(r.reason, "fast"); assert.ok(r.factor > 1); assert.ok(r.tempo <= 1.0 + 0.006, String(r.tempo)); assert.equal(r.clamped, true);
  for (const pct of [-50, -40, -35, -20, -10]) for (const v of [[9, 9], [12, 12]]) assert.ok(fitAt(pct, v, 12).tempo <= 1.006, `${pct}`);
});

test("tempoClip: ghi nguyên tử (không để tệp tạm), dựng lại dùng cache", { skip: !hasFfmpeg && "thiếu ffmpeg" }, async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), "tempo-")), [f] = await wavs(path.join(out, "src"), [2]);
  const dir = path.join(out, "fit"), a = await tempoClip(f, 0.8, dir), b = await tempoClip(f, 0.8, dir);
  assert.equal(a, b); assert.deepEqual((await readdir(dir)).filter((n) => n.includes(".tmp")), []); assert.equal((await readdir(dir)).length, 1);
  assert.ok((await stat(a)).size > 0);
});

// ───── PR follow-up: duration_over, subtitle_short nhất quán, build-report ─────
import { durationOver } from "../src/script-video/timing.mjs";
import { speechFitOf } from "../src/script-video/run.mjs";
import { subtitleShortMessage } from "../src/video/overlay-plan.mjs";

test("durationOver: chỉ báo khi vượt đích > 5 %; không có đích / bằng ngưỡng → null", () => {
  assert.equal(durationOver({ totalSec: 20, targetSec: 20 }), null);
  assert.equal(durationOver({ totalSec: 21, targetSec: 20 }), null); // đúng +5 %
  assert.equal(durationOver({ totalSec: 21.5, targetSec: 20 }), 1.5);
  assert.equal(durationOver({ totalSec: 30, targetSec: null }), null);
  assert.equal(durationOver({ totalSec: 30, targetSec: 20, tolerance: 0.6 }), null);
});

test("narrateScenes: cảnh dài hơn duration_sec > 5 % sau khi khớp → cảnh báo duration_over (không chặn); cảnh vừa thì không", { skip: !hasFfmpeg && "thiếu ffmpeg" }, async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), "fit-")), secs = { "s1#0": 8, "s1#1": 8, "s2#0": 3 };
  const files = await wavs(path.join(out, "src"), Object.values(secs)), byId = new Map(Object.keys(secs).map((k, i) => [k, files[i]]));
  const synth = async (list) => list.map((s) => ({ id: s.id, file: byId.get(s.id), dur: secs[s.id] }));
  const mk = (id, narration, target) => ({ id, type: "card", narration, card: { kind: "title" }, meta: { target_sec: target } });
  const doc = { schema: "openreup.scenes/1", aspect: "16:9", kind: "video", voice: "v", date: "2026-12-04", timing: { ...J, fade_in_sec: 0, fade_out_sec: 0 },
    scenes: [mk("s1", "Câu một. Câu hai.", 10), mk("s2", "Câu ba.", 4)] }; // s1: 16 s lời vào 10 s, tăng tốc tối đa 1,15 → vẫn dài
  const r = await narrateScenes(doc, { voice: "v", rate: "+0%", outDir: out, minSec: 0, synth });
  const w = r.warnings.filter((x) => x.code === "duration_over");
  assert.deepEqual(w.map((x) => x.scene_id), ["s1"]); assert.match(w[0].message, /vượt/); assert.match(w[0].message, /chạm giới hạn/);
  assert.ok(r.doc.scenes[0].tts_sec > 10 * 1.05);
});

test("subtitleShortMessage: khối 1,026 s (31 khung) với ngưỡng 1 s không bị báo; khối thật sự dưới ngưỡng báo câu chữ nhất quán", () => {
  assert.equal(subtitleShortMessage({ text: "Tin thứ tư.", sec: 1.026 }, 1), null);
  assert.equal(subtitleShortMessage({ text: "x", sec: 1 }, 1), null);
  assert.equal(subtitleShortMessage({ text: "x", sec: 0.5 }, 0), null);
  const m = subtitleShortMessage({ text: "Tin thứ tư.", sec: 0.97 }, 1);
  assert.match(m, /29 khung \(0\.97 s\) < 1 s/); // số báo ≤ ngưỡng ghi trong câu: không tự mâu thuẫn
  const sec = Number(/\(([\d.]+) s\)/.exec(m)[1]); assert.ok(sec < 1);
});

test("speechFitOf: build-report liệt kê meta.speech_fit từng cảnh có khớp tốc độ", () => {
  const doc = { scenes: [{ id: "s1", meta: { pad_sec: 0.9, speech_fit: { factor: 0.92, tempo: 0.83, reason: "slow", clamped: false } } }, { id: "s2", meta: {} }] };
  assert.deepEqual(speechFitOf(doc), [{ scene_id: "s1", factor: 0.92, tempo: 0.83, reason: "slow", clamped: false, pad_sec: 0.9 }]);
  assert.deepEqual(speechFitOf({ scenes: [{ id: "s1" }] }), []);
});
