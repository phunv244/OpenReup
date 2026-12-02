import path from 'node:path';
import type { VideoCompositionProps } from '../contracts/video-composition.js';
import { resolveThreadsAssetsDir } from '../paths.js';
import { createDefaultCompositionProps } from './default-props.js';

/** Node-side sample props with absolute asset paths. Never import from the Remotion bundle graph. */
export function createSampleCompositionProps(): VideoCompositionProps {
  const assetsDir = resolveThreadsAssetsDir();
  const base = createDefaultCompositionProps();
  return {
    ...base,
    background: { ...base.background, videoSrc: path.join(assetsDir, 'gameplay', 'default.mp4') },
    audio: { ...base.audio, masterAudioSrc: path.join(assetsDir, 'bgm', 'default.wav') },
  };
}
