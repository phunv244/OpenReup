import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import {
  DEFAULT_VOICE_ID,
  type Fps,
  type Theme,
  type VoiceId,
} from '../contracts/common.js';
import type { NormalizedThreadsPost } from '../contracts/threads-post.js';
import { MediaShowSchema, type AIDirectorOutput, type MediaShow } from '../contracts/ai-director.js';
import { applyAutoVoices } from '../director/voice-assignment.js';
import { applyMediaHold } from './media-show.js';
import { AIDirectorService } from '../director/index.js';
import { TtsEngineService, type TtsBackendAdapter } from '../audio/tts-engine.js';
import { mixMasterAudio } from '../audio/ffmpeg-mastering.js';
import {
  quantizeAudioTimeline,
  resolveTriggerTimeMs,
} from '../audio/timeline-quantizer.js';
import type { AudioMixCue } from '../audio/types.js';
import { buildVideoCompositionProps, findSegmentImages } from '../remotion/builder.js';
import {
  renderPreviewStill,
  renderThreadsVideo,
  type RenderVideoResult,
} from '../remotion/renderer.js';
import {
  resolveThreadsAssetsDir,
  resolveThreadsDownloadsDir,
  resolveThreadsWorkDir,
} from '../paths.js';
import { ThreadsScraperService } from '../scraper/threads-scraper.js';
import { DEFAULT_MAX_SELECTED_COMMENTS } from '../director/ai-director.js';
import {
  DEFAULT_MAX_DURATION_SEC,
  DEFAULT_MIN_DURATION_SEC,
  fitCommentsToDuration,
  type CommentShortfallReason,
} from './duration-fit.js';

export interface RunThreadsVideoPipelineOptions {
  url?: string;
  scrapedPost?: NormalizedThreadsPost;
  jobId?: string;
  voiceId?: VoiceId;
  /** Giọng theo tác giả: `{ handle: voiceId }` (handle không phân biệt hoa thường, bỏ `@`). Tác giả không có trong map dùng `voiceId`. */
  voiceMap?: Readonly<Record<string, VoiceId>>;
  /** Tự gán giọng theo analysis-voice.md §7c (giới tính, nam luân phiên, trích lời nhân vật). Mặc định bật khi không có `voiceId`; `false` = chỉ dùng giọng mặc định/`voiceMap`. */
  autoVoices?: boolean;
  /** Cách hiện ảnh theo tác giả: `{ handle: { mode: 'fullscreen' | 'in_card', delayMs, holdMs } }`. Đoạn có ảnh mà không có mục này giữ ảnh trong card như cũ. */
  mediaShows?: Readonly<Record<string, Partial<MediaShow>>>;
  refAudioPath?: string;
  theme?: Theme;
  fps?: Fps;
  dimOpacity?: number;
  backgroundVideoPath?: string;
  outputPath?: string;
  previewStillPath?: string;
  maxComments?: number;
  /** Thời lượng video mục tiêu (giây). Mặc định 30–45. */
  minDurationSec?: number;
  maxDurationSec?: number;
  onProgress?: (stage: string, percent: number) => void;
  ttsAdapters?: readonly TtsBackendAdapter[];
}

export interface RunThreadsVideoCommentsReport {
  /** Số bình luận người dùng yêu cầu tối đa (max_comments). */
  requested: number;
  /** Số bình luận thật cào được (sau lọc bài liên quan). */
  scraped: number;
  /** Số bình luận thực sự có trong video. */
  used: number;
  usedIds: string[];
  targetMinSec: number;
  targetMaxSec: number;
  shortfallReason?: CommentShortfallReason;
  /** Có khi video ngắn hơn targetMinSec. */
  warning?: string;
}

export interface RunThreadsVideoPipelineResult {
  jobId: string;
  videoPath: string;
  previewStillPath: string;
  masterAudioPath: string;
  totalFrames: number;
  durationSec: number;
  fps: number;
  fileSizeBytes: number;
  renderElapsedMs: number;
  totalElapsedMs: number;
  director: {
    hookLines: [string] | [string, string];
    segmentCount: number;
    estimatedCostUsd: number;
  };
  comments: RunThreadsVideoCommentsReport;
  /** Giọng đã dùng cho từng đoạn (kể cả các phần lời trích đọc bằng giọng khác). */
  voices: Array<{ segmentId: string; authorHandle: string; voiceId: VoiceId; parts?: Array<{ text: string; voiceId: VoiceId }> }>;
}

