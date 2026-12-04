#!/usr/bin/env node
/** Bản MẪU 9:16 (RSS + chủ đề cấu hình tay), giữ để tái hiện; luồng chính thức đọc bản tin Research approved.
 * Dựng video mẫu: tin → kịch bản → TTS → hình → nền FFmpeg → lớp phủ Remotion → ghép. Không đụng app 3456. */
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildAss } from "../ass.mjs";
import { dayCacheDir, resolveShots } from "../media/index.mjs";
import { fetchFeeds, matchTopics } from "./news.mjs";
import { renderOverlays } from "../overlay.mjs";
import { composeFinal, renderBackground } from "../render.mjs";
import { buildScript, scriptToMarkdown } from "../script.mjs";
import { loadRenderConfig, resolveEdgeBin } from "../config.mjs";
import { mixMaster, probeDuration, synthesizeSentences } from "../tts.mjs";

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.join(HERE, "..", "..");
const REPO = path.join(PKG, "..", "..");
const cfgFile = process.argv[2] ?? path.join(PKG, "config", "sample", "topics.2026-12-03.json");

const timings = {};
const timed = async (name, fn) => { const t = performance.now(); try { return await fn(); } finally { timings[name] = +((performance.now() - t) / 1000).toFixed(1); console.log(`[${name}] ${timings[name]}s`); } };
const t0 = performance.now();

const render = await loadRenderConfig();
const cfg = { voice: render.voice, rate: render.rate, ...JSON.parse(await readFile(cfgFile, "utf8")) };
const feedCfg = JSON.parse(await readFile(path.join(PKG, "config", "sample", "feeds.json"), "utf8"));
const jobId = Date.now().toString(36);
const outDir = path.join(REPO, "downloads", "news", `politics-${cfg.date}-${jobId}`);
const work = path.join(outDir, "_work");
const mediaDir = path.join(outDir, "media");
await mkdir(work, { recursive: true });
const ddmmyyyy = cfg.date.split("-").reverse().join("/");

// 1. Lấy tin
const { matched, feedErrors } = await timed("news", async () => {
  const { items, errors } = await fetchFeeds(feedCfg.feeds);
  return { matched: matchTopics(items, cfg.topics), feedErrors: errors };
});
await writeFile(path.join(outDir, "sources.json"), JSON.stringify({ date: cfg.date, fetchedAt: new Date().toISOString(), feeds: feedCfg.feeds.map(({ id, outlet, url }) => ({ id, outlet, url })), feedErrors, topics: matched }, null, 2));

// 2. Kịch bản (template; LLM không dùng cho bản mẫu để câu ↔ hình khớp xác định)
const script = await timed("script", async () => buildScript(cfg, matched, { mode: "template", modeReason: "bản mẫu: câu gắn sẵn với hình để khớp chủ đề xác định; không gọi agy" }));
await writeFile(path.join(outDir, "script.json"), JSON.stringify(script, null, 2));
await writeFile(path.join(outDir, "script.md"), scriptToMarkdown(script, cfg));

// 3. TTS
const { timeline, total, audioFile } = await timed("tts", async () => {
  const clips = await synthesizeSentences(script.sentences, { voice: cfg.voice, dir: path.join(REPO, "downloads", "news", "_cache", "tts"), rate: cfg.rate, edgeBin: resolveEdgeBin(render), concurrency: render.ttsConcurrency });
  const gaps = script.sentences.map((s, i) => { const nx = script.sentences[i + 1]; return !nx ? 0.6 : nx.topicId !== s.topicId || nx.kind !== s.kind ? 0.8 : 0.3; });
  const audioFile = path.join(work, "master.wav");
  const m = await mixMaster(clips, gaps, audioFile);
  return { ...m, audioFile };
});

// 4. Hình
const shotDefs = [...cfg.extraShots, ...cfg.topics.flatMap((t) => t.shots)];
const { credits, shotFiles } = await timed("media", async () => {
  const cacheDir = await dayCacheDir(path.join(REPO, "downloads", "news", "_cache", "commons"), cfg.date);
  return resolveShots(shotDefs, { cacheDir, mediaDir });
});
await writeFile(path.join(outDir, "credits.json"), JSON.stringify(credits, null, 2));

// 5. Cảnh = các câu liền nhau cùng (chủ đề, hình). Ranh giới cảnh = đầu câu đầu tiên của cảnh kế.
const scenes = [];
for (const s of script.sentences) {
  const key = `${s.kind}:${s.topicId}:${s.shot}`, tl = timeline.find((x) => x.id === s.id);
  const last = scenes.at(-1);
  if (last && last.key === key) last.endSentence = s.id; else scenes.push({ key, kind: s.kind, topicId: s.topicId, shot: s.shot, startSentence: s.id, endSentence: s.id, start: tl.start });
}
scenes.forEach((sc, i) => { sc.start = i === 0 ? 0 : sc.start; sc.end = i + 1 < scenes.length ? scenes[i + 1].start : total; sc.dur = sc.end - sc.start; });

const bg = path.join(work, "bg.mp4");
await timed("background", () => renderBackground(scenes.map((s) => ({ image: shotFiles.get(s.shot), dur: s.dur })), bg));

// 6. Lớp phủ Remotion
const creditOf = (shot) => { const c = credits.find((x) => x.shot === shot); return c.kind === "generated" ? "Đồ họa: OpenReup (tự tạo)" : `Ảnh: ${c.author} · ${c.license} · Wikimedia Commons`; };
const topicNo = (id) => cfg.topics.findIndex((t) => t.id === id) + 1;
const overlayProps = scenes.map((sc) => {
  const t = cfg.topics.find((x) => x.id === sc.topicId), m = matched.find((x) => x.topicId === sc.topicId);
  return { kind: sc.kind, date: ddmmyyyy, disclaimer: cfg.disclaimer, topicNo: topicNo(sc.topicId), topicCount: cfg.topics.length, topicTitle: t?.title ?? "", bullets: t?.bullets ?? [], sources: m?.outlets ?? [], credit: creditOf(sc.shot) };
});
const overlayFiles = await timed("overlay", () => renderOverlays(overlayProps, path.join(work, "overlay")));

// 7. Ghép
const assFile = path.join(work, "subs.ass");
await writeFile(assFile, buildAss(script.sentences, timeline));
const finalMp4 = path.join(outDir, `politics-${cfg.date}-sample.mp4`);
await timed("compose", () => composeFinal({ bg, ass: assFile, audio: audioFile, outFile: finalMp4, duration: total, overlays: scenes.map((sc, i) => ({ file: overlayFiles[i], start: sc.start, end: sc.end + 0.01 })) }));

timings.total = +((performance.now() - t0) / 1000).toFixed(1);
const duration = await probeDuration(finalMp4);
const summary = { jobId, outDir, mp4: finalMp4, duration, scenes: scenes.length, timings, peakRssMBNodeOnly: Math.round(process.resourceUsage().maxRSS / 1024) };
await writeFile(path.join(outDir, "build-report.json"), JSON.stringify({ ...summary, scenes: scenes.map(({ key, start, end }) => ({ key, start: +start.toFixed(2), end: +end.toFixed(2) })) }, null, 2));
console.log(JSON.stringify(summary, null, 2));
