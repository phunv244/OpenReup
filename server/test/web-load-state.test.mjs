/** web/lib/load-state.ts (logic thuần của StudioProvider): giữ dữ liệu cũ khi lỗi một phần, ba trạng thái, gom toast, giới hạn 30 s. */
import "./isolate.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BAD_DATA_ERROR, MAIN_PARTS, NETWORK_ERROR, PARTS, failures, gateOutcomes, initialParts, initialSeqs, isTaskState, mergeOutcomes, partStatus,
  settle, shouldBackgroundLoad, toastMessages, gateState, guardState, loadErrorText,
} from "../../web/lib/load-state.ts";

const apply = (d, part, value) => ({ ...d, [part]: value });
const ok = (value) => ({ ok: true, value });
const fail = (error) => ({ ok: false, error });

test("settle: dữ liệu / object có error / lỗi mạng / JSON hỏng / không phải object", async () => {
  assert.deepEqual(await settle(Promise.resolve({ projects: [] })), ok({ projects: [] }));
  assert.deepEqual(await settle(Promise.resolve({ ok: false, error: "lỗi thử" })), fail("lỗi thử"));
  assert.deepEqual(await settle(Promise.reject(new TypeError("Failed to fetch"))), fail(NETWORK_ERROR));
  assert.deepEqual(await settle(Promise.reject(new SyntaxError("Unexpected token"))), fail(BAD_DATA_ERROR));
  assert.deepEqual(await settle(Promise.resolve(null)), fail(BAD_DATA_ERROR));
});

test("partStatus: chưa tải -> loading; lỗi lần đầu -> error; đã có dữ liệu thì lỗi nền vẫn ready", () => {
  assert.equal(partStatus({ ready: false, error: "" }), "loading");
  assert.equal(partStatus({ ready: false, error: "x" }), "error");
  assert.equal(partStatus({ ready: true, error: "x" }), "ready");
  assert.equal(partStatus({ ready: true, error: "" }), "ready");
});

test("mergeOutcomes: phần lỗi giữ giá trị cũ + ghi error, phần khác vẫn cập nhật", () => {
  const parts0 = initialParts();
  assert.ok(PARTS.every((p) => parts0[p].ready === false && parts0[p].error === ""));
  const first = mergeOutcomes({}, parts0, Object.fromEntries(PARTS.map((p) => [p, ok(`${p}-1`)])), apply);
  assert.ok(PARTS.every((p) => first.parts[p].ready && first.data[p] === `${p}-1`));
  const second = mergeOutcomes(first.data, first.parts, { ...Object.fromEntries(PARTS.map((p) => [p, ok(`${p}-2`)])), projects: fail("lỗi thử") }, apply);
  assert.equal(second.data.projects, "projects-1");
  assert.deepEqual(second.parts.projects, { ready: true, error: "lỗi thử" });
  for (const p of PARTS.filter((x) => x !== "projects")) assert.equal(second.data[p], `${p}-2`);
  const third = mergeOutcomes(second.data, second.parts, { projects: ok("projects-3") }, apply);
  assert.deepEqual(third.parts.projects, { ready: true, error: "" });
  assert.equal(third.data.projects, "projects-3");
  // Lỗi ngay lần đầu: chưa ready, có error.
  const firstFail = mergeOutcomes({}, parts0, { sources: fail("x") }, apply);
  assert.deepEqual(firstFail.parts.sources, { ready: false, error: "x" });
  assert.equal(firstFail.data.sources, undefined);
});

test("mergeOutcomes không sửa object đầu vào", () => {
  const parts = initialParts();
  const data = { projects: "cũ" };
  mergeOutcomes(data, parts, { projects: ok("mới"), sources: fail("x") }, apply);
  assert.deepEqual(data, { projects: "cũ" });
  assert.deepEqual(parts.sources, { ready: false, error: "" });
});