/** Gán `voiceId` theo tác giả cho từng đoạn; đoạn không có trong map giữ nguyên (dùng giọng mặc định). */
export function applyVoiceMap<T extends { authorHandle: string }>(
  segments: readonly T[],
  voiceMap: Readonly<Record<string, VoiceId>> | undefined,
): Array<T & { voiceId?: VoiceId }> {
  const byHandle = new Map(
    Object.entries(voiceMap ?? {}).map(([handle, voice]) => [
      handle.replace(/^@/, '').toLowerCase(),
      voice,
    ]),
  );
  return segments.map((seg) => {
    const voiceId = byHandle.get(seg.authorHandle.replace(/^@/, '').toLowerCase());
    return voiceId ? { ...seg, voiceId } : { ...seg };
  });
}

/**
 * Giọng cho từng đoạn. Giọng chọn tay luôn thắng: `voiceMap` theo tác giả, rồi giọng ghi trong kịch bản,
 * rồi `voiceId` (`--voice`). Chỉ tự gán khi người dùng không chọn `voiceId`.
 */
export function prepareSegmentVoices<
  T extends { segmentId: string; kind: 'MAIN_POST' | 'COMMENT' | 'CTA_OUTRO'; authorHandle: string; ttsText: string; voiceId?: VoiceId },
>(
  segments: readonly T[],
  options: Pick<RunThreadsVideoPipelineOptions, 'voiceId' | 'voiceMap' | 'autoVoices' | 'refAudioPath'>,
): Array<T & { voiceId?: VoiceId; voiceParts?: Array<{ text: string; voiceId: VoiceId }> }> {
  const locked = new Set(Object.keys(options.voiceMap ?? {}).map((h) => h.replace(/^@/, '').toLowerCase()));
  // Một mẫu giọng đưa vào tay cũng là chọn giọng: tự gán sẽ bỏ qua mẫu đó.
  const useAuto = options.autoVoices !== false && !options.voiceId && !options.refAudioPath;
  const auto = useAuto ? applyAutoVoices(segments, { lockedHandles: locked }) : segments.map((s) => ({ ...s }));
  return applyVoiceMap(auto, options.voiceMap);
}

