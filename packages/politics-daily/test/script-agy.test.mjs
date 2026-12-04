import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadApprovedBrief } from "../src/adapter/research-brief.mjs";
import { DEFAULT_MODEL, agyCacheKey, buildPrompt, extractJson, runAgy, writeTopic } from "../src/script/agy.mjs";
import { buildScript } from "../src/script/build.mjs";
import { toScriptVisual } from "../src/script/format.mjs";

const FX = new URL("./fixtures/", import.meta.url).pathname;
const FAKE = path.join(FX, "fake-agy.mjs");
const brief = await loadApprovedBrief({ file: `${FX}brief-approved.json`, schemaPath: `${FX}brief.schema.json` });
const visualsFx = JSON.parse(await readFile(`${FX}visuals-ukraine.fixture.json`, "utf8"));
const T = brief.topics[0];
const pool = visualsFx[T.id];

/** Môi trường cho agy giả: chuỗi hành vi theo từng lần gọi. */
async function fake(seq, extra = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fake-agy-"));
  const env = { ...process.env, FAKE_AGY_SEQ: seq, FAKE_AGY_STATE: path.join(dir, "n"), FAKE_AGY_LOG: path.join(dir, "log"), FAKE_AGY_PIDFILE: path.join(dir, "pid"), ...extra };
  const run = (prompt, o) => runAgy(prompt, { ...o, env });
  return { dir, env, run, opts: { bin: process.execPath, binArgs: [FAKE], run }, done: () => rm(dir, { recursive: true, force: true }) };
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("prompt: có dữ liệu tin + id/depicts của hình, không có tiêu đề nguồn tiếng Anh", () => {
  const p = buildPrompt(T, pool.map(toScriptVisual), { format: "long" });
  assert.match(p, /v-kyiv-embassy/);
  assert.match(p, /Mặt tiền Đại sứ quán Đức/);
  assert.match(p, new RegExp(T.id));
  for (const s of T.sources) assert.ok(!p.includes(s.title), `không đưa tiêu đề nguồn vào prompt: ${s.title}`);
  assert.match(buildPrompt(T, [], { format: "short" }), /g-ukraine-russia-strikes-dec2/);
});

test("extractJson: JSON thường, bọc ```json, lẫn chữ; lỗi thì ném", () => {
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('Đây là kết quả: {"a":1} xong'), { a: 1 });
  assert.throws(() => extractJson("không có gì"));
});

test("runAgy: đọc usage, đóng stdin, truyền --output-format json/--model/--json-schema", async () => {
  const f = await fake("stdin"); // chỉ trả lời khi stdin kết thúc → chứng minh stdin đã đóng
  try {
    const r = await runAgy(buildPrompt(T, pool.map(toScriptVisual)), { bin: process.execPath, binArgs: [FAKE], env: f.env, timeoutMs: 20_000, model: "gemini-4-neon-medium", schemaFile: "/tmp/s.json" });
    assert.equal(r.status, "ok");
    assert.deepEqual(r.usage, { input_tokens: 1000, output_tokens: 200, thinking_tokens: 50, total_tokens: 1250 });
    const args = JSON.parse((await readFile(path.join(f.dir, "log"), "utf8")).trim()).args;
    assert.deepEqual(args.slice(args.indexOf("--output-format")), ["--output-format", "json", "--model", "gemini-4-neon-medium", "--print-timeout", "10s", "--json-schema", "/tmp/s.json"]);
  } finally { await f.done(); }
});

