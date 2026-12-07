import { randomUUID } from 'node:crypto';
import {
  AIDirectorOutputSchema,
  paginatePostText,
  type AIDirectorOutput,
  type AudioCueDraft,
  type DirectorSegment,
  type HookLines,
  type NormalizedThreadsComment,
  type NormalizedThreadsPost,
  type SfxSlug,
  type StickerCode,
  type VisualCueDraft,
} from '../contracts/index.js';
import { assertContentPolicySafe } from './policy-guard.js';
import { normalizeVietnameseTtsText } from './tts-normalizer.js';
import { toSpokenPages } from './ui-metadata.js';

export const DEFAULT_DIRECTOR_MODEL = 'deterministic-rule-director-v1';
export const DEFAULT_MAX_SELECTED_COMMENTS = 10;
export const MAX_COMMENTS_CAP = 15;
export const MIN_IDEAL_COMMENTS = 3;

/**
 * Ước lượng tốc độ đọc tiếng Việt (ký tự/giây) để chọn bình luận trước khi có TTS thật.
 * Chưa hiệu chỉnh bằng nhiều mẫu: pipeline luôn chốt lại bằng thời lượng TTS thật.
 */
export const ESTIMATED_TTS_CHARS_PER_SEC = 14;
/** Khoảng đệm mỗi đoạn (gap giữa thẻ) khi ước lượng thời lượng. */
const ESTIMATED_GAP_PER_SEGMENT_MS = 260;
/** Đệm đầu + cuối video (INTRO_PAD_MS + OUTRO_PAD_MS của timeline-quantizer). */
const ESTIMATED_INTRO_OUTRO_MS = 650;

export interface DirectTargetDuration {
  minSec: number;
  maxSec: number;
}

export interface DirectPostOptions {
  maxComments?: number;
  /** Khi có: chọn bình luận theo thời lượng ước lượng thay vì top-N cố định. */
  targetDuration?: DirectTargetDuration;
  nowEpochSec?: number;
  scriptId?: string;
}

export interface LlmDirectorDraft {
  modelName: string;
  hookLines: HookLines;
  selectedCommentIds: string[];
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
}

export interface LlmDirectorAdapter {
  generateDraft(
    post: NormalizedThreadsPost,
    maxComments: number,
  ): Promise<LlmDirectorDraft>;
}

const CUE_KEYWORD_RULES: ReadonlyArray<{
  pattern: RegExp;
  sfx: SfxSlug;
  sticker: StickerCode;
  position: VisualCueDraft['position'];
  animation: VisualCueDraft['animation'];
}> = [
  {
    pattern:
      /(?<![\p{L}\p{N}_])(?:tăng ca|đam mê|bóc lột|lương|sếp|người yêu cũ|cắm sừng|lừa)(?![\p{L}\p{N}_])/iu,
    sfx: 'vine_boom',
    sticker: 'clown',
    position: 'TOP_RIGHT',
    animation: 'POP_BOUNCE',
  },
  {
    pattern:
      /(?<![\p{L}\p{N}_])(?:chạy ngay|nghỉ việc|toang|hết cứu|bó tay|xỉu|sốc|hoang mang)(?![\p{L}\p{N}_])/iu,
    sfx: 'vine_boom',
    sticker: 'skull',
    position: 'BOTTOM_RIGHT',
    animation: 'SHAKE',
  },
  {
    pattern:
      /(?<![\p{L}\p{N}_])(?:cười|hài|buồn cười|troll|cà khịa|mắc cười|đỉnh)(?![\p{L}\p{N}_])/iu,
    sfx: 'laughter',
    sticker: 'laugh_cry',
    position: 'TOP_RIGHT',
    animation: 'POP_BOUNCE',
  },
  {
    pattern:
      /(?<![\p{L}\p{N}_])(?:cháy|cực gắt|bão|drama|nóng|khét|gắt)(?![\p{L}\p{N}_])/iu,
    sfx: 'ding',
    sticker: 'fire',
    position: 'TOP_RIGHT',
    animation: 'PULSE',
  },
];

function extractFirstWord(text: string): string {
  const match = /[\p{L}\p{N}]+/u.exec(text);
  return match ? match[0] : 'này';
}

