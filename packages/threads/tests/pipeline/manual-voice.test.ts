import { mkdtempSync, rmSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TtsBackendAdapter } from '../../src/audio/tts-engine.js';
import type { VoiceId } from '../../src/contracts/common.js';
import { resolveThreadsAssetsDir } from '../../src/paths.js';
import type * as PathsModule from '../../src/paths.js';
import type * as RendererModule from '../../src/remotion/renderer.js';
import { makePostWithComments } from '../helpers-comments.js';

// Mọi đường dẫn ghi được nằm trong thư mục tạm: gói thật có assets/ mà pipeline đọc làm mẫu giọng mặc định.
const sandbox = vi.hoisted(() => ({ root: '' }));
vi.mock('../../src/paths.js', async (importOriginal) => ({
  ...(await importOriginal<typeof PathsModule>()),
  resolveThreadsAssetsDir: () => `${sandbox.root}/assets`,
}));
vi.mock('../../src/audio/ffmpeg-mastering.js', () => ({
  mixMasterAudio: vi.fn(() => Promise.resolve({ outputPath: '/fake/master.wav' })),
}));
vi.mock('../../src/remotion/renderer.js', async (importOriginal) => ({
  ...(await importOriginal<typeof RendererModule>()),
  renderPreviewStill: vi.fn(() => Promise.resolve()),
  renderThreadsVideo: vi.fn(() =>
    Promise.resolve({ outputPath: '/fake/v.mp4', totalFrames: 1, durationSec: 31, fps: 60, fileSizeBytes: 1, renderElapsedMs: 1 }),
  ),
}));

const { prepareSegmentVoices, runThreadsVideoPipeline } = await import('../../src/pipeline/threads-video-pipeline.js');

const PICKED = 'Thiện Minh' as VoiceId;

describe('giọng chọn tay thắng tự gán', () => {
  const ENV_KEYS = ['OPENREUP_ROOT', 'REUP_DATA_DIR', 'REUP_MEDIA_ROOT', 'VIDEOTHREADS_CACHE_DIR'] as const;
  const prevEnv = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));

  beforeAll(() => {
    sandbox.root = mkdtempSync(path.join(os.tmpdir(), 'vt-manual-voice-'));
    for (const key of ENV_KEYS) process.env[key] = path.join(sandbox.root, key.toLowerCase());
  });
  afterAll(() => {
    for (const [key, value] of prevEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(sandbox.root, { recursive: true, force: true });
  });

  async function run(voiceId?: VoiceId) {
    const calls: Array<{ voiceId: string; refAudioPath?: string }> = [];
    const adapter: TtsBackendAdapter = {
      backend: 'vieneu_gpu',
      synthesize: (req) => {
        calls.push({ voiceId: req.voiceId, refAudioPath: req.refAudioPath });
        const durationMs = Math.round((req.segment.ttsText.length / 12) * 1000);
        return Promise.resolve({ wavPath: req.outputPath, sampleRate: 48000, channels: 1, numSamples: durationMs * 48, durationMs });
      },
    };
    // Mẫu clone mặc định có trên máy thật: không được đè lên giọng preset đã chọn
    const voicesDir = path.join(resolveThreadsAssetsDir(), 'voices');
    // Chốt an toàn: không ghi gì nếu đường dẫn không nằm trong thư mục tạm
    if (!voicesDir.startsWith(`${sandbox.root}/`)) throw new Error(`test không cô lập: ${voicesDir}`);
    await mkdir(voicesDir, { recursive: true });
    await writeFile(path.join(voicesDir, 'co-gai-cute.wav'), 'x');
    const post = makePostWithComments(6);
    // Tên tài khoản nam để tự gán chắc chắn có hơn một giọng
    const topReplies = post.topReplies.map((r, i) => ({ ...r, authorHandle: `anh_${i}` }));
    const res = await runThreadsVideoPipeline({ scrapedPost: { ...post, topReplies }, jobId: 'job_voice', ttsAdapters: [adapter], voiceId });
    return { calls, res };
  }

  it('--voice: mọi đoạn đọc bằng giọng đã chọn, không kèm mẫu clone mặc định', async () => {
    const { calls, res } = await run(PICKED);
    expect(new Set(calls.map((c) => c.voiceId))).toEqual(new Set([PICKED]));
    expect(calls.every((c) => c.refAudioPath === undefined)).toBe(true);
    expect(res.voices.every((v) => v.voiceId === PICKED && !v.parts)).toBe(true);
  });

  it('không chọn giọng: vẫn tự gán (bình luận nam khác giọng bài chính)', async () => {
    const { calls } = await run();
    expect(new Set(calls.map((c) => c.voiceId)).size).toBeGreaterThan(1);
  });

  it('giọng ghi trong kịch bản và voiceMap thắng cả --voice', () => {
    const seg = { segmentId: 's', kind: 'COMMENT' as const, ttsText: 'xin chào' };
    const out = prepareSegmentVoices(
      [
        { ...seg, segmentId: 'a', authorHandle: 'x', voiceId: 'Hải Đăng' as VoiceId },
        { ...seg, segmentId: 'b', authorHandle: 'y' },
        { ...seg, segmentId: 'c', authorHandle: 'z' },
      ],
      { voiceId: PICKED, voiceMap: { y: 'Ngọc Huyền' as VoiceId } },
    );
    // undefined = đoạn dùng --voice
    expect(out.map((s) => s.voiceId)).toEqual(['Hải Đăng', 'Ngọc Huyền', undefined]);
  });
});
