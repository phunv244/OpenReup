/** web/lib/load-state.ts (logic thuần của StudioProvider): giữ dữ liệu cũ khi lỗi một phần, ba trạng thái, gom toast, giới hạn 30 s. */
import "./isolate.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BAD_DATA_ERROR, NETWORK_ERROR, PARTS, failures, initialParts, isTaskState, mergeOutcomes, partStatus, settle, toastMessages,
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

test("isTaskState: bỏ phản hồi lỗi hoặc thiếu running boolean", () => {
  assert.equal(isTaskState({ running: false, history: [] }), true);
  assert.equal(isTaskState({ running: true }), true);
  assert.equal(isTaskState({ ok: false, error: "Lỗi máy chủ (HTTP 500)" }), false);
  assert.equal(isTaskState({ running: "yes" }), false);
  assert.equal(isTaskState({}), false);
  assert.equal(isTaskState(null), false);
});