export async function runThreadsVideoPipeline(
  options: RunThreadsVideoPipelineOptions,
): Promise<RunThreadsVideoPipelineResult> {
  const started = Date.now();
  const jobId = options.jobId ?? `job_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const voiceId = options.voiceId ?? DEFAULT_VOICE_ID;
  const assetsDir = resolveThreadsAssetsDir();
  const defaultRefAudioPath = path.join(assetsDir, 'voices', 'co-gai-cute.wav');
  // Mẫu clone mặc định chỉ dùng khi không chọn giọng: ref_audio sẽ đè lên preset đã chọn
  const refAudioPath =
    options.refAudioPath ??
    (!options.voiceId && existsSync(defaultRefAudioPath) ? defaultRefAudioPath : undefined);
  const theme = options.theme ?? 'dark';
  const fps = options.fps ?? 60;
  const dimOpacity = options.dimOpacity ?? 0.45;
  const requestedComments = options.maxComments ?? DEFAULT_MAX_SELECTED_COMMENTS;
  if ((options.minDurationSec === undefined) !== (options.maxDurationSec === undefined)) {
    throw new Error(
      'ERR_VALIDATION_FAILED: phải truyền cả minDurationSec và maxDurationSec, hoặc bỏ trống cả hai',
    );
  }
  const minDurationSec = options.minDurationSec ?? DEFAULT_MIN_DURATION_SEC;
  const maxDurationSec = options.maxDurationSec ?? DEFAULT_MAX_DURATION_SEC;
  if (minDurationSec > maxDurationSec) {
    throw new Error('minDurationSec phải nhỏ hơn hoặc bằng maxDurationSec');
  }

  const workDir = resolveThreadsWorkDir(jobId);
  const outputDir = options.outputPath
    ? path.dirname(path.resolve(options.outputPath))
    : resolveThreadsDownloadsDir();
  await mkdir(workDir, { recursive: true });
  await mkdir(outputDir, { recursive: true });

  const notify = (stage: string, percent: number) => {
    if (options.onProgress) {
      options.onProgress(stage, Math.min(100, Math.max(0, percent)));
    }
  };

  // Stage 1: Scrape Threads Post (0% - 20%)
  notify('SCRAPING', 5);
  let post: NormalizedThreadsPost;
  if (options.scrapedPost) {
    post = options.scrapedPost;
    notify('SCRAPING', 20);
  } else if (options.url) {
    // Tầng 1 thiếu bình luận so với số yêu cầu thì leo lên tầng 2
    const scraperService = new ThreadsScraperService({
      minRepliesForTier1: requestedComments,
    });
    try {
      const scrapeRes = await scraperService.scrapePost(options.url, { jobId });
      post = scrapeRes.post;
    } finally {
      await scraperService.close();
    }
    notify('SCRAPING', 20);
  } else {
    throw new Error('Either url or scrapedPost must be provided to runThreadsVideoPipeline');
  }

  // Stage 2: AI Director & Script Structuring (20% - 35%)
  notify('DIRECTING', 25);
  const directorService = new AIDirectorService();
  const initialScript: AIDirectorOutput = await directorService.direct(post, {
    maxComments: requestedComments,
    targetDuration: { minSec: minDurationSec, maxSec: maxDurationSec },
    scriptId: `dir_${jobId}`,
  });
  notify('DIRECTING', 35);

  // Stage 3: Voice Synthesis via VieNeu-TTS / Edge-TTS (35% - 65%)
  notify('TTS_SYNTHESIS', 40);
  const ttsEngine = new TtsEngineService({ adapters: options.ttsAdapters });
  const ttsOutputDir = path.join(workDir, 'tts');
  await mkdir(ttsOutputDir, { recursive: true });

  const ttsResult = await ttsEngine.synthesizeSegments(prepareSegmentVoices(initialScript.segments, options), {
    voiceId,
    refAudioPath,
    outputDir: ttsOutputDir,
  });
  notify('TTS_SYNTHESIS', 60);

  // Chốt số bình luận theo thời lượng TTS thật (thêm/bớt bình luận, không kéo dài giả)
  const fitted = await fitCommentsToDuration({
    post,
    script: initialScript,
    audio: ttsResult.audioSegments,
    fps,
    minDurationSec,
    maxDurationSec,
    maxComments: requestedComments,
    synthesize: (segments, round) =>
      ttsEngine
        .synthesizeSegments(prepareSegmentVoices(segments, options), {
          voiceId,
          refAudioPath,
          outputDir: path.join(ttsOutputDir, `fit_${round}`),
        })
        .then((res) => res.audioSegments),
  });
  // Ảnh/clip: gắn cách hiện (trong card / toàn màn hình) và thêm khoảng lặng để ảnh nằm đủ lâu, lời đọc không đè lên ảnh.
  const showByHandle = new Map(
    Object.entries(options.mediaShows ?? {}).map(([h, v]) => [h.replace(/^@/, '').toLowerCase(), v]),
  );
  const directorScript: AIDirectorOutput = {
    ...fitted.script,
    segments: fitted.script.segments.map((seg) => {
      const show = showByHandle.get(seg.authorHandle.replace(/^@/, '').toLowerCase());
      return show && !seg.mediaShow ? { ...seg, mediaShow: MediaShowSchema.parse(show) } : seg;
    }),
  };
  const mediaShowById = new Map(
    directorScript.segments.flatMap((seg) => (seg.mediaShow ? [[seg.segmentId, seg.mediaShow] as const] : [])),
  );
  const segById = new Map(directorScript.segments.map((seg) => [seg.segmentId, seg]));
  const audioSegments = applyMediaHold(fitted.audio, mediaShowById, (id) => {
    const seg = segById.get(id);
    return seg ? findSegmentImages(post, seg).length > 0 : false;
  });
  notify('TTS_SYNTHESIS', 65);

  // Stage 4: FFmpeg Audio & SFX Mastering (65% - 75%)
  notify('AUDIO_MASTERING', 70);
  const masterAudioPath = path.join(workDir, `master_${jobId}.wav`);
  const bgmPath = path.join(assetsDir, 'bgm', 'default.wav');

  // Map audio cues accurately using quantized timeline & triggerWord wordTimings
  const sfxDir = path.join(assetsDir, 'sfx');
  const audioCues: AudioMixCue[] = [];
  const timeline = quantizeAudioTimeline(audioSegments, fps);

  directorScript.segments.forEach((seg, sIdx) => {
    const synthSeg = audioSegments[sIdx];
    const qSeg = timeline.quantizedSegments[sIdx];
    const segStartMs = qSeg?.startMs ?? 200;
    const segDurMs = synthSeg?.durationMs ?? qSeg?.audioDurationMs ?? 3000;
    const wordTimings = synthSeg?.wordTimings ?? [];

    seg.audioCues.forEach((cue) => {
      const sfxFilePath = path.resolve(sfxDir, `${cue.sfxSlug}.wav`);
      if (existsSync(sfxFilePath)) {
        const localOffsetMs = resolveTriggerTimeMs(
          cue.triggerWord,
          wordTimings,
          segDurMs,
          seg.ttsText,
        );
        audioCues.push({
          cueId: cue.cueId,
          sfxSlug: cue.sfxSlug,
          sfxFilePath,
          triggerMs: Math.max(0, Math.round(segStartMs + localOffsetMs)),
          volumeDb: cue.volumeDb,
        });
      }
    });
  });

  await mixMasterAudio({
    voiceSegments: audioSegments,
    audioCues,
    outputPath: masterAudioPath,
    bgmPath: existsSync(bgmPath) && statSync(bgmPath).isFile() ? bgmPath : undefined,
    fps,
  });
  notify('AUDIO_MASTERING', 75);

  // Stage 5: Build Video Composition Props (75% - 80%)
  notify('BUILD_PROPS', 78);
  const compositionProps = buildVideoCompositionProps({
    jobId,
    directorScript,
    synthesizedSegments: audioSegments,
    masterAudioPath,
    scrapedPost: post,
    backgroundVideoPath: options.backgroundVideoPath,
    theme,
    fps,
    dimOpacity,
  });
  notify('BUILD_PROPS', 80);

  // Stage 6: Render Still Preview & Render Full MP4 (80% - 100%)
  notify('RENDERING_PREVIEW', 82);
  const previewStillPath =
    options.previewStillPath ?? path.resolve(outputDir, `preview_${jobId}.png`);
  await renderPreviewStill(compositionProps, {
    outputPath: previewStillPath,
    frame: Math.min(60, Math.floor(compositionProps.meta.totalFrames / 2)),
  });

  notify('RENDERING_VIDEO', 85);
  const videoOutputPath =
    options.outputPath ?? path.resolve(outputDir, `videothreads_${jobId}.mp4`);

  const renderResult: RenderVideoResult = await renderThreadsVideo(compositionProps, {
    outputPath: videoOutputPath,
    onProgress: (renderPct) => {
      notify('RENDERING_VIDEO', 85 + Math.round(renderPct * 15));
    },
  });

  notify('DONE', 100);
  const totalElapsedMs = Date.now() - started;

  const shortBy = minDurationSec - renderResult.durationSec;
  const comments: RunThreadsVideoCommentsReport = {
    requested: requestedComments,
    scraped: post.topReplies.length,
    used: fitted.usedCommentIds.length,
    usedIds: fitted.usedCommentIds,
    targetMinSec: minDurationSec,
    targetMaxSec: maxDurationSec,
    ...(fitted.shortfallReason ? { shortfallReason: fitted.shortfallReason } : {}),
    ...(shortBy > 0
      ? {
          warning: `Video ${renderResult.durationSec.toFixed(1)}s ngắn hơn mức tối thiểu ${minDurationSec}s (dùng ${fitted.usedCommentIds.length}/${requestedComments} bình luận, cào được ${post.topReplies.length}).`,
        }
      : {}),
  };

  return {
    jobId,
    videoPath: renderResult.outputPath,
    previewStillPath,
    masterAudioPath,
    totalFrames: renderResult.totalFrames,
    durationSec: renderResult.durationSec,
    fps: renderResult.fps,
    fileSizeBytes: renderResult.fileSizeBytes,
    renderElapsedMs: renderResult.renderElapsedMs,
    totalElapsedMs,
    director: {
      hookLines: directorScript.hookLines,
      segmentCount: directorScript.segments.length,
      estimatedCostUsd: directorScript.estimatedCostUsd,
    },
    comments,
    voices: prepareSegmentVoices(directorScript.segments, options).map((seg) => ({
      segmentId: seg.segmentId,
      authorHandle: seg.authorHandle,
      voiceId: seg.voiceId ?? voiceId,
      ...(seg.voiceParts ? { parts: seg.voiceParts } : {}),
    })),
  };
}
