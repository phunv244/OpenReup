import React from "react";
import { Composition } from "remotion";
import { Overlay } from "./Overlay.jsx";

export const Root = () => (
  <Composition id="NewsOverlay" component={Overlay} durationInFrames={1} fps={30} width={1080} height={1920}
    defaultProps={{ kind: "topic", date: "03/12/2026", disclaimer: "MẪU", topicNo: 1, topicCount: 4, topicTitle: "", bullets: [], sources: [], credit: "" }} />
);
