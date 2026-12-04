/** Năm lỗi Minor của PR #12 (Tester, 69409cc): F2 tệp cục bộ thiếu, F3 lộ traceback, F4 cue lệch, F5 nhãn thẻ, F6 từ ghép hàng hải. Mỗi lỗi có ca đỏ trên 69409cc. */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MEDIA_LABEL, textCardLayer } from "../src/media/cards.mjs";
import { synthesizeSentences } from "../src/tts.mjs";
import { planSceneOverlays } from "../src/video/overlay-generic.mjs";
import { sceneCues } from "../src/video/overlay-plan.mjs";
import { spokenSyllables, spokenWeight } from "../src/video/spoken.mjs";
import { chunkSubtitlePhrases } from "../src/video/subtitle-phrase.mjs";
import { ScriptVideoError, errorPayload } from "../src/script-video/input.mjs";
import { scriptToVideo } from "../src/script-video/run.mjs";

const tmp = () => mkdtemp(path.join(os.tmpdir(), "s2v-m1m-"));

// ---------- F4 ----------
const truth = JSON.parse(await readFile(new URL("./fixtures/cue-truth-bosphorus.json", import.meta.url), "utf8"));

test("F4: cue giữa câu lệch ≤ 0,5 s so với lúc đọc thật (21 điểm đo bằng edge-tts trên kịch bản Bosphorus)", () => {
  let n = 0, worst = 0;
  truth.sentences.forEach((r, i) => {
    const scene = { id: `c${i}`, type: "card", narration: "x", card: { kind: "title", title: "T" }, tts_sec: r.D, meta: { audio_start: 0, segments: [{ id: `c${i}#0`, text: r.pieces.join(" "), duration: r.D }] } };
    const p = planSceneOverlays({ scenes: [scene] });
    assert.deepEqual(p.errors, []);
    const layers = p.scenes[0].layers;
    // Phụ đề đi theo cùng bộ chia cụm với sản xuất; số lớp = số mảnh (đã đối chiếu với lúc đo).
    assert.equal(layers.length, r.pieces.length, `câu ${i}: số cue khác số mảnh đã đo (bộ chia cụm đổi → đo lại fixture)`);
    for (let k = 1; k < r.pieces.length; k++) {
      const d = layers[k].from / 30 - r.truths[k - 1];
      worst = Math.max(worst, Math.abs(d)); n++;
      assert.ok(Math.abs(d) <= 0.5, `câu ${i} mảnh ${k} "${r.pieces[k]}": cue ${(layers[k].from / 30).toFixed(2)} s, đọc thật ${r.truths[k - 1]} s, lệch ${d.toFixed(2)}`);
    }
  });
  assert.equal(n, 21);
  assert.ok(worst <= 0.5);
});

test("F4: sceneCues mặc định (bản tin D9) vẫn chia theo ký tự, không đổi", () => {
  const scene = { meta: { segments: [{ text: "ab cd", duration: 4 }] } };
  const cues = sceneCues(scene, () => ["ab", "cdef"]);
  assert.deepEqual(cues.map((c) => [+c.from.toFixed(3), +c.to.toFixed(3)]), [[0, 1.333], [1.333, 4]]);
});

test("F4: spokenSyllables nở số/ngày/đơn vị thành dạng đọc", () => {
  assert.equal(spokenSyllables("20/7/1936").join(" "), "hai mươi tháng bảy năm một nghìn chín trăm ba mươi sáu");
  assert.equal(spokenSyllables("2022").length, 7);
  assert.equal(spokenSyllables("12,5%").join(" "), "mười hai phẩy năm phần trăm");
  assert.equal(spokenSyllables("3,5 km").length, 6);
  assert.ok(spokenWeight("Constantinople.") > spokenWeight("Nga"));
});

// ---------- F5 ----------
test("F5: cảnh card trong kịch bản có nhãn ĐỒ HỌA MINH HỌA ở mọi lớp, không có dòng ghi công ảnh", () => {
  const scene = { id: "s4", type: "card", narration: "x", card: { kind: "title", title: "Tiêu đề" }, tts_sec: 6, meta: { audio_start: 0, segments: [{ id: "s4#0", text: "Câu một của thẻ.", duration: 3 }, { id: "s4#1", text: "Câu hai của thẻ.", duration: 3 }] } };
  const p = planSceneOverlays({ scenes: [scene] });
  assert.deepEqual(p.errors, []);
  assert.ok(p.scenes[0].layers.length >= 2);
  for (const l of p.scenes[0].layers) { assert.ok(l.svg.includes(MEDIA_LABEL.graphic), "thiếu nhãn"); assert.doesNotMatch(l.svg, /Ảnh:|Đồ họa: /); }
});

