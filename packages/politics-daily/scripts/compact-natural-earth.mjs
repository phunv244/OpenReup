#!/usr/bin/env node
/**
 * Rút gọn ne_50m_admin_0_countries.geojson (Natural Earth 1:50m) thành config/geo/ne50m-countries.json:
 * chỉ giữ iso/name, bỏ Nam Cực, làm tròn tọa độ 2 chữ số thập phân.
 * Dùng: node scripts/compact-natural-earth.mjs <ne_50m_admin_0_countries.geojson> [out]
 * Nguồn: https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_50m_admin_0_countries.geojson
 * Giấy phép Natural Earth: ghi nhận là public domain nhưng team CHƯA kiểm → mọi bản đồ gắn nhãn MẪU.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [src, out = path.join(path.dirname(fileURLToPath(import.meta.url)), "../config/geo/ne50m-countries.json")] = process.argv.slice(2);
if (!src) { console.error("thiếu đường dẫn geojson"); process.exit(1); }
const r2 = (n) => Math.round(n * 100) / 100;
const round = (c) => (typeof c[0] === "number" ? [r2(c[0]), r2(c[1])] : c.map(round));
const gj = JSON.parse(await readFile(src, "utf8"));
const features = gj.features
  .filter((f) => f.properties.ISO_A3 !== "ATA")
  .map((f) => ({ iso: f.properties.ADM0_A3 ?? f.properties.ISO_A3, name: f.properties.NAME, polygons: f.geometry.type === "Polygon" ? [round(f.geometry.coordinates)] : round(f.geometry.coordinates) }));
await writeFile(out, JSON.stringify({ source: "Natural Earth 1:50m admin_0_countries", license_status: "chưa kiểm", features }));
console.log(`${features.length} nước → ${out}`);
