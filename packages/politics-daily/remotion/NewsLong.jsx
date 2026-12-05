import React from "react";
import { AbsoluteFill, Img, Sequence, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";

const ease = (t) => 1 - (1 - t) * (1 - t);

/** Ken Burns nhẹ theo `motion` + `focus`; 1,06 là mức zoom tối đa (ảnh gốc 1,3× khung nên không vỡ). */
function kenBurns(motion, focus, p) {
  const [fx, fy] = focus, Z = 0.06;
  const zoom = motion === "zoom_in" ? 1 + Z * p : motion === "zoom_out" ? 1 + Z * (1 - p) : motion === "still" ? 1 : 1 + Z;
  const pan = motion === "pan_l" ? (0.5 - p) * 3 : motion === "pan_r" ? (p - 0.5) * 3 : 0;
  return { transform: `scale(${zoom}) translateX(${pan}%)`, transformOrigin: `${fx * 100}% ${fy * 100}%` };
}

const CardBackground = () => (
  <AbsoluteFill style={{ background: "linear-gradient(135deg, #0F1B2D 0%, #1B3A5F 100%)" }} />
);

/** Một lớp SVG: hiện (mờ dần, trượt nhẹ) và ẩn (mờ dần) theo số khung ghi trong kế hoạch. */
const Layer = ({ layer }) => {
  const f = useCurrentFrame(), n = layer.to - layer.from;
  const fin = layer.fadeIn ?? 0, fout = layer.fadeOut ?? 0;
  const a = (fin ? Math.min(1, f / fin) : 1) * (fout ? Math.min(1, (n - f) / fout) : 1);
  const slide = layer.slide ? layer.slide * (1 - ease(Math.min(1, f / Math.max(fin, 1)))) : 0;
  return <AbsoluteFill style={{ opacity: Math.max(0, a), transform: `translateX(${-slide}px)` }}><Img src={staticFile(layer.svg)} style={{ width: "100%", height: "100%" }} /></AbsoluteFill>;
};

const Scene = ({ scene }) => {
  const f = useCurrentFrame(), p = scene.frames > 1 ? f / (scene.frames - 1) : 0;
  const bgStyle = { width: "100%", height: "100%", objectFit: "cover", ...kenBurns(scene.motion, scene.focus, p) };
  return (
    <AbsoluteFill style={{ background: "#000", overflow: "hidden" }}>
      {scene.frameDir ? <Img src={staticFile(`${scene.frameDir}/${String(Math.min(f, scene.frameCount - 1) + 1).padStart(5, "0")}.jpg`)} style={bgStyle} />
        : scene.file ? <Img src={staticFile(scene.file)} style={bgStyle} />
          : <CardBackground />}
      {scene.layers.map((l, i) => <Sequence key={i} from={l.from} durationInFrames={l.to - l.from} layout="none"><Layer layer={l} /></Sequence>)}
    </AbsoluteFill>
  );
};

/** Video 16:9 1920×1080: mỗi cảnh một Sequence; âm thanh ghép bằng FFmpeg từ master_audio (sample-exact). */
export const NewsLong = ({ plan }) => (
  <AbsoluteFill>
    {plan.scenes.map((s) => <Sequence key={s.id} from={s.from} durationInFrames={s.frames} name={s.id}><Scene scene={s} /></Sequence>)}
    {plan.fade ? <FadeToBlack fade={plan.fade} total={plan.totalFrames} /> : null}
  </AbsoluteFill>
);

/** Mờ từ đen ở đầu và về đen ở cuối video (plan.fade = số khung); chỉ có khi kế hoạch đặt fade. */
const FadeToBlack = ({ fade, total }) => {
  const f = useCurrentFrame();
  const a = Math.max(fade.in ? 1 - Math.min(1, f / fade.in) : 0, fade.out ? Math.min(1, Math.max(0, (f - (total - fade.out)) / fade.out)) : 0);
  return a > 0 ? <AbsoluteFill style={{ background: "#000", opacity: a }} /> : null;
};

export const newsLongMeta = ({ props }) => ({ durationInFrames: Math.max(1, props.plan.totalFrames), fps: props.plan.fps, width: 1920, height: 1080 });