test("toastMessages: gom phần cùng lỗi, bỏ asr, lỗi mạng dùng câu sẵn có", () => {
  const shown = new Map();
  const msgs = toastMessages(
    failures({ projects: fail("lỗi thử"), sources: fail("lỗi thử"), dubbed: fail("khác"), asr: fail("không có .venv"), voices: ok({}) }),
    shown,
    1000
  );
  // Thứ tự theo PARTS.
  assert.deepEqual(msgs, ["Không tải được bản lồng tiếng: khác", "Không tải được video nguồn, dự án: lỗi thử"]);
  assert.deepEqual(toastMessages(failures({ videos: fail(NETWORK_ERROR), fonts: fail(NETWORK_ERROR) }), new Map(), 0), [NETWORK_ERROR]);
});

test("toastMessages: mỗi phần + lỗi tối đa 1 lần / 30 s, kể cả khi hồi phục rồi lỗi lại", () => {
  const shown = new Map();
  const f = failures({ projects: fail("lỗi thử") });
  assert.equal(toastMessages(f, shown, 0).length, 1);
  assert.equal(toastMessages(f, shown, 10_000).length, 0);
  // hồi phục (không có lỗi) rồi lỗi lại trong 30 s: vẫn không báo
  assert.equal(toastMessages([], shown, 15_000).length, 0);
  assert.equal(toastMessages(f, shown, 29_999).length, 0);
  // lỗi khác nội dung thì báo ngay
  assert.equal(toastMessages(failures({ projects: fail("lỗi khác") }), shown, 29_999).length, 1);
  assert.equal(toastMessages(f, shown, 30_000).length, 1);
});

test("toastMessages: lỗi mạng dùng một khóa chung cho mọi phần, không lặp trong 30 s", () => {
  const shown = new Map();
  assert.deepEqual(toastMessages(failures({ projects: fail(NETWORK_ERROR) }), shown, 0), [NETWORK_ERROR]);
  // phần khác cũng lỗi mạng (lượt tải sau, Thử lại): cùng một câu, không báo lại
  assert.deepEqual(toastMessages(failures({ sources: fail(NETWORK_ERROR) }), shown, 5_000), []);
  assert.deepEqual(toastMessages(failures({ voices: fail(NETWORK_ERROR), fonts: fail(NETWORK_ERROR) }), shown, 29_999), []);
  assert.deepEqual(toastMessages(failures({ sources: fail(NETWORK_ERROR) }), shown, 30_000), [NETWORK_ERROR]);
  // đối chứng: lỗi khác lỗi mạng vẫn tính theo từng phần
  assert.equal(toastMessages(failures({ sources: fail("lỗi thử") }), shown, 30_001).length, 1);
  assert.equal(toastMessages(failures({ projects: fail("lỗi thử") }), shown, 30_002).length, 1);
});

test("isTaskState: bỏ phản hồi lỗi hoặc thiếu running boolean", () => {
  assert.equal(isTaskState({ running: false, history: [] }), true);
  assert.equal(isTaskState({ running: true }), true);
  assert.equal(isTaskState({ ok: false, error: "Lỗi máy chủ (HTTP 500)" }), false);
  assert.equal(isTaskState({ running: "yes" }), false);
  assert.equal(isTaskState({}), false);
  assert.equal(isTaskState(null), false);
});

// ---- K2: số thứ tự lượt tải ----
/** Mô phỏng commit của StudioProvider: lọc theo số thứ tự rồi gộp; trả số toast phát ra. */
function harness() {
  const st = { data: {}, parts: initialParts(), seqs: initialSeqs(), shown: new Map(), toasts: 0 };
  st.commit = (seq, outcomes, now = 0) => {
    const acc = gateOutcomes(st.seqs, seq, outcomes);
    ({ data: st.data, parts: st.parts } = mergeOutcomes(st.data, st.parts, acc, apply));
    st.toasts += toastMessages(failures(acc), st.shown, now).length;
  };
  return st;
}

test("K2: hai lượt về ngược thứ tự -> giữ dữ liệu của lượt bắt đầu sau", () => {
  const st = harness();
  st.commit(2, { projects: ok("mới") });
  st.commit(1, { projects: ok("cũ") });
  assert.equal(st.data.projects, "mới");
  assert.deepEqual(st.parts.projects, { ready: true, error: "" });
});