function buildCuesForSegment(
  segmentId: string,
  kind: DirectorSegment['kind'],
  ttsText: string,
  hasImages: boolean,
  isFirstSegment: boolean,
): { audioCues: AudioCueDraft[]; visualCues: VisualCueDraft[] } {
  const audioCues: AudioCueDraft[] = [];
  const visualCues: VisualCueDraft[] = [];

  // Automatic transition SFX for comments or image cards
  if (!isFirstSegment) {
    audioCues.push({
      cueId: `${segmentId}_ac_enter`,
      sfxSlug: kind === 'COMMENT' ? 'whoosh' : 'pop',
      triggerWord: extractFirstWord(ttsText),
      volumeDb: -6,
    });
  } else if (hasImages) {
    audioCues.push({
      cueId: `${segmentId}_ac_img`,
      sfxSlug: 'pop',
      triggerWord: extractFirstWord(ttsText),
      volumeDb: -6,
    });
  }

  // Contextual SFX & Sticker Meme matched on triggerWord inside ttsText
  for (const rule of CUE_KEYWORD_RULES) {
    const match = rule.pattern.exec(ttsText);
    if (match && match[0]) {
      const triggerWord = match[0];
      audioCues.push({
        cueId: `${segmentId}_ac_ctx`,
        sfxSlug: rule.sfx,
        triggerWord,
        volumeDb: -4,
      });
      visualCues.push({
        cueId: `${segmentId}_vc_ctx`,
        stickerCode: rule.sticker,
        triggerWord,
        position: rule.position,
        animation: rule.animation,
      });
      break;
    }
  }

  return { audioCues, visualCues };
}

function buildHookLines(post: NormalizedThreadsPost): HookLines {
  const cleanSnippet = post.rawText
    .replace(/\s+/g, ' ')
    .trim();

  const words = cleanSnippet.split(/\s+/).filter(Boolean);
  const firstLineCore =
    words.length <= 12 ? cleanSnippet : `${words.slice(0, 12).join(' ')}...`;

  const hasConflict =
    /(?<![\p{L}\p{N}_])(?:lương|sếp|ot|tăng ca|nyc|người yêu cũ|drama|cãi|tranh cãi)(?![\p{L}\p{N}_])/iu.test(
      cleanSnippet,
    );
  const emoji = hasConflict ? '🤡' : post.topReplies.length >= 3 ? '🔥' : '😳';
  const line1 = `${firstLineCore} ${emoji}`.trim();

  if (post.topReplies.length >= 3) {
    return [line1, 'Cư dân mạng phản ứng cực gắt bên dưới 💀'];
  }
  if (post.topReplies.length > 0) {
    return [line1, 'Đọc bình luận mới thấy đỉnh cao!'];
  }
  return [line1];
}

export function clampMaxComments(maxComments: number | undefined): number {
  const value = maxComments ?? DEFAULT_MAX_SELECTED_COMMENTS;
  return Math.max(0, Math.min(Math.trunc(value), MAX_COMMENTS_CAP));
}

/**
 * Xếp hạng toàn bộ bình luận theo thứ tự ưu tiên đưa vào video:
 * điểm cao (lượt thích + thưởng độ dài hợp lý) trước, mỗi tác giả một bình luận trước,
 * phần còn lại nối sau. Thứ tự này ổn định để có thể thêm bình luận dần (tiền tố nhất quán).
 */
export function rankComments(
  replies: readonly NormalizedThreadsComment[],
): NormalizedThreadsComment[] {
  const sorted = [...replies].sort((a, b) => {
    const textA = a.text ?? '';
    const textB = b.text ?? '';
    const likesA = typeof a.likes === 'number' ? a.likes : 0;
    const likesB = typeof b.likes === 'number' ? b.likes : 0;
    const scoreA = likesA + (textA.length >= 15 && textA.length <= 220 ? 25 : 0);
    const scoreB = likesB + (textB.length >= 15 && textB.length <= 220 ? 25 : 0);
    return scoreB - scoreA;
  });

  const ranked: NormalizedThreadsComment[] = [];
  const rankedIds = new Set<string>();
  const seenAuthors = new Set<string>();

  for (const comment of sorted) {
    const authorKey = comment.authorHandle.toLowerCase();
    if (!seenAuthors.has(authorKey)) {
      ranked.push(comment);
      rankedIds.add(comment.id);
      seenAuthors.add(authorKey);
    }
  }
  for (const comment of sorted) {
    if (!rankedIds.has(comment.id)) {
      ranked.push(comment);
      rankedIds.add(comment.id);
    }
  }
  return ranked;
}

/**
 * Selects up to `maxComments` (cap MAX_COMMENTS_CAP) engaging comments from topReplies.
 */
export function selectBestComments(
  replies: readonly NormalizedThreadsComment[],
  maxComments: number = DEFAULT_MAX_SELECTED_COMMENTS,
): NormalizedThreadsComment[] {
  const cap = clampMaxComments(maxComments);
  if (cap === 0 || replies.length === 0) {
    return [];
  }
  return rankComments(replies).slice(0, cap);
}

export function isCommentPolicySafe(comment: NormalizedThreadsComment): boolean {
  try {
    assertContentPolicySafe(comment.text);
    return true;
  } catch {
    return false;
  }
}

