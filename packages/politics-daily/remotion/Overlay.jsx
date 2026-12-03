import React from "react";
import { AbsoluteFill } from "remotion";

const FONT = "'Noto Sans','Liberation Sans','DejaVu Sans',sans-serif";
const panel = { background: "linear-gradient(90deg, rgba(8,12,24,0.88), rgba(8,12,24,0.62))", borderRadius: 28, padding: "28px 34px", color: "#fff", fontFamily: FONT };

/** Lớp phủ trong suốt 1080x1920: huy hiệu "mẫu", tiêu đề chủ đề, gạch đầu dòng, nguồn tin, ghi công ảnh. */
export const Overlay = ({ kind, date, disclaimer, topicNo, topicCount, topicTitle, bullets, sources, credit }) => (
  <AbsoluteFill style={{ fontFamily: FONT }}>
    <div style={{ position: "absolute", top: 70, left: 40, right: 40, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <div style={{ background: "#d92d20", color: "#fff", fontWeight: 700, fontSize: 28, padding: "10px 22px", borderRadius: 999 }}>{disclaimer}</div>
      <div style={{ background: "rgba(8,12,24,0.8)", color: "#fff", fontWeight: 700, fontSize: 30, padding: "10px 22px", borderRadius: 999 }}>{date}</div>
    </div>

    {kind === "topic" && (
      <div style={{ position: "absolute", top: 190, left: 40, right: 40 }}>
        <div style={{ ...panel }}>
          <div style={{ fontSize: 28, fontWeight: 700, color: "#ffd24a", letterSpacing: 2 }}>TIN {topicNo}/{topicCount}</div>
          <div style={{ fontSize: 54, fontWeight: 800, lineHeight: 1.18, marginTop: 8 }}>{topicTitle}</div>
          <ul style={{ margin: "18px 0 0", paddingLeft: 36, fontSize: 36, lineHeight: 1.35, fontWeight: 500 }}>
            {bullets.map((b, i) => <li key={i} style={{ marginBottom: 6 }}>{b}</li>)}
          </ul>
        </div>
      </div>
    )}

    {kind !== "topic" && (
      <div style={{ position: "absolute", top: 260, left: 40, right: 40 }}>
        <div style={{ ...panel, textAlign: "center" }}>
          <div style={{ fontSize: 34, fontWeight: 700, color: "#ffd24a", letterSpacing: 3 }}>BẢN TIN CHÍNH TRỊ THẾ GIỚI</div>
          <div style={{ fontSize: 72, fontWeight: 800, marginTop: 6 }}>{kind === "intro" ? date : "Hẹn gặp lại"}</div>
        </div>
      </div>
    )}

    <div style={{ position: "absolute", left: 40, right: 40, bottom: 150 }}>
      {sources.length > 0 && (
        <div style={{ ...panel, padding: "14px 24px", fontSize: 30, fontWeight: 600, display: "inline-block" }}>Nguồn tin: {sources.join(" · ")}</div>
      )}
      <div style={{ marginTop: 12, color: "#fff", fontSize: 25, textShadow: "0 0 6px #000, 0 0 3px #000", fontWeight: 500 }}>{credit}</div>
    </div>
  </AbsoluteFill>
);
