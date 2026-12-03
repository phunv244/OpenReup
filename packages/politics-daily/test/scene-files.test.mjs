import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { attachSceneFiles } from "../src/video/scene-files.mjs";

test("attachSceneFiles: gắn theo visual_ref, không đổi doc gốc, liệt kê cảnh thiếu, chặn ref có '../'", async () => {
  const d = await mkdtemp(path.join(tmpdir(), "pd-sf-"));
  try {
    await mkdir(path.join(d, "media")); await mkdir(path.join(d, "broll"));
    await writeFile(path.join(d, "media", "v1.png"), "x"); await writeFile(path.join(d, "broll", "v2.mp4"), "x");
    const doc = { scenes: [
      { id: "a", type: "image", meta: { visual_ref: "v1" } }, { id: "b", type: "video", meta: { visual_ref: "v2" } },
      { id: "c", type: "image", meta: { visual_ref: "nope" } }, { id: "e", type: "image", meta: { visual_ref: "../x" } }, { id: "f", type: "card", meta: {} },
    ] };
    const r = await attachSceneFiles(doc, { mediaDirs: [path.join(d, "media"), path.join(d, "broll")] });
    assert.equal(r.attached, 2);
    assert.equal(r.doc.scenes[0].file, path.join(d, "media", "v1.png"));
    assert.equal(r.doc.scenes[1].file, path.join(d, "broll", "v2.mp4"));
    assert.deepEqual(r.missing.map((m) => m.scene_id), ["c", "e"]);
    assert.equal(doc.scenes[0].file, undefined, "doc gốc không đổi");
    await assert.rejects(attachSceneFiles(doc, { mediaDirs: [] }), { code: "E_ARG" });
  } finally { await rm(d, { recursive: true, force: true }); }
});
