import type { AIDirectorOutput, DirectorSegment } from '../contracts/ai-director.js';
import type { Fps } from '../contracts/common.js';
import type { NormalizedThreadsPost } from '../contracts/threads-post.js';
import type { SynthesizedSegmentAudio } from '../audio/types.js';
import { quantizeAudioTimeline } from '../audio/timeline-quantizer.js';
import {
  MIN_IDEAL_COMMENTS,
  buildCommentSegments,
  buildCtaSegment,
  estimateCommentDurationMs,
  isCommentPolicySafe,
  rankComments,
} from '../director/ai-director.js';

export const DEFAULT_MIN_DURATION_SEC = 30;
export const DEFAULT_MAX_DURATION_SEC = 45;
/** Số vòng tối đa thêm bình luận (mỗi vòng chỉ TTS phần thêm). */
export const MAX_FIT_ROUNDS = 3;

export type CommentShortfallReason =
  | 'NOT_ENOUGH_COMMENTS'
  | 'POLICY_FILTERED'
  | 'MAX_COMMENTS_REACHED'
  | 'MAX_DURATION_REACHED';

export interface FitCommentsToDurationInput {
  post: NormalizedThreadsPost;
  script: AIDirectorOutput;
  /** Âm thanh đã synth, cùng thứ tự với script.segments. */
  audio: readonly SynthesizedSegmentAudio[];
  fps: Fps;
  minDurationSec: number;
  maxDurationSec: number;
  maxComments: number;
  /** Chỉ được gọi cho các đoạn mới (không synth lại đoạn cũ). `round` bắt đầu từ 1. */
  synthesize: (
    segments: DirectorSegment[],
    round: number,
  ) => Promise<SynthesizedSegmentAudio[]>;
}

export interface FitCommentsToDurationResult {
  script: AIDirectorOutput;
  audio: SynthesizedSegmentAudio[];
  usedCommentIds: string[];
  durationSec: number;
  rounds: number;
  shortfallReason?: CommentShortfallReason;
}

interface CommentGroup {
  commentId: string;
  segments: DirectorSegment[];
  audio: SynthesizedSegmentAudio[];
}

/**
 * Chốt số bình luận theo thời lượng TTS thật: thêm bình luận (xếp hạng kế tiếp) khi thiếu `min`,
 * bỏ bình luận cuối khi vượt `max`. Không kéo dài bằng khoảng lặng, đọc lặp hay làm chậm giọng:
 * nếu hết bình luận phù hợp thì video ngắn hơn `min` và `shortfallReason` giải thích lý do.
 */