/** Ước lượng thời lượng đọc của một đoạn (ms), chưa gồm khoảng nghỉ. */
export function estimateSegmentDurationMs(ttsText: string): number {
  const chars = ttsText.trim().length;
  return Math.round((chars / ESTIMATED_TTS_CHARS_PER_SEC) * 1000);
}

function estimateSegmentsMs(segments: readonly DirectorSegment[]): number {
  return segments.reduce(
    (sum, seg) => sum + estimateSegmentDurationMs(seg.ttsText) + ESTIMATED_GAP_PER_SEGMENT_MS,
    0,
  );
}

/** Dựng các đoạn COMMENT (1 bình luận có thể tách tối đa 2 trang). `ordinal` bắt đầu từ 1. */
export function buildCommentSegments(
  post: NormalizedThreadsPost,
  comment: NormalizedThreadsComment,
  ordinal: number,
): DirectorSegment[] {
  const commentPages = paginatePostText(comment.text, {
    hasImages: Boolean(comment.image),
    maxPages: 2,
  });
  const effectiveCommentPages = commentPages.length > 0 ? commentPages : [comment.text];
  const spokenPages = toSpokenPages(comment.text, effectiveCommentPages, comment.likes);
  const segments: DirectorSegment[] = [];

  for (let pIdx = 0; pIdx < effectiveCommentPages.length; pIdx += 1) {
    const pageText = effectiveCommentPages[pIdx]!;
    const normalized = normalizeVietnameseTtsText(spokenPages[pIdx]!);
    const safeTtsText =
      normalized.ttsText.length > 0 ? normalized.ttsText : 'Bình luận biểu cảm';
    const segmentId = `cmt_${ordinal}_p${pIdx + 1}`;
    const { audioCues, visualCues } = buildCuesForSegment(
      segmentId,
      'COMMENT',
      safeTtsText,
      Boolean(comment.image) && pIdx === 0,
      false,
    );

    segments.push({
      segmentId,
      kind: 'COMMENT',
      sourceCommentId: comment.id,
      authorHandle: comment.authorHandle,
      replyingToHandle: post.authorHandle,
      pageIndicator:
        effectiveCommentPages.length > 1
          ? { current: pIdx + 1, total: effectiveCommentPages.length }
          : undefined,
      displayText: pageText,
      ttsText: safeTtsText,
      imageIndexes: [],
      audioCues,
      visualCues,
    });
  }
  return segments;
}

/** Đoạn CTA kết video (dùng khi có ít hơn MIN_IDEAL_COMMENTS bình luận). */
export function buildCtaSegment(post: NormalizedThreadsPost): DirectorSegment {
  const ctaDisplay =
    'Còn bạn, bạn nghĩ sao về tình huống này? Hãy để lại bình luận phía dưới! 👇';
  const ctaNorm = normalizeVietnameseTtsText(ctaDisplay);
  return {
    segmentId: 'cta_outro',
    kind: 'CTA_OUTRO',
    authorHandle: post.authorHandle,
    displayText: ctaNorm.displayText,
    ttsText: ctaNorm.ttsText,
    imageIndexes: [],
    audioCues: [
      {
        cueId: 'cta_outro_ac_ding',
        sfxSlug: 'ding',
        triggerWord: extractFirstWord(ctaNorm.ttsText),
        volumeDb: -5,
      },
    ],
    visualCues: [
      {
        cueId: 'cta_outro_vc_q',
        stickerCode: 'question',
        triggerWord: extractFirstWord(ctaNorm.ttsText),
        position: 'TOP_RIGHT',
        animation: 'PULSE',
      },
    ],
  };
}

/**
 * Chọn bình luận theo thời lượng ước lượng: thêm theo thứ tự xếp hạng (lấp) cho tới khi đạt trần
 * `maxComments`; `minSec` chỉ là sàn, không phải điểm dừng. Bình luận nào làm vượt `maxSec` thì bỏ qua và thử bình luận kế tiếp.
 */
export function selectCommentsForDuration(
  post: NormalizedThreadsPost,
  baseSegments: readonly DirectorSegment[],
  candidates: readonly NormalizedThreadsComment[],
  maxComments: number,
  target: DirectTargetDuration,
): NormalizedThreadsComment[] {
  const maxMs = target.maxSec * 1000;
  const selected: NormalizedThreadsComment[] = [];
  let totalMs = ESTIMATED_INTRO_OUTRO_MS + estimateSegmentsMs(baseSegments);

  for (const comment of candidates) {
    if (selected.length >= maxComments) break;
    const addMs = estimateSegmentsMs(buildCommentSegments(post, comment, selected.length + 1));
    if (totalMs + addMs > maxMs) continue;
    selected.push(comment);
    totalMs += addMs;
  }
  return selected;
}

export class AIDirectorService {
  private readonly llmAdapter?: LlmDirectorAdapter;

