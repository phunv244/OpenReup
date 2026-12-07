import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AudioError,
  DEFAULT_TTS_TIMEOUT_MS,
  TTS_TIMEOUT_ENV,
  resolveTtsTimeoutMs,
} from '../../src/audio/types.js';
import {
  TtsEngineService,
  type TtsBackendAdapter,
  type TtsBackendRequest,
} from '../../src/audio/tts-engine.js';
import type * as RendererModule from '../../src/remotion/renderer.js';
import { makePostWithComments } from '../helpers-comments.js';

vi.mock('../../src/audio/ffmpeg-mastering.js', () => ({
  mixMasterAudio: vi.fn(() => Promise.resolve({ outputPath: '/fake/master.wav' })),
}));
vi.mock('../../src/remotion/renderer.js', async (importOriginal) => ({
  ...(await importOriginal<typeof RendererModule>()),
  renderPreviewStill: vi.fn(() => Promise.resolve()),
  renderThreadsVideo: vi.fn(
    (props: { meta: { totalFrames: number; fps: number } }, opts: { outputPath: string }) =>
      Promise.resolve({
        outputPath: opts.outputPath,
        totalFrames: props.meta.totalFrames,
        durationSec: props.meta.totalFrames / props.meta.fps,
        fps: props.meta.fps,
        fileSizeBytes: 1,
        renderElapsedMs: 1,
      }),
  ),
}));

const { runThreadsVideoPipeline } = await import('../../src/pipeline/threads-video-pipeline.js');

function recordingAdapter(seen: TtsBackendRequest[], charsPerSec = 12): TtsBackendAdapter {
  return {
    backend: 'vieneu_gpu',
    synthesize: (req) => {
      seen.push(req);
      const durationMs = Math.round((req.segment.ttsText.length / charsPerSec) * 1000);
      return Promise.resolve({
        wavPath: req.outputPath,
        sampleRate: 48000,
        channels: 1,
        numSamples: durationMs * 48,
        durationMs,
      });
    },
  };
}

const SEGMENT = {
  segmentId: 'seg_1',
  kind: 'COMMENT' as const,
  ttsText: 'xin chào',
};

describe('timeout TTS cấu hình qua THREADS_TTS_TIMEOUT_MS', () => {
  let tmp: string;
  const prevEnv = process.env[TTS_TIMEOUT_ENV];
  const prevData = process.env['REUP_DATA_DIR'];

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'vt-tts-timeout-'));
    delete process.env[TTS_TIMEOUT_ENV];
    process.env['REUP_DATA_DIR'] = tmp;
  });
  afterEach(async () => {
    if (prevEnv === undefined) delete process.env[TTS_TIMEOUT_ENV];
    else process.env[TTS_TIMEOUT_ENV] = prevEnv;
    if (prevData === undefined) delete process.env['REUP_DATA_DIR'];
    else process.env['REUP_DATA_DIR'] = prevData;
    await rm(tmp, { recursive: true, force: true });
  });

  it('mặc định >= 180000 ms khi không đặt env; env đặt thì dùng đúng giá trị; env sai thì về mặc định', () => {
    expect(DEFAULT_TTS_TIMEOUT_MS).toBeGreaterThanOrEqual(180_000);
    expect(resolveTtsTimeoutMs({})).toBe(DEFAULT_TTS_TIMEOUT_MS);
    expect(resolveTtsTimeoutMs({ [TTS_TIMEOUT_ENV]: '300000' })).toBe(300_000);
    for (const bad of ['', 'abc', '-5', '0', '1.5']) {
      expect(resolveTtsTimeoutMs({ [TTS_TIMEOUT_ENV]: bad })).toBe(DEFAULT_TTS_TIMEOUT_MS);
    }
  });

  it('engine: không truyền timeoutMs => adapter nhận giá trị từ env, rồi mặc định mới', async () => {
    const seen: TtsBackendRequest[] = [];
    const engine = new TtsEngineService({ adapters: [recordingAdapter(seen)] });

    process.env[TTS_TIMEOUT_ENV] = '240000';
    await engine.synthesizeSegments([SEGMENT], { outputDir: path.join(tmp, 'a') });
    delete process.env[TTS_TIMEOUT_ENV];
    await engine.synthesizeSegments([SEGMENT], { outputDir: path.join(tmp, 'b') });
    await engine.synthesizeSegments([SEGMENT], { outputDir: path.join(tmp, 'c'), timeoutMs: 5_000 });

    expect(seen.map((r) => r.timeoutMs)).toEqual([240_000, DEFAULT_TTS_TIMEOUT_MS, 5_000]);
  });

  it('lỗi hết giờ nêu giá trị timeout đang dùng và tên biến env', async () => {
    const timeoutAdapter: TtsBackendAdapter = {
      backend: 'vieneu_onnx_cpu',
      synthesize: () =>
        Promise.reject(Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM' })),
    };
    const engine = new TtsEngineService({ adapters: [timeoutAdapter] });
    process.env[TTS_TIMEOUT_ENV] = '123456';

    let caught: unknown;
    try {
      await engine.synthesizeSegments([SEGMENT], { outputDir: path.join(tmp, 'd') });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AudioError);
    const history = (caught as AudioError).details?.['fallbackHistory'] as Array<{ reason: string }>;
    const reason = history[0]?.reason ?? '';
    expect(reason).toContain('123456 ms');
    expect(reason).toContain(TTS_TIMEOUT_ENV);
  });

  it('pipeline truyền timeoutMs xuống mọi lần gọi TTS (đợt đầu và các vòng fit)', async () => {
    const seen: TtsBackendRequest[] = [];
    process.env[TTS_TIMEOUT_ENV] = '222000';
    await runThreadsVideoPipeline({
      scrapedPost: makePostWithComments(20),
      jobId: 'job_env',
      ttsAdapters: [recordingAdapter(seen, 80)], // đọc nhanh => ngắn hơn min => kích hoạt vòng fit
      maxComments: 15,
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen.map((r) => r.timeoutMs))).toEqual(new Set([222_000]));
    expect(seen.some((r) => r.outputPath.includes(`${path.sep}fit_`))).toBe(true);

    // Tùy chọn tường minh thắng env
    const seen2: TtsBackendRequest[] = [];
    await runThreadsVideoPipeline({
      scrapedPost: makePostWithComments(20),
      jobId: 'job_opt',
      ttsAdapters: [recordingAdapter(seen2)],
      maxComments: 15,
      ttsTimeoutMs: 99_000,
    });
    expect(new Set(seen2.map((r) => r.timeoutMs))).toEqual(new Set([99_000]));

    // Không đặt gì => mặc định mới
    delete process.env[TTS_TIMEOUT_ENV];
    const seen3: TtsBackendRequest[] = [];
    await runThreadsVideoPipeline({
      scrapedPost: makePostWithComments(20),
      jobId: 'job_def',
      ttsAdapters: [recordingAdapter(seen3)],
      maxComments: 15,
    });
    expect(new Set(seen3.map((r) => r.timeoutMs))).toEqual(new Set([DEFAULT_TTS_TIMEOUT_MS]));
  });
});
