/** Đăng ký node: workflow chạy thật theo thứ tự PIPELINE; DISABLED_NODES chỉ để hiển thị. Thêm node = thêm 1 file + 1 dòng ở đây. */
import assets from "./assets.mjs";
import { DISABLED_NODES } from "./disabled.mjs";
import exportNode from "./export.mjs";
import render from "./render.mjs";
import script from "./script.mjs";
import tts from "./tts.mjs";

export const PIPELINE = Object.freeze([script, tts, assets, render, exportNode]);
export const NODE_BY_ID = new Map([...PIPELINE, ...DISABLED_NODES].map((n) => [n.id, n]));
export { DISABLED_NODES };
export const nodeDefs = () => [...PIPELINE.map((n) => ({ id: n.id, label: n.label, kind: n.kind, enabled: true })), ...DISABLED_NODES.map((n) => ({ id: n.id, label: n.label, kind: "disabled", enabled: false, reason: n.reason }))];
