/** Tìm hình Wikimedia Commons (kèm kiểm giấy phép), tải về cache, resize. Dùng lại được cho mọi bản tin. */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import path from "node:path";
import { checkLicense, stripHtml } from "./license.mjs";

const API = "https://commons.wikimedia.org/w/api.php";
const UA = "OpenReupPoliticsSample/0.1 (internal news-video sampler)";
const BANNED_SOURCE = /reuters|associated press|\bAP\b|\bAFP\b|getty/i; // nguồn bị cấm theo yêu cầu
const BANNED_TITLE = /logo|flag of|coat of arms|signature|stamp|svg$|\.pdf|\.ogg|\.webm|\.tif$|\.gif$/i;

const exists = (p) => access(p).then(() => true, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, cacheDir) {
  const key = createHash("sha1").update(url).digest("hex").slice(0, 16);
  const file = path.join(cacheDir, "api", `${key}.json`);
  if (await exists(file)) return JSON.parse(await readFile(file, "utf8"));
  await mkdir(path.dirname(file), { recursive: true });
  for (let i = 0; i < 7; i++) {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.status === 429 || res.status >= 500) { await sleep(3000 * (i + 1)); continue; }
    if (!res.ok) throw new Error(`Commons ${res.status} ${url}`);
    const json = await res.json();
    await writeFile(file, JSON.stringify(json));
    await sleep(1000);
    return json;
  }
  throw new Error(`Commons rate-limited: ${url}`);
}

/** Tìm tệp ảnh khớp truy vấn. Trả về ứng viên đã qua kiểm giấy phép, ảnh ngang/dọc đủ lớn. */
export async function searchCommons(query, { cacheDir, limit = 12, minWidth = 1000 } = {}) {
  const params = new URLSearchParams({
    action: "query", format: "json", generator: "search", gsrsearch: `${query} filetype:bitmap`, gsrnamespace: "6", gsrlimit: String(limit),
    prop: "imageinfo", iiprop: "url|size|mime|extmetadata", iiurlwidth: "1600", iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|UsageTerms|ImageDescription|Credit",
  });
  const json = await getJson(`${API}?${params}`, cacheDir);
  const pages = Object.values(json.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const out = [];
  for (const p of pages) {
    const info = p.imageinfo?.[0];
    if (!info || BANNED_TITLE.test(p.title) || !/^image\/(jpeg|png)$/.test(info.mime)) continue;
    if (info.width < minWidth) continue;
    const lic = checkLicense(info.extmetadata);
    if (!lic.ok || /^unknown/i.test(lic.author)) continue;
    const meta = `${lic.author} ${info.extmetadata?.Credit?.value ?? ""} ${info.extmetadata?.ImageDescription?.value ?? ""}`;
    if (BANNED_SOURCE.test(stripHtml(meta))) continue;
    if (!/(^|\.)wikimedia\.org$/.test(new URL(info.thumburl || info.url).hostname)) continue;
    out.push({
      title: p.title, sourceUrl: info.descriptionurl, downloadUrl: info.thumburl || info.url, width: info.width, height: info.height,
      description: stripHtml(info.extmetadata?.ImageDescription?.value).slice(0, 200), ...lic,
    });
  }
  return out;
}

/** Tải ảnh (cache), cắt cover về `width`x`height` (mặc định 1,3x khung 1080x1920 để zoom Ken Burns không vỡ), lưu JPEG. */
export async function fetchAndResize(candidate, { cacheDir, width = 1404, height = 2496, name, position = "attention" }) {
  const slug = name ? `${name}-${width}-${position}` : createHash("sha1").update(candidate.sourceUrl).digest("hex").slice(0, 12);
  const out = path.join(cacheDir, "img", `${slug}.jpg`);
  if (await exists(out)) return out;
  await mkdir(path.dirname(out), { recursive: true });
  let buf;
  for (let i = 0; i < 7; i++) {
    const res = await fetch(candidate.downloadUrl, { headers: { "User-Agent": UA } });
    if (res.status === 429 || res.status >= 500) { await sleep(3000 * (i + 1)); continue; }
    if (!res.ok) throw new Error(`download ${res.status} ${candidate.downloadUrl}`);
    buf = Buffer.from(await res.arrayBuffer());
    break;
  }
  if (!buf) throw new Error(`download failed ${candidate.downloadUrl}`);
  const { default: sharp } = await import("sharp"); // nạp muộn: unit test/CI không cần node_modules
  await sharp(buf).rotate().resize({ width, height, fit: "cover", position: position === "attention" ? sharp.strategy.attention : position }).jpeg({ quality: 86 }).toFile(out);
  await sleep(800);
  return out;
}
