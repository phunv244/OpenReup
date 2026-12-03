import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// Nạp động mọi tệp src/**/*.mjs để bắt lỗi import thiếu (vd. quên `import fs from "node:fs"`).
// Tệp có shebang là điểm vào CLI (chạy ngay khi nạp) nên chỉ kiểm cú pháp bằng `node --check` ở CI.
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");

async function* walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith(".mjs")) yield p;
  }
}

test("mọi module trong src/ nạp được (trừ điểm vào CLI)", async () => {
  const loaded = [];
  for await (const file of walk(SRC)) {
    if ((await readFile(file, "utf8")).startsWith("#!")) continue;
    await assert.doesNotReject(import(pathToFileURL(file).href), path.relative(SRC, file));
    loaded.push(path.relative(SRC, file));
  }
  assert.ok(loaded.length >= 8, `chỉ nạp được ${loaded.length} module`);
});
