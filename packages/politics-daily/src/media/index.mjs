/** Module lấy hình theo chủ đề: tìm → kiểm giấy phép → cache (TTL theo ngày) → resize → credits. */
import { copyFile, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { fetchAndResize, searchCommons } from "./commons.mjs";
import { makeGraphic } from "./graphic.mjs";

/** Cache theo ngày: <root>/<YYYY-MM-DD>; xoá thư mục ngày cũ hơn `keepDays`. */
export async function dayCacheDir(root, date, keepDays = 7) {
  const dir = path.join(root, date);
  await mkdir(dir, { recursive: true });
  const cutoff = new Date(date).getTime() - keepDays * 86400_000;
  for (const d of await readdir(root).catch(() => [])) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d).getTime() < cutoff) await rm(path.join(root, d), { recursive: true, force: true });
  }
  return dir;
}

export function assertCredit(c) {
  for (const k of ["file", "sourceUrl", "author", "license", "licenseUrl"]) {
    if (!c[k] || (k === "author" && /^unknown$/i.test(c[k]))) throw new Error(`Thiếu ghi công "${k}" cho ${c.file ?? "?"}`);
  }
}

/** @returns {{credits: object[], shotFiles: Map<string,string>}} */
export async function resolveShots(shots, { cacheDir, mediaDir }) {
  await mkdir(mediaDir, { recursive: true });
  const credits = [], shotFiles = new Map(), usedTitles = new Set();
  for (const shot of shots) {
    const cands = (await searchCommons(shot.query, { cacheDir })).filter((c) => !usedTitles.has(c.title));
    const preferred = shot.pick ? cands.find((c) => new RegExp(shot.pick, "i").test(c.title)) : undefined;
    const cand = preferred ?? cands[0];
    const file = `${shot.id}.jpg`;
    const dest = path.join(mediaDir, file);
    let credit;
    if (cand) {
      usedTitles.add(cand.title);
      const cached = await fetchAndResize(cand, { cacheDir, name: shot.id, position: shot.position });
      await copyFile(cached, dest);
      credit = { file, shot: shot.id, title: cand.title, sourceUrl: cand.sourceUrl, author: cand.author, license: cand.license, licenseUrl: cand.licenseUrl, requiresAttribution: cand.requiresAttribution, kind: "commons" };
    } else {
      await makeGraphic(shot.fallbackLabel ?? shot.id, dest);
      credit = { file, shot: shot.id, title: "Đồ họa tự tạo", sourceUrl: "https://github.com/phunv244/OpenReup", author: "OpenReup", license: "Original work (self-made)", licenseUrl: "https://github.com/phunv244/OpenReup", requiresAttribution: false, kind: "generated" };
    }
    assertCredit(credit);
    credits.push(credit);
    shotFiles.set(shot.id, dest);
  }
  return { credits, shotFiles };
}