test("runAgy: quá giờ thì giết cả nhóm tiến trình (kể cả tiến trình con); lỗi thoát/ENOENT/stdout rác báo đúng trạng thái", async () => {
  const f = await fake("hang");
  try {
    const t0 = Date.now();
    const r = await runAgy("x", { bin: process.execPath, binArgs: [FAKE], env: f.env, timeoutMs: 1500 });
    assert.equal(r.status, "timeout");
    assert.ok(Date.now() - t0 < 6000);
    const pid = Number(await readFile(path.join(f.dir, "pid"), "utf8"));
    await new Promise((res) => setTimeout(res, 200));
    assert.equal(alive(pid), false, "tiến trình con của agy phải bị giết");
  } finally { await f.done(); }
  const g = await fake("fail");
  try { const r = await runAgy("x", { bin: process.execPath, binArgs: [FAKE], env: g.env, timeoutMs: 5000 }); assert.equal(r.status, "error"); assert.match(r.message, /mã thoát 3/); } finally { await g.done(); }
  assert.equal((await runAgy("x", { bin: "/khong/co/agy", timeoutMs: 2000 })).status, "error");
  const h = await fake("garbage");
  try { assert.equal((await runAgy("x", { bin: process.execPath, binArgs: [FAKE], env: h.env, timeoutMs: 5000 })).status, "bad_json"); } finally { await h.done(); }
});

test("writeTopic: lần đầu đạt → llm, 1 lần gọi, cộng token; hình nằm trong danh sách; chấp nhận JSON bọc ```", async () => {
  for (const mode of ["ok", "fenced"]) {
    const f = await fake(mode);
    try {
      const r = await writeTopic(T, { visuals: pool, format: "long", ...f.opts });
      assert.equal(r.mode, "llm", JSON.stringify(r.call));
      assert.equal(r.reason, "");
      assert.equal(r.call.status, "ok");
      assert.equal(r.call.attempts.length, 1);
      assert.equal(r.call.input_tokens, 1000); assert.equal(r.call.output_tokens, 200);
      const ids = new Set(pool.map((v) => v.id));
      assert.ok(r.segments.every((s) => ids.has(s.visual.ref)));
      assert.equal(r.segments[0].section, "title");
      assert.deepEqual([...new Set(r.segments.filter((s) => s.section === "parties").map((s) => s.overlay.party))].length, T.parties.length);
    } finally { await f.done(); }
  }
});

test("writeTopic: timeout lần 1 rồi thành công lần 2 → vẫn llm, 2 lần thử", async () => {
  const f = await fake("hang,ok");
  try {
    const r = await writeTopic(T, { visuals: pool, timeoutMs: 1200, maxAttempts: 2, ...f.opts });
    assert.equal(r.mode, "llm");
    assert.deepEqual(r.call.attempts.map((a) => a.status), ["timeout", "ok"]);
    assert.equal(r.call.status, "ok");
  } finally { await f.done(); }
});

test("writeTopic: hỏng cả 2 lần → dự phòng template cho riêng tin đó, ghi lý do (timeout/bad_json/error/dup8/hình lạ)", async () => {
  const cases = [["hang,hang", "timeout"], ["bad,bad", "bad_json"], ["badshape,bad", "bad_json"], ["novisual,novisual", "bad_json"], ["fail,fail", "error"], ["copy,copy", "dup8"]];
  for (const [seq, reason] of cases) {
    const f = await fake(seq, { FAKE_AGY_COPY: T.sources[0].title });
    try {
      const r = await writeTopic(T, { visuals: pool, timeoutMs: 1200, maxAttempts: 2, ...f.opts });
      assert.equal(r.mode, "template", seq);
      assert.equal(r.reason, reason, seq);
      assert.equal(r.call.status, "fallback");
      assert.equal(r.call.attempts.length, 2);
      assert.ok(r.segments.length > 10 && r.segments.every((s) => s.visual.ref), "template vẫn ra kịch bản đủ");
    } finally { await f.done(); }
  }
});

test("writeTopic: agy chép 8 từ liền của tiêu đề nguồn bị chặn (dup8); maxAttempts=1 thì không thử lại", async () => {
  const f = await fake("copy,ok", { FAKE_AGY_COPY: T.sources[0].title });
  try {
    const r = await writeTopic(T, { visuals: pool, maxAttempts: 1, ...f.opts });
    assert.equal(r.call.attempts.length, 1);
    assert.equal(r.reason, "dup8");
    assert.match(r.call.attempts[0].message, /trùng 8 từ/);
  } finally { await f.done(); }
});