test("K2: lỗi của lượt mới về trước, thành công của lượt cũ về sau -> bỏ kết quả cũ, giữ dữ liệu đang có và lỗi", () => {
  const st = harness();
  st.commit(1, { projects: ok("v1") });
  st.commit(3, { projects: fail("lỗi thử") });
  st.commit(2, { projects: ok("v2") });
  assert.equal(st.data.projects, "v1");
  assert.deepEqual(st.parts.projects, { ready: true, error: "lỗi thử" });
  assert.equal(st.toasts, 1);
});

test("K2-07: asr, lượt bắt đầu sau lỗi -> dữ liệu của lượt cũ về muộn không đè", () => {
  // refreshAsr và reload dùng chung loadSeq nên 2 thứ tự của K2-07 đều là: lượt 2 bắt đầu trước, lượt 3 sau.
  {
    const st = harness();
    st.commit(1, { asr: ok("A0") });
    st.commit(3, { asr: fail("ASR-MOI-500") }); // lượt bắt đầu sau lỗi, về trước
    st.commit(2, { asr: ok("A-cu") }); // lượt bắt đầu trước về muộn
    assert.equal(st.data.asr, "A0");
    assert.deepEqual(st.parts.asr, { ready: true, error: "ASR-MOI-500" });
  }
  // đối chứng: lượt mới thành công thì nhận; lượt cũ về muộn sau đó bị bỏ
  const st = harness();
  st.commit(1, { asr: ok("A0") });
  st.commit(3, { asr: ok("A2") });
  st.commit(2, { asr: ok("A1") });
  assert.equal(st.data.asr, "A2");
  assert.deepEqual(st.parts.asr, { ready: true, error: "" });
});

test("K2: lần đầu lỗi mới về trước, thành công cũ về sau -> vẫn là lỗi (chưa ready)", () => {
  const st = harness();
  st.commit(2, { projects: fail("lỗi thử") });
  st.commit(1, { projects: ok("v1") });
  assert.deepEqual(st.parts.projects, { ready: false, error: "lỗi thử" });
  assert.equal(partStatus(st.parts.projects), "error");
});

test("K2: lỗi cũ về muộn sau thành công mới -> bỏ, không toast, không gắn lỗi", () => {
  const st = harness();
  st.commit(2, { projects: ok("v2") });
  st.commit(1, { projects: fail("lỗi thử") });
  assert.deepEqual(st.parts.projects, { ready: true, error: "" });
  assert.equal(st.data.projects, "v2");
  assert.equal(st.toasts, 0);
});

test("K2: asr ghi riêng, về muộn không chặn và không bị lượt cũ ghi đè", () => {
  const st = harness();
  st.commit(1, Object.fromEntries(MAIN_PARTS.map((p) => [p, ok(`${p}-1`)])));
  assert.equal(partStatus(st.parts.asr), "loading");
  assert.ok(MAIN_PARTS.every((p) => st.parts[p].ready));
  st.commit(2, { asr: ok("asr-2") }); // refreshAsr bắt đầu sau
  st.commit(1, { asr: ok("asr-1") }); // asr của lượt đầu về muộn
  assert.equal(st.data.asr, "asr-2");
  assert.equal(st.toasts, 0);
});

test("K2: lượt nền bỏ qua khi lượt gần nhất < 2 s hoặc còn lượt chạy < 10 s", () => {
  assert.equal(shouldBackgroundLoad(10_000, 8_500, []), false);
  assert.equal(shouldBackgroundLoad(10_000, 8_000, []), true);
  assert.equal(shouldBackgroundLoad(20_000, 15_000, [15_000]), false);
  assert.equal(shouldBackgroundLoad(25_000, 15_000, [15_000]), true); // lượt treo quá 10 s không chặn mãi
  // 3 lần quay lại tab trong 1 s sau 1 lượt vừa bắt đầu: không chạy lượt nào thêm.
  let started = 0, last = 0;
  const inflight = [];
  for (const t of [5_000, 5_400, 5_900]) if (shouldBackgroundLoad(t, last, inflight)) { started++; last = t; inflight.push(t); }
  assert.equal(started, 1);
});

