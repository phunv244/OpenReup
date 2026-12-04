// Remotion được ghim chính xác (không ^ ~) và khớp package-lock riêng của gói; CI không cài Remotion/ffmpeg nên chỉ kiểm tệp.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = async (n) => JSON.parse(await readFile(new URL(`../${n}`, import.meta.url), "utf8"));
const PINNED = { remotion: "4.0.484", "@remotion/bundler": "4.0.484", "@remotion/renderer": "4.0.484", react: "18.3.1", "react-dom": "18.3.1" };

test("package.json ghim chính xác Remotion/React (không dải phiên bản)", async () => {
  const { dependencies } = await read("package.json");
  assert.deepEqual(dependencies, PINNED);
  for (const v of Object.values(dependencies)) assert.match(v, /^\d+\.\d+\.\d+$/);
});

test("package-lock khớp package.json và mọi gói @remotion/* cùng phiên bản 4.0.484", async () => {
  const lock = await read("package-lock.json");
  assert.deepEqual(lock.packages[""].dependencies, PINNED);
  for (const [name, v] of Object.entries(PINNED)) assert.equal(lock.packages[`node_modules/${name}`]?.version, v, name);
  const remotionPkgs = Object.entries(lock.packages).filter(([k]) => /node_modules\/(@remotion\/|remotion$)/.test(k));
  assert.ok(remotionPkgs.length >= 3);
  for (const [k, v] of remotionPkgs) assert.equal(v.version, "4.0.484", k);
});