export async function fitCommentsToDuration(
  input: FitCommentsToDurationInput,
): Promise<FitCommentsToDurationResult> {
  const { post, script, fps, minDurationSec, maxDurationSec, maxComments } = input;
  const minMs = minDurationSec * 1000;
  const maxMs = maxDurationSec * 1000;

  const mainSegments: DirectorSegment[] = [];
  const mainAudio: SynthesizedSegmentAudio[] = [];
  const groups: CommentGroup[] = [];
  let ctaSegment: DirectorSegment | undefined;
  let ctaAudio: SynthesizedSegmentAudio | undefined;

  script.segments.forEach((segment, idx) => {
    const audio = input.audio[idx]!;
    if (segment.kind === 'COMMENT') {
      const last = groups[groups.length - 1];
      if (last && last.commentId === segment.sourceCommentId) {
        last.segments.push(segment);
        last.audio.push(audio);
      } else {
        groups.push({
          commentId: segment.sourceCommentId ?? segment.segmentId,
          segments: [segment],
          audio: [audio],
        });
      }
    } else if (segment.kind === 'CTA_OUTRO') {
      ctaSegment = segment;
      ctaAudio = audio;
    } else {
      mainSegments.push(segment);
      mainAudio.push(audio);
    }
  });

  const safeRanked = rankComments(post.topReplies).filter(isCommentPolicySafe);
  const policyDropped = post.topReplies.length - safeRanked.length;
  const usedIds = (): Set<string> => new Set(groups.map((g) => g.commentId));

  let synthRound = 0;
  const synth = async (segments: DirectorSegment[]) => {
    synthRound += 1;
    return input.synthesize(segments, synthRound);
  };

  const assemble = async (): Promise<{
    segments: DirectorSegment[];
    audio: SynthesizedSegmentAudio[];
  }> => {
    const segments = [...mainSegments, ...groups.flatMap((g) => g.segments)];
    const audio = [...mainAudio, ...groups.flatMap((g) => g.audio)];
    if (groups.length < MIN_IDEAL_COMMENTS) {
      if (!ctaSegment || !ctaAudio) {
        ctaSegment = buildCtaSegment(post);
        [ctaAudio] = await synth([ctaSegment]);
      }
      segments.push(ctaSegment);
      audio.push(ctaAudio!);
    }
    return { segments, audio };
  };

  const measureMs = async (): Promise<number> => {
    const { audio } = await assemble();
    return (quantizeAudioTimeline(audio, fps).totalFrames / fps) * 1000;
  };

  let totalMs = await measureMs();
  let rounds = 0;
  let shrunk = false;

  // Thêm bình luận khi thiếu min (tối đa MAX_FIT_ROUNDS lần synth phần thêm)
  while (rounds < MAX_FIT_ROUNDS && !shrunk && totalMs < minMs && groups.length < maxComments) {
    const taken = usedIds();
    const additions: { comment: (typeof safeRanked)[number]; segments: DirectorSegment[] }[] = [];
    let estimatedMs = totalMs;
    for (const comment of safeRanked) {
      if (groups.length + additions.length >= maxComments || estimatedMs >= minMs) break;
      if (taken.has(comment.id)) continue;
      const ordinal = groups.length + additions.length + 1;
      const addMs = estimateCommentDurationMs(post, comment, ordinal);
      if (estimatedMs + addMs > maxMs) continue;
      additions.push({ comment, segments: buildCommentSegments(post, comment, ordinal) });
      estimatedMs += addMs;
    }
    if (additions.length === 0) break;

    rounds += 1;
    const newSegments = additions.flatMap((a) => a.segments);
    const newAudio = await synth(newSegments);
    let cursor = 0;
    for (const addition of additions) {
      const count = addition.segments.length;
      groups.push({
        commentId: addition.comment.id,
        segments: addition.segments,
        audio: newAudio.slice(cursor, cursor + count),
      });
      cursor += count;
    }
    totalMs = await measureMs();

    // TTS thật dài hơn ước lượng: bỏ bình luận cuối cho tới khi ≤ max
    while (totalMs > maxMs && groups.length > 0) {
      groups.pop();
      shrunk = true;
      totalMs = await measureMs();
    }
  }

  // Vượt max từ đầu (không qua vòng thêm): bỏ bình luận cuối
  while (totalMs > maxMs && groups.length > 0) {
    groups.pop();
    totalMs = await measureMs();
  }

  const final = await assemble();
  const durationSec = (quantizeAudioTimeline(final.audio, fps).totalFrames / fps);

  let shortfallReason: CommentShortfallReason | undefined;
  if (totalMs > maxMs) {
    shortfallReason = 'MAX_DURATION_REACHED';
  } else if (totalMs < minMs) {
    const taken = usedIds();
    const remaining = safeRanked.filter((c) => !taken.has(c.id));
    if (groups.length >= maxComments) {
      shortfallReason = 'MAX_COMMENTS_REACHED';
    } else if (remaining.length === 0) {
      shortfallReason = policyDropped > 0 ? 'POLICY_FILTERED' : 'NOT_ENOUGH_COMMENTS';
    } else {
      shortfallReason = 'MAX_DURATION_REACHED';
    }
  }

  return {
    script: {
      ...script,
      segments: final.segments,
      selectedCommentIds: groups.map((g) => g.commentId),
    },
    audio: final.audio,
    usedCommentIds: groups.map((g) => g.commentId),
    durationSec,
    rounds,
    shortfallReason,
  };
}