  constructor(options?: { llmAdapter?: LlmDirectorAdapter }) {
    this.llmAdapter = options?.llmAdapter;
  }

  async direct(
    post: NormalizedThreadsPost,
    options?: DirectPostOptions,
  ): Promise<AIDirectorOutput> {
    const nowEpochSec = options?.nowEpochSec ?? Math.floor(Date.now() / 1000);
    const maxComments = clampMaxComments(options?.maxComments);

    // 1. Content Moderation Gate (ST-ERR-06) before script generation & TTS
    assertContentPolicySafe(post.rawText);

    // 2. MAIN_POST segments (paginated if long)
    const segments: DirectorSegment[] = [];
    const hasPostImages = post.images.length > 0;
    const postPages = paginatePostText(post.rawText, {
      hasImages: hasPostImages,
      maxPages: 3,
    });
    const effectivePostPages =
      postPages.length > 0 ? postPages : [post.rawText.trim() || 'Bài viết trên Threads'];

    const spokenPages = toSpokenPages(post.rawText, effectivePostPages, post.metrics.likes);
    for (let i = 0; i < effectivePostPages.length; i += 1) {
      const pageText = effectivePostPages[i]!;
      const normalized = normalizeVietnameseTtsText(spokenPages[i]!);
      const safeTtsText =
        normalized.ttsText.length > 0 ? normalized.ttsText : 'Xem ảnh bài viết trên Threads';
      const segmentId = `post_p${i + 1}`;
      const imageIndexes =
        i === 0 ? post.images.map((_, idx) => idx).slice(0, 3) : [];
      const { audioCues, visualCues } = buildCuesForSegment(
        segmentId,
        'MAIN_POST',
        safeTtsText,
        imageIndexes.length > 0,
        i === 0,
      );

      segments.push({
        segmentId,
        kind: 'MAIN_POST',
        authorHandle: post.authorHandle,
        pageIndicator:
          effectivePostPages.length > 1
            ? { current: i + 1, total: effectivePostPages.length }
            : undefined,
        displayText: pageText,
        ttsText: safeTtsText,
        imageIndexes,
        audioCues,
        visualCues,
      });
    }

    // 3. Hook lines & comment selection (LLM if configured, otherwise deterministic)
    let modelName = DEFAULT_DIRECTOR_MODEL;
    let hookLines: HookLines;
    let safeComments: NormalizedThreadsComment[];
    let promptTokens = 0;
    let completionTokens = 0;
    let estimatedCostUsd = 0;

    if (this.llmAdapter) {
      const draft = await this.llmAdapter.generateDraft(post, maxComments);
      modelName = draft.modelName;
      hookLines = draft.hookLines;
      promptTokens = draft.promptTokens;
      completionTokens = draft.completionTokens;
      estimatedCostUsd = draft.estimatedCostUsd;

      const byId = new Map(post.topReplies.map((c) => [c.id, c]));
      // Bình luận vi phạm chính sách bị loại, không làm sập bài
      safeComments = draft.selectedCommentIds
        .map((id) => byId.get(id))
        .filter((c): c is NormalizedThreadsComment => Boolean(c))
        .filter(isCommentPolicySafe)
        .slice(0, maxComments);
    } else {
      hookLines = buildHookLines(post);
      const candidates = rankComments(post.topReplies).filter(isCommentPolicySafe);
      safeComments = options?.targetDuration
        ? selectCommentsForDuration(
            post,
            segments,
            candidates,
            maxComments,
            options.targetDuration,
          )
        : candidates.slice(0, maxComments);
    }

    // 4. COMMENT segments (paginated if comment > 280 chars)
    safeComments.forEach((comment, cIdx) => {
      segments.push(...buildCommentSegments(post, comment, cIdx + 1));
    });

    // 5. Auto CTA_OUTRO when fewer than MIN_IDEAL_COMMENTS (ST-COM-01 / ST-COM-02)
    if (safeComments.length < MIN_IDEAL_COMMENTS) {
      segments.push(buildCtaSegment(post));
    }

    return AIDirectorOutputSchema.parse({
      id: options?.scriptId ?? randomUUID(),
      postId: post.id,
      modelName,
      hookLines,
      selectedCommentIds: safeComments.map((c) => c.id),
      segments,
      promptTokens,
      completionTokens,
      estimatedCostUsd,
      createdAt: nowEpochSec,
    });
  }
}

/** Ước lượng thời lượng thêm vào video khi đưa một bình luận (kể cả khoảng nghỉ giữa thẻ). */
export function estimateCommentDurationMs(
  post: NormalizedThreadsPost,
  comment: NormalizedThreadsComment,
  ordinal: number,
): number {
  return estimateSegmentsMs(buildCommentSegments(post, comment, ordinal));
}