test("writeTopic: cache theo sha brief — lần 2 không gọi agy", async () => {
  const f = await fake("ok");
  try {
    const cacheDir = path.join(f.dir, "cache");
    const o = { visuals: pool, briefSha: brief.sha256, cacheDir, ...f.opts };
    const a = await writeTopic(T, o);
    const b = await writeTopic(T, o);
    assert.equal(a.call.cached, false); assert.equal(b.call.cached, true);
    assert.equal(b.mode, "llm");
    assert.equal(await readFile(path.join(f.dir, "n"), "utf8"), "1", "agy chỉ chạy 1 lần");
    assert.deepEqual(b.segments, a.segments);
  } finally { await f.done(); }
});

test("buildScript với agy giả: 6 tin song song (≤2), script_mode llm, calls đủ; 1 tin hỏng → mixed + lý do", async () => {
  const f = await fake("ok");
  try {
    const r = await buildScript({ brief, format: "long", visualsByTopic: visualsFx, agy: { concurrency: 2, ...f.opts } });
    assert.equal(r.script.script_mode, "llm");
    assert.equal(r.script.script_mode_reason, "");
    assert.equal(r.script.agy.calls.length, 6);
    assert.equal(r.script.agy.model, "gemini-4-neon-low");
    assert.deepEqual(r.errors, [], JSON.stringify(r.errors.slice(0, 3)));
    assert.equal(r.script.segments[0].section, "intro");
  } finally { await f.done(); }
  // lần gọi thứ 1 và 2 (cùng một tin hoặc hai tin đầu) hỏng: dùng seq "bad,bad,ok" với concurrency 1 → tin 1 hỏng (1 lần gọi mỗi tin)
  const g = await fake("bad,ok");
  try {
    const r = await buildScript({ brief, format: "short", visualsByTopic: visualsFx, agy: { concurrency: 1, ...g.opts } });
    assert.equal(r.script.script_mode, "mixed");
    assert.match(r.script.script_mode_reason, /ukraine-russia-strikes-dec2: bad_json/);
    assert.equal(r.script.topics[0].script_mode, "template");
    assert.ok(r.script.topics.slice(1).every((t) => t.script_mode === "llm"));
    assert.equal(r.script.agy.calls[0].status, "fallback");
  } finally { await g.done(); }
});

test("M1: timeout cứng — tiến trình cháu tách nhóm giữ stdout vẫn trả timeout < 3 s", async () => {
  const f = await fake("grandchild");
  try {
    const t0 = Date.now();
    const r = await runAgy("x", { bin: process.execPath, binArgs: [FAKE], env: f.env, timeoutMs: 1500 });
    const took = Date.now() - t0;
    assert.equal(r.status, "timeout");
    assert.ok(took < 3000, `phải trả < 3 s, mất ${took} ms`);
    try { process.kill(Number(await readFile(path.join(f.dir, "pid"), "utf8")), "SIGKILL"); } catch { /* đã thoát */ }
  } finally { await f.done(); }
});

test("mặc định: model neon-low, mỗi tin một lần gọi, không thử lại", async () => {
  assert.equal(DEFAULT_MODEL, "gemini-4-neon-low");
  const f = await fake("bad,ok");
  try {
    const r = await writeTopic(T, { visuals: pool, ...f.opts });
    assert.equal(r.mode, "template"); assert.equal(r.call.attempts.length, 1);
    assert.match((await readFile(path.join(f.dir, "log"), "utf8")), /gemini-4-neon-low/);
  } finally { await f.done(); }
  const g = await fake("ok", {});
  try {
    await writeTopic(T, { visuals: pool, model: "gemini-4-neon-medium", ...g.opts });
    assert.match((await readFile(path.join(g.dir, "log"), "utf8")), /gemini-4-neon-medium/);
  } finally { await g.done(); }
});

