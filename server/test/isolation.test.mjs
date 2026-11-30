/**
 * K5: không file test nào được nạp mã server trước khi trỏ dữ liệu ra thư mục tạm.
 * Hợp lệ khi: (a) dòng import đầu tiên là `import "./isolate.mjs"`, hoặc
 * (b) không import tĩnh mã server ("../...") và gọi setupApp(...) trước lần `import("../...")` đầu tiên.
 * Test chỉ đọc mã nguồn; trace lúc chạy (strace) vẫn là bằng chứng chính.
 */
import "./isolate.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));

const STATIC_IMPORT = /^\s*import\s+(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/gm;
const SERVER_SPEC = /^\.\.\//;

/** Trả về lý do vi phạm, hoặc null nếu file test cô lập đúng. */
export function isolationProblem(src) {
  const specs = [...src.matchAll(STATIC_IMPORT)].map((m) => m[1]);
  if (specs[0] === "./isolate.mjs") return null;
  const staticServer = specs.find((s) => SERVER_SPEC.test(s));
  if (staticServer) return `import tĩnh mã server "${staticServer}" mà không import "./isolate.mjs" đầu tiên`;
  const dyn = src.search(/import\(\s*["']\.\.\//);
  if (dyn === -1) return null;
  const setup = src.search(/\bsetupApp\(/);
  if (setup === -1 || setup > dyn) return "nạp động mã server trước khi gọi setupApp(...)";
  return null;
}

test("isolationProblem bắt đúng các mẫu sai và cho qua mẫu đúng", () => {
  assert.equal(isolationProblem(`import "./isolate.mjs";\nimport { ROOT } from "../config.mjs";`), null);
  assert.equal(isolationProblem(`import { setupApp } from "./helpers.mjs";\nconst x = await setupApp();\nawait import("../app.mjs");`), null);
  assert.equal(isolationProblem(`import assert from "node:assert";\ntest("x", () => 1);`), null);
  assert.match(isolationProblem(`import { ROOT } from "../config.mjs";`), /import tĩnh/);
  assert.match(isolationProblem(`import assert from "node:assert";\nimport "./isolate.mjs";\nimport { x } from "../a.mjs";`), /import tĩnh/);
  assert.match(isolationProblem(`import { setupApp } from "./helpers.mjs";\nawait import("../app.mjs");\nawait setupApp();`), /trước khi gọi setupApp/);
  assert.match(isolationProblem(`import fs from "node:fs";\nconst { MODULES } = await import("../app.mjs");`), /trước khi gọi setupApp/);
});

test("mọi *.test.mjs trỏ dữ liệu ra thư mục tạm trước khi nạp mã server", () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".test.mjs"));
  assert.ok(files.length > 0);
  const bad = files.map((f) => [f, isolationProblem(fs.readFileSync(path.join(DIR, f), "utf8"))]).filter(([, p]) => p);
  assert.deepEqual(bad, []);
});
