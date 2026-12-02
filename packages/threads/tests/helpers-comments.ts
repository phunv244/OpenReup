import type { NormalizedThreadsPost } from '../src/contracts/index.js';
import type { DirectorSegment } from '../src/contracts/ai-director.js';
import type { SynthesizedSegmentAudio } from '../src/audio/types.js';

export function makePostWithComments(count: number): NormalizedThreadsPost {
  return {
    id: 'post_many',
    shortcode: 'MANY_TEST',
    sourceUrl: 'https://www.threads.net/@author/post/MANY_TEST',
    authorHandle: 'author',
    isVerified: false,
    authorAvatarPath: '.cache/images/shared/avatar.webp',
    postedDisplayDate: '11/02',
    rawText: 'Bài viết thử nghiệm về chuyện đi làm và cuộc sống hằng ngày của mọi người',
    images: [],
    strippedVideoCount: 0,
    metrics: { likes: 10, replies: count, reposts: 0, shares: 0 },
    textLengthState: 'ST-LEN-01',
    mediaState: 'ST-MED-01',
    commentState: count === 0 ? 'ST-COM-01' : 'ST-COM-03',
    expiresAt: 1764176400 + 86400,
    createdAt: 1764176400,
    topReplies: Array.from({ length: count }, (_, i) => ({
      id: `c${i + 1}`,
      authorHandle: `user_${i + 1}`,
      isVerified: false,
      authorAvatarSrc: '.cache/images/shared/a.webp',
      postedDateLabel: '1h',
      text: `Bình luận số ${i + 1}: mình thấy chuyện này khá là bình thường thôi mà`,
      likes: 1000 - i,
      strippedVideoCount: 0,
    })),
  };
}

/** TTS giả: thời lượng cố định theo loại đoạn, không chạm ổ đĩa. */
export const FAKE_DURATION_MS = { MAIN_POST: 3000, COMMENT: 4000, CTA_OUTRO: 2000 } as const;

export function fakeSynthesize(segments: readonly DirectorSegment[]): SynthesizedSegmentAudio[] {
  return segments.map((segment) => ({
    segmentId: segment.segmentId,
    kind: segment.kind,
    sourceCommentId: segment.sourceCommentId,
    wavPath: `/fake/${segment.segmentId}.wav`,
    sampleRate: 48000 as const,
    channels: 1,
    numSamples: Math.round((FAKE_DURATION_MS[segment.kind] / 1000) * 48000),
    durationMs: FAKE_DURATION_MS[segment.kind],
    trimmedLeadingMs: 0,
    wordTimings: [],
    backendUsed: 'vieneu_gpu' as const,
  }));
}