// ---- K1b: trạng thái vùng nội dung ----
const partsWith = (over) => ({ ...initialParts(), ...over });
test("gateState: lỗi thắng đang tải, phần lỗi đầu tiên theo required, đã ready mà lỗi nền vẫn là nội dung", () => {
  const P = partsWith({ sources: { ready: false, error: "" }, dubbed: { ready: false, error: "lỗi d" } });
  assert.deepEqual(gateState(P, ["sources", "dubbed"]), { view: "error", error: "lỗi d" });
  const Q = partsWith({ sources: { ready: false, error: "lỗi s" }, dubbed: { ready: false, error: "lỗi d" } });
  assert.deepEqual(gateState(Q, ["dubbed", "sources"]), { view: "error", error: "lỗi d" });
  assert.deepEqual(gateState(Q, ["sources", "dubbed"]), { view: "error", error: "lỗi s" });
  assert.deepEqual(gateState(initialParts(), ["projects"]), { view: "loading" });
  assert.deepEqual(gateState(partsWith({ projects: { ready: true, error: "lỗi nền" } }), ["projects"]), { view: "content" });
  assert.deepEqual(gateState(partsWith({ projects: { ready: true, error: "" } }), ["projects"]), { view: "content" });
  assert.deepEqual(gateState(initialParts(), []), { view: "content" });
});

test("guardState: đủ 4 nhánh, gồm ready + lỗi + thiếu dự án", () => {
  assert.deepEqual(guardState(true, { ready: true, error: "lỗi nền" }), { view: "content" });
  assert.deepEqual(guardState(true, { ready: false, error: "" }), { view: "content" });
  assert.deepEqual(guardState(false, { ready: true, error: "lỗi thử" }), { view: "error", error: "lỗi thử" });
  assert.deepEqual(guardState(false, { ready: false, error: "lỗi thử" }), { view: "error", error: "lỗi thử" });
  assert.deepEqual(guardState(false, { ready: true, error: "" }), { view: "redirect" });
  assert.deepEqual(guardState(false, { ready: false, error: "" }), { view: "loading" });
});

test("guardState: danh sách có từ trước khi mở id này (chuyển trong app) -> đang tải, chưa về \"/\"", () => {
  assert.deepEqual(guardState(false, { ready: true, error: "" }, true), { view: "loading" });
  assert.deepEqual(guardState(false, { ready: true, error: "lỗi thử" }, true), { view: "error", error: "lỗi thử" });
  assert.deepEqual(guardState(true, { ready: true, error: "" }, true), { view: "content" });
  // tải lại xong (không còn cũ) mà vẫn không có id -> về "/" (K1-03)
  assert.deepEqual(guardState(false, { ready: true, error: "" }, false), { view: "redirect" });
});

test("loadErrorText: mạng, JSON hỏng, HTTP N, câu server có và không có dấu chấm cuối", () => {
  assert.equal(loadErrorText(NETWORK_ERROR), "Không kết nối được máy chủ OpenReup. Kiểm tra máy chủ đã chạy rồi bấm Thử lại.");
  assert.equal(loadErrorText(BAD_DATA_ERROR), "Máy chủ trả dữ liệu không đọc được. Bấm Thử lại sau ít giây.");
  assert.equal(loadErrorText("Lỗi máy chủ (HTTP 500)"), "Máy chủ gặp lỗi. Bấm Thử lại sau ít giây.");
  assert.equal(loadErrorText("Lỗi máy chủ (HTTP 502)"), "Máy chủ gặp lỗi. Bấm Thử lại sau ít giây.");
  assert.equal(loadErrorText("Hết dung lượng đĩa."), "Máy chủ báo lỗi: Hết dung lượng đĩa. Bấm Thử lại sau ít giây.");
  assert.equal(loadErrorText("Hết dung lượng đĩa  "), "Máy chủ báo lỗi: Hết dung lượng đĩa. Bấm Thử lại sau ít giây.");
  assert.doesNotMatch(loadErrorText("Lỗi máy chủ (HTTP 503)"), /HTTP|\d{3}/);
});
