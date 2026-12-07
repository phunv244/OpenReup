import type { MediaShow } from '../contracts/ai-director.js';
import { MediaShowSchema } from '../contracts/ai-director.js';
import type { CompositionMediaShow } from '../contracts/video-composition.js';

export interface MediaShowPlan {
  mode: MediaShow['mode'];
  /** Ms after the segment start at which the image appears. */
  appearMs: number;
  holdMs: number;
  /** Silence added after the narration so the image can stay on screen for `holdMs`. */
  extraHoldMs: number;
}

/**
 * Timing of an image/clip attached to a card.
 * - `after_text`: appears once the narration of the segment has ended (+ delayMs); `with_text`: delayMs after start.
 * - The segment must last at least until `appear + hold`; whatever the narration does not cover becomes silence
 *   (extraHoldMs), so the voice never talks over an image shown large.
 */
export function planMediaShow(
  show: Partial<MediaShow> | undefined,
  narrationMs: number,
): MediaShowPlan {
  const cfg = MediaShowSchema.parse(show ?? {});
  // A full-screen image never appears over the voice: the narration pauses while it is shown.
  const reveal = cfg.mode === 'fullscreen' ? 'after_text' : cfg.reveal;
  const appearMs = reveal === 'after_text' ? narrationMs + cfg.delayMs : cfg.delayMs;
  const extraHoldMs = Math.max(0, Math.round(appearMs + cfg.holdMs - narrationMs));
  return { mode: cfg.mode, appearMs: Math.round(appearMs), holdMs: cfg.holdMs, extraHoldMs };
}

/** Frame based plan for the composition (see `CompositionMediaShowSchema`). */
export function toCompositionMediaShow(plan: MediaShowPlan, fps: number): CompositionMediaShow {
  return {
    mode: plan.mode,
    appearLocalFrame: Math.round((plan.appearMs / 1000) * fps),
    holdFrames: Math.max(1, Math.round((plan.holdMs / 1000) * fps)),
  };
}

/**
 * Adds the silent hold to every audio segment whose director segment shows media and actually has an image.
 * `hasImage(segmentId)` tells whether the card will carry an image.
 */
export function applyMediaHold<A extends { segmentId: string; durationMs: number; holdAfterMs?: number }>(
  audio: readonly A[],
  shows: ReadonlyMap<string, Partial<MediaShow>>,
  hasImage: (segmentId: string) => boolean,
): A[] {
  return audio.map((seg) => {
    const show = shows.get(seg.segmentId);
    if (!show || !hasImage(seg.segmentId)) return { ...seg };
    return { ...seg, holdAfterMs: planMediaShow(show, seg.durationMs).extraHoldMs };
  });
}
