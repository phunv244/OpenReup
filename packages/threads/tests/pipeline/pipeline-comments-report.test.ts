import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TtsBackendAdapter } from '../../src/audio/tts-engine.js';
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

/** TTS giả: thời lượng tỉ lệ số ký tự (12 ký tự/giây), không chạm ổ đĩa. */
const fakeAdapter: TtsBackendAdapter = {
  backend: 'vieneu_gpu',
  synthesize: (req) => {
    const durationMs = Math.round((req.segment.ttsText.length / 12) * 1000);
    return Promise.resolve({
      wavPath: req.outputPath,
      sampleRate: 48000,
      channels: 1,
      numSamples: durationMs * 48,
      durationMs,
    });
  },
};

describe('runThreadsVideoPipeline: báo cáo comments và chốt thời lượng', () => {
  let dataDir: string;
  const prevEnv = process.env['REUP_DATA_DIR'];

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'vt-pipe-comments-'));
    process.env['REUP_DATA_DIR'] = dataDir;
  });
  afterEach(async () => {
    if (prevEnv === undefined) delete process.env['REUP_DATA_DIR'];
    else process.env['REUP_DATA_DIR'] = prevEnv;
    await rm(dataDir, { recursive: true, force: true });
  });

  it('đủ bình luận: đạt 30–45s, comments.requested/scraped/used khớp và không cảnh báo', async () => {
    const res = await runThreadsVideoPipeline({
      scrapedPost: makePostWithComments(20),
      jobId: 'job_many',
      ttsAdapters: [fakeAdapter],
      maxComments: 15,
    });
    expect(res.durationSec).toBeGreaterThanOrEqual(30);
    expect(res.durationSec).toBeLessThanOrEqual(45);
    expect(res.comments).toMatchObject({
      requested: 15,
      scraped: 20,
      targetMinSec: 30,
      targetMaxSec: 45,
    });
    expect(res.comments.used).toBe(res.comments.usedIds.length);
    expect(res.comments.used).toBeGreaterThan(3);
    expect(res.comments.warning).toBeUndefined();
    // Lấp tới trần giây: bình luận kế tiếp sẽ vượt max nên dừng vì MAX_DURATION_REACHED
    expect(res.comments.used).toBeLessThan(15);
    expect(res.comments.shortfallReason).toBe('MAX_DURATION_REACHED');
  });

  it('cào thiếu (4 bình luận, yêu cầu 10): requested=10, scraped=4, báo thiếu và cảnh báo ngắn hơn min', async () => {
    const res = await runThreadsVideoPipeline({
      scrapedPost: makePostWithComments(4),
      jobId: 'job_few',
      ttsAdapters: [fakeAdapter],
      maxComments: 10,
      minDurationSec: 60,
      maxDurationSec: 90,
    });
    expect(res.comments.requested).toBe(10);
    expect(res.comments.scraped).toBe(4);
    expect(res.comments.used).toBeLessThanOrEqual(4);
    expect(res.comments.shortfallReason).toBe('NOT_ENOUGH_SCRAPED');
    expect(res.durationSec).toBeLessThan(60);
    expect(res.comments.warning).toMatch(/ngắn hơn mức tối thiểu 60s/);
  });

  it('min > max bị từ chối', async () => {
    await expect(
      runThreadsVideoPipeline({
        scrapedPost: makePostWithComments(4),
        ttsAdapters: [fakeAdapter],
        minDurationSec: 50,
        maxDurationSec: 40,
      }),
    ).rejects.toThrow(/minDurationSec/);
  });

  it('lõi pipeline: chỉ truyền một trong min/max bị từ chối bằng lỗi validation', async () => {
    for (const only of [{ minDurationSec: 50 }, { maxDurationSec: 20 }]) {
      await expect(
        runThreadsVideoPipeline({
          scrapedPost: makePostWithComments(4),
          ttsAdapters: [fakeAdapter],
          ...only,
        }),
      ).rejects.toThrow(/ERR_VALIDATION_FAILED.*minDurationSec và maxDurationSec/);
    }
  });
});
