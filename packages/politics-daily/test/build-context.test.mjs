import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildRenderContext } from "../src/video/build-context.mjs";

const brief = {
  date: "03/12/2026",
  topics: [
    { id: "b", rank: 2, title: "Tiêu đề dài hai", shortTitle: "Tin hai", region: "Trung Đông", updatedAt: "2026-12-03T10:00:00+07:00", sources: [{ id: "s1", outlet: "Reuters" }, { id: "s2", outlet: "BBC News" }] },
    { id: "a", rank: 1, title: "Tiêu đề dài một", region: "Châu Âu", updatedAt: "2026-12-03T11:00:00+07:00", sources: [{ id: "s1", outlet: "BBC News" }, { id: "s2", outlet: "France 24" }, { id: "s3", outlet: "BBC News" }] },
  ],
};
const mk = async () => { const d = await mkdtemp(path.join(tmpdir(), "bc-")); await writeFile(path.join(d, "v1.jpg"), "x"); return d; };
const doc = { scenes: [{ id: "s1", type: "image", meta: { visual_ref: "v1" } }, { id: "s2", type: "card", card: { kind: "intro" } }] };

test("build-context: gắn tệp, tiêu đề mở đầu theo rank dùng shortTitle (thiếu thì title), nguồn kết xếp hạng", async () => {
  const d = await mk();
  const r = await buildRenderContext(doc, brief, { mediaDirs: [d] });
  assert.equal(r.attached, 1);
  assert.equal(r.doc.scenes[0].file, path.join(d, "v1.jpg"));
  assert.deepEqual(r.ctx.introTitles, ["Tiêu đề dài một", "Tin hai"]);
  assert.deepEqual(r.ctx.outroSources, ["BBC News", "France 24", "Reuters"]); // BBC 2 tin, còn lại 1 tin theo chữ cái
  assert.equal(r.ctx.topics.a.index, 1);
  assert.deepEqual(r.ctx.topics.a.sourceOutlets, { s1: "BBC News", s2: "France 24", s3: "BBC News" });
  assert.equal(doc.scenes[0].file, undefined, "không đổi doc gốc");
});

test("build-context: thiếu tệp → E_MEDIA; allowMissing chỉ báo; brief rỗng/ngày sai → E_ARG", async () => {
  const d = await mk();
  const bad = { scenes: [{ id: "s9", type: "image", meta: { visual_ref: "nope" } }] };
  await assert.rejects(buildRenderContext(bad, brief, { mediaDirs: [d] }), { code: "E_MEDIA" });
  const r = await buildRenderContext(bad, brief, { mediaDirs: [d], allowMissing: true });
  assert.equal(r.missing.length, 1);
  await assert.rejects(buildRenderContext(doc, { ...brief, topics: [] }, { mediaDirs: [d] }), { code: "E_ARG" });
  await assert.rejects(buildRenderContext(doc, { ...brief, date: "2026-12-03" }, { mediaDirs: [d] }), { code: "E_ARG" });
});

test("build-context: tiêu đề thẻ tin dùng shortTitle (thiếu thì title), không tự cắt", async () => {
  const d = await mk();
  const r = await buildRenderContext(doc, brief, { mediaDirs: [d] });
  assert.equal(r.ctx.topics.b.title, "Tin hai");
  assert.equal(r.ctx.topics.a.title, "Tiêu đề dài một");
});

test("build-context: tin thiếu id/rank/title, trùng id/rank, topic_id lạ → E_FIELD/E_DOC có tên rõ", async () => {
  const d = await mk(), t = brief.topics;
  const run = (topics, dc = doc) => buildRenderContext(dc, { ...brief, topics }, { mediaDirs: [d] });
  await assert.rejects(run([{ ...t[0], id: undefined }]), { code: "E_FIELD", field: "topics[0].id" });
  await assert.rejects(run([{ ...t[0], id: "  " }]), { code: "E_FIELD" });
  await assert.rejects(run([{ ...t[0], rank: undefined }]), { code: "E_FIELD", message: /thiếu rank/ });
  await assert.rejects(run([{ ...t[0], rank: "1" }]), { code: "E_FIELD" });
  await assert.rejects(run([{ ...t[0], title: "" }]), { code: "E_FIELD" });
  await assert.rejects(run([null]), { code: "E_FIELD" });
  await assert.rejects(run([t[0], { ...t[1], id: t[0].id }]), { code: "E_DOC", message: /trùng "b"|trùng "a"/ });
  await assert.rejects(run([t[0], { ...t[1], rank: t[0].rank }]), { code: "E_DOC", message: /rank bị trùng/ });
  const stray = { scenes: [{ id: "s1", type: "card", card: { kind: "intro" }, meta: { topic_id: "zzz" } }] };
  await assert.rejects(run(t, stray), { code: "E_DOC", topic_ids: ["zzz"] });
});
