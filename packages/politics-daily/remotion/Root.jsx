import React from "react";
import { Composition } from "remotion";
import { Overlay } from "./Overlay.jsx";
import { NewsLong, newsLongMeta } from "./NewsLong.jsx";

export const Root = () => (
  <>
    <Composition id="NewsOverlay" component={Overlay} durationInFrames={1} fps={30} width={1080} height={1920}
      defaultProps={{ kind: "topic", date: "03/12/2026", disclaimer: "MẪU", topicNo: 1, topicCount: 4, topicTitle: "", bullets: [], sources: [], credit: "" }} />
    <Composition id="NewsLong" component={NewsLong} durationInFrames={1} fps={30} width={1920} height={1080}
      defaultProps={{ plan: { fps: 30, totalFrames: 1, scenes: [] } }} calculateMetadata={newsLongMeta} />
  </>
);