test("F5: textCardLayer không truyền label thì đầu ra y như D9 (không có nhãn)", () => {
  const a = textCardLayer({ title: "Tiêu đề", subtitle: "Phụ đề" }), b = textCardLayer({ title: "Tiêu đề", subtitle: "Phụ đề", label: undefined });
  assert.equal(a.svg, b.svg);
  assert.ok(!a.svg.includes(MEDIA_LABEL.graphic));
  const c = textCardLayer({ title: "Tiêu đề", subtitle: "Phụ đề", label: MEDIA_LABEL.graphic });
  assert.ok(c.svg.includes(MEDIA_LABEL.graphic));
  assert.equal(c.boxes.length, a.boxes.length + 1);
});

// ---------- F2 ----------
test("F2: image cục bộ không tồn tại → E_FILE có details, trước media/TTS, không tạo thư mục việc", async () => {
  const dir = await tmp(), out = await tmp(), calls = [];
  const spy = (n) => async () => { calls.push(n); throw new Error("không được gọi"); };
  const doc = { schema: "openreup.scenes/1", aspect: "16:9", kind: "history", scenes: [{ id: "s1", type: "image", narration: "Xin chào các bạn.", image: path.join(dir, "khong-ton-tai.jpg"), credit: { author: "A", license: "Public domain", source_page: "https://commons.wikimedia.org/wiki/File:X.jpg" } }] };
  await assert.rejects(
    scriptToVideo({ doc, job_id: "f2" }, { outRoot: out, allowedDirs: [dir], deps: { config: {}, resolve: spy("resolve"), convert: spy("convert"), narrate: spy("narrate"), render: spy("render") } }),
    (e) => e instanceof ScriptVideoError && e.code === "E_FILE" && e.details[0].scene_id === "s1" && /khong-ton-tai\.jpg/.test(e.details[0].path) && e.details[0].reason === "không tồn tại",
  );
  assert.deepEqual(calls, []);
  assert.deepEqual(await readdir(out), [], "chưa tạo thư mục việc");
});

test("F2: image cục bộ là thư mục → E_FILE; tệp có thật thì qua kiểm sớm", async () => {
  const dir = await tmp(), out = await tmp(), real = path.join(dir, "ok.jpg");
  await writeFile(real, "x");
  const sub = path.join(dir, "thu-muc.jpg");
  await mkdir(sub);
  const mk = (image) => ({ schema: "openreup.scenes/1", aspect: "16:9", kind: "history", scenes: [{ id: "s1", type: "image", narration: "Xin chào các bạn.", image, credit: { author: "A", license: "Public domain", source_page: "https://commons.wikimedia.org/wiki/File:X.jpg" } }] });
  await assert.rejects(scriptToVideo({ doc: mk(sub), job_id: "f2d" }, { outRoot: out, allowedDirs: [dir], deps: { config: {} } }), (e) => e.code === "E_FILE" && e.details[0].reason === "không phải tệp");
  await assert.rejects(scriptToVideo({ doc: mk(real), job_id: "f2ok" }, { outRoot: out, allowedDirs: [dir], deps: { config: {}, resolve: async () => ({}), narrate: async () => { throw new Error("tới TTS"); } } }), /tới TTS/);
});

// ---------- F3 ----------
const homeTrace = () => `Traceback (most recent call last):\n  File "${os.homedir()}/.local/lib/python3.12/site-packages/edge_tts/communicate.py", line 588, in stream\n    async for message in self.__stream():\naiohttp.client_exceptions.WSServerHandshakeError: 403, message='Invalid response status', url='wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=X&Sec-MS-GEC=Y'`;

