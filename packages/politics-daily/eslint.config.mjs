// Chỉ kiểm `no-undef` cho gói politics-daily (bắt thiếu import như `node:fs`). Không kéo cả repo.
// Chạy: npx --yes eslint@9 -c packages/politics-daily/eslint.config.mjs packages/politics-daily/src packages/politics-daily/test
const nodeGlobals = Object.fromEntries([
  "process", "console", "Buffer", "URL", "URLSearchParams", "AbortController", "AbortSignal", "TextDecoder", "TextEncoder",
  "setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate", "queueMicrotask",
  "structuredClone", "fetch", "Headers", "Request", "Response", "FormData", "Blob", "performance", "globalThis",
].map((n) => [n, "readonly"]));

export default [
  {
    files: ["**/*.mjs"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: nodeGlobals },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: { "no-undef": "error" },
  },
];