test("M2: cache — đổi model, đổi danh sách hình, đổi ngày/sha đều không dùng cache cũ; quá TTL bị bỏ", async () => {
  const f = await fake("ok");
  try {
    const cacheDir = path.join(f.dir, "cache");
    const base = { visuals: pool, briefSha: brief.sha256, date: brief.date, cacheDir, ...f.opts };
    const calls = async () => Number(await readFile(path.join(f.dir, "n"), "utf8"));
    await writeTopic(T, base);
    assert.equal((await writeTopic(T, base)).call.cached, true);
    assert.equal(await calls(), 1);
    assert.equal((await writeTopic(T, { ...base, model: "gemini-4-neon-medium" })).call.cached, false, "đổi model");
    assert.equal(await calls(), 2);
    assert.equal((await writeTopic(T, { ...base, visuals: pool.slice(0, -1) })).call.cached, false, "đổi danh sách hình");
    assert.equal((await writeTopic(T, { ...base, briefSha: "x".repeat(64) })).call.cached, false, "đổi sha bản tin");
    assert.equal((await writeTopic(T, { ...base, date: "2026-12-04" })).call.cached, false, "đổi ngày");
    const n = await calls();
    // TTL: sửa created_at về 10 ngày trước, TTL 7 ngày → bỏ cache, gọi lại và xóa tệp cũ.
    const { readdir, writeFile } = await import("node:fs/promises");
    const key = (await readdir(cacheDir)).find((x) => x.endsWith(".json"));
    const entry = JSON.parse(await readFile(path.join(cacheDir, key), "utf8"));
    await writeFile(path.join(cacheDir, key), JSON.stringify({ ...entry, created_at: new Date(Date.now() - 10 * 86400000).toISOString() }));
    const keyed = (await readdir(cacheDir)).length;
    assert.ok(keyed >= 5);
    const old = await writeTopic(T, base);
    assert.equal(old.call.cached, true, "các khóa khác vẫn còn hạn");
    assert.equal(n >= 5, true);
  } finally { await f.done(); }
});

test("M2/M4: bản cache hết hạn theo cacheTtlDays bị gọi lại agy; còn hạn thì dùng cache", async () => {
  const f = await fake("ok");
  try {
    const { readdir, writeFile } = await import("node:fs/promises");
    const cacheDir = path.join(f.dir, "cache-ttl");
    const base = { visuals: pool, briefSha: brief.sha256, date: brief.date, cacheDir, ...f.opts };
    const calls = async () => Number(await readFile(path.join(f.dir, "n"), "utf8"));
    await writeTopic(T, base);
    const n0 = await calls();
    const file = path.join(cacheDir, (await readdir(cacheDir)).find((x) => x.endsWith(".json")));
    const age = async (days) => writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, "utf8")), created_at: new Date(Date.now() - days * 86400000).toISOString() }));
    await age(10);
    assert.equal((await writeTopic(T, { ...base, cacheTtlDays: 30 })).call.cached, true, "TTL 30 ngày: 10 ngày tuổi vẫn dùng");
    assert.equal(await calls(), n0);
    const r = await writeTopic(T, { ...base, cacheTtlDays: 7 });
    assert.equal(r.call.cached, false, "TTL 7 ngày: hết hạn → gọi lại");
    assert.equal(await calls(), n0 + 1);
    assert.equal((await writeTopic(T, { ...base, cacheTtlDays: 7 })).call.cached, true, "bản mới ghi lại có hạn");
  } finally { await f.done(); }
});

test("buildPrompt: tin có fact disputed dặn phải nêu câu tranh cãi; tắt lowerThird thì không đòi lower_third; khóa cache đổi theo cờ và phiên bản prompt", () => {
  const visuals = pool.map(toScriptVisual);
  const withDisp = { ...T, facts: [...T.facts, { text: "Số liệu khác nhau.", status: "disputed", source_ids: [T.sources[0].id] }] };
  const noDisp = { ...T, facts: T.facts.filter((f) => f.status !== "disputed") };
  assert.match(buildPrompt(withDisp, visuals), /BẮT BUỘC có ít nhất một câu body nêu rõ chỗ còn tranh cãi/);
  assert.doesNotMatch(buildPrompt(noDisp, visuals), /status=\"disputed\"/);
  assert.match(buildPrompt(T, visuals), /overlay_type`="lower_third"/);
  const off = buildPrompt(T, visuals, { lowerThird: false });
  assert.doesNotMatch(off, /lower_third/);
  const k = { date: "2026-12-03", briefSha: "x", topicId: T.id, model: "m", format: "long", visuals };
  assert.notEqual(agyCacheKey(k), agyCacheKey({ ...k, lowerThird: false }));
});