test("F3: lỗi edge-tts chỉ còn một dòng gọn: không traceback, không đường dẫn home, không lệnh/văn bản câu", async () => {
  const dir = await tmp(), bin = path.join(dir, "fake-edge");
  await writeFile(bin, `#!/bin/sh\ncat >&2 <<'EOT'\n${homeTrace()}\nEOT\nexit 1\n`);
  await chmod(bin, 0o755);
  await assert.rejects(synthesizeSentences([{ id: "s1#0", text: "Câu bí mật." }], { voice: "vi-VN-NamMinhNeural", dir: path.join(dir, "c"), edgeBin: bin, retryDelayMs: 0 }), (e) => {
    assert.match(e.message, /^edge-tts lỗi câu s1#0: .*WSServerHandshakeError: 403/);
    assert.doesNotMatch(e.message, /Traceback|\/home\/|File "|--text|Câu bí mật|wss:|Sec-MS/);
    return true;
  });
});

test("F3: @@ERROR của CLI lược traceback và thay thư mục home", () => {
  const p = errorPayload(new Error(`edge-tts lỗi: ${os.homedir()}/x\n${homeTrace()}`));
  assert.equal(p.code, "E_RUN");
  assert.doesNotMatch(JSON.stringify(p), /Traceback|File "/);
  assert.ok(!p.message.includes(os.homedir()));
  assert.match(p.message, /^edge-tts lỗi: ~\/x/);
});

// ---------- F6 ----------
test("F6: thương thuyền và từ ghép hàng hải/quân sự không bị tách ở mọi bề rộng", () => {
  const compounds = ["thương thuyền", "chiến thuyền", "hàng hải", "hải phận", "tuần dương", "khu trục", "phong tỏa", "thủy lôi", "thuyền trưởng", "tàu buôn", "lục quân", "bộ binh", "chiến thuật", "quá cảnh"];
  let checked = 0;
  for (const c of compounds) {
    const text = `Hai bên bàn về vấn đề ${c} trước khi đưa ra quyết định cuối cùng của cuộc họp kéo dài suốt cả đêm.`;
    for (let maxW = 600; maxW <= 1759; maxW += 29) {
      const pieces = chunkSubtitlePhrases(text, maxW);
      for (let i = 0; i + 1 < pieces.length; i++) {
        const [a, b] = c.split(" ");
        assert.ok(!(pieces[i].endsWith(` ${a}`) && pieces[i + 1].startsWith(b)), `"${c}" bị tách ở maxW=${maxW}: ${pieces[i]} | ${pieces[i + 1]}`);
      }
      checked++;
    }
  }
  assert.ok(checked > 500);
});

// ---------- PR #13 (Review, 4ad59e6) ----------
test("PR13 M-1: image cục bộ chmod 000 → E_FILE (EACCES) trước media/TTS; cùng tệp đọc được thì qua", { skip: (process.getuid?.() === 0 || process.platform === "win32") && "root/Windows đọc được tệp chmod 000" }, async () => {
  const dir = await tmp(), out = await tmp(), calls = [], file = path.join(dir, "kin.jpg");
  await writeFile(file, "x");
  await chmod(file, 0o000);
  const spy = (n) => async () => { calls.push(n); throw new Error("không được gọi"); };
  const doc = { schema: "openreup.scenes/1", aspect: "16:9", kind: "history", scenes: [{ id: "s1", type: "image", narration: "Xin chào các bạn.", image: file, credit: { author: "A", license: "Public domain", source_page: "https://commons.wikimedia.org/wiki/File:X.jpg" } }] };
  try {
    await assert.rejects(
      scriptToVideo({ doc, job_id: "m1" }, { outRoot: out, allowedDirs: [dir], deps: { config: {}, resolve: spy("resolve"), narrate: spy("narrate"), render: spy("render") } }),
      (e) => e.code === "E_FILE" && e.details[0].scene_id === "s1" && /EACCES/.test(e.details[0].reason) && /kin\.jpg/.test(e.details[0].path),
    );
    assert.deepEqual(calls, []);
    assert.deepEqual(await readdir(out), [], "chưa tạo thư mục việc");
  } finally { await chmod(file, 0o644); }
  await assert.rejects(scriptToVideo({ doc, job_id: "m1ok" }, { outRoot: out, allowedDirs: [dir], deps: { config: {}, resolve: async () => ({}), narrate: async () => { throw new Error("tới TTS"); } } }), /tới TTS/);
});

test("PR13 m-1/m-3: errorPayload lược traceback và home cả trong details; home chỉ đổi khi là đoạn đường dẫn trọn vẹn", () => {
  const home = os.homedir(), tb = homeTrace();
  const p = errorPayload(Object.assign(new Error(`m ${home}/a ${home}x/b`), { code: "E_FILE", details: [{ path: `${home}/z.jpg`, reason: tb }, ["lồng", `${home}/q`]] }));
  assert.equal(p.message, `m ~/a ${home}x/b`);
  assert.equal(p.details[0].path, "~/z.jpg");
  assert.doesNotMatch(JSON.stringify(p), /Traceback|File "/);
  assert.ok(!JSON.stringify(p.details).includes(home));
  assert.deepEqual(p.details[1], ["lồng", "~/q"]);
});

// m-4: bộ dữ liệu cố định (LCG) → md5 của cue do 69409cc sinh ra; đường mặc định (D9, không lead/tail) phải y hệt từng bit.
test("PR13 m-4: sceneCues mặc định bit-identical với 69409cc (19 921 cue, md5 cố định); lead/tail vẫn dùng công thức mới", () => {
  let x = 12345; const rnd = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
  const W = "một hai ba bốn năm sáu bảy tám chín mười Ukraine Thổ Nhĩ Kỳ chiến tranh hiệp ước Montreux thương mại".split(" ");
  const scenes = Array.from({ length: 3000 }, () => ({ meta: { segments: Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => ({ text: Array.from({ length: 6 + Math.floor(rnd() * 40) }, () => W[Math.floor(rnd() * W.length)]).join(" "), duration: 1 + rnd() * 14 })) } }));
  const cues = scenes.map((s) => sceneCues(s));
  assert.equal(cues.flat().length, 19921);
  assert.equal(createHash("md5").update(JSON.stringify(cues)).digest("hex"), "dc7c7beb62a78eab0bce85ad6d1ea033");
  const two = sceneCues({ meta: { segments: [{ text: "a b", duration: 10 }] } }, () => ["aa", "bb"], { lead: 0.3, tail: 0.6 });
  assert.ok(Math.abs(two[0].to - 4.85) < 1e-9, `lead/tail: ranh giới ${two[0].to}`); // lead 0,3 + phần đọc (10 − 0,9) × 1/2
});

// ---------- F6 m-5 ----------
test("PR13 m-5: ngoại trưởng / bộ trưởng / không phận không bị tách ở khung hẹp (600–1759 px), kể cả sau nhãn có dấu hai chấm", () => {
  const cases = [["ngoại", "trưởng"], ["bộ", "trưởng"], ["thứ", "trưởng"], ["không", "phận"]];
  let checked = 0;
  for (const [a, b] of cases) {
    const Cap = (w) => w[0].toUpperCase() + w.slice(1);
    for (const text of [`Ảnh tư liệu: ${Cap(a)} ${b} Ukraine phát biểu tại cuộc họp báo ở thủ đô.`, `Máy bay bay trên ${a} ${b} Ukraine suốt nhiều giờ liền trước khi quay về căn cứ.`, `Sáng nay ${Cap(a)} ${b} Mỹ Rubio nói chuyện qua điện thoại với đối tác ở Ankara.`]) {
      for (let maxW = 600; maxW <= 1759; maxW += 23) {
        const pieces = chunkSubtitlePhrases(text, maxW);
        for (let i = 0; i + 1 < pieces.length; i++) {
          const last = pieces[i].toLowerCase().split(" ").at(-1), first = pieces[i + 1].toLowerCase().split(" ")[0];
          assert.ok(!(last === a && first === b), `"${a} ${b}" bị tách ở maxW=${maxW}: ${pieces[i]} | ${pieces[i + 1]}`);
        }
        checked++;
      }
    }
  }
  assert.ok(checked > 600);
});

// ---------- F4 m-7 ----------
test("PR13 m-7: ước lượng âm tiết từ dài không ASCII = ceil(độ dài/3) (>10 ký tự), từ ngắn = 1; từ ASCII đếm cụm nguyên âm", () => {
  assert.equal(spokenSyllables("Hüseyingazi").length, 4); // 11 ký tự
  assert.equal(spokenSyllables("Çanakkale").length, 1); // 9 ký tự: ngưỡng ≤10 → 1 (giới hạn đã biết của heuristic)
  assert.equal(spokenSyllables("Constantinople").length, 5); // ASCII: on-a-i-o-e
  assert.ok(spokenWeight("Hüseyingazi") > spokenWeight("Çanakkale"));
  assert.ok(spokenWeight("Hüseyingazi bay") > spokenWeight("Hüseyingazi"));
});
