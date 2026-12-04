/** Remotion chỉ xuất PNG trong suốt (renderStill); nền và ghép do FFmpeg. */
import path from "node:path";
import { fileURLToPath } from "node:url";

const ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "remotion", "index.jsx");

export async function renderOverlays(overlays, outDir) {
  // Nạp muộn: unit test/CI không cần node_modules của Remotion.
  const { bundle } = await import("@remotion/bundler");
  const { openBrowser, renderStill, selectComposition } = await import("@remotion/renderer");
  const serveUrl = await bundle({ entryPoint: ENTRY, onProgress: () => {} });
  const browser = await openBrowser("chrome", { chromeMode: "headless-shell" });
  try {
    const files = [];
    for (let i = 0; i < overlays.length; i++) {
      const inputProps = overlays[i];
      const composition = await selectComposition({ serveUrl, id: "NewsOverlay", inputProps, puppeteerInstance: browser });
      const output = path.join(outDir, `overlay-${String(i).padStart(2, "0")}.png`);
      await renderStill({ composition, serveUrl, output, inputProps, imageFormat: "png", puppeteerInstance: browser, overwrite: true });
      files.push(output);
    }
    return files;
  } finally {
    await browser.close({ silent: true });
  }
}
