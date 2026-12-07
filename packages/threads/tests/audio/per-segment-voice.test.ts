import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TtsEngineService, type TtsBackendAdapter, type TtsBackendRequest } from '../../src/audio/tts-engine.js';

describe('TtsEngineService: giọng riêng từng đoạn', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'tts-voice-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('dùng segment.voiceId khi có, rơi về options.voiceId; ref audio chung không đè giọng riêng', async () => {
    const seen: Array<{ id: string; voiceId: string; ref?: string }> = [];
    const adapter: TtsBackendAdapter = {
      backend: 'vieneu_gpu',
      synthesize: (req: TtsBackendRequest) => {
        seen.push({ id: req.segment.segmentId, voiceId: req.voiceId, ref: req.refAudioPath });
        return Promise.resolve({
          wavPath: req.outputPath,
          sampleRate: 48000 as const,
          channels: 1,
          numSamples: 4800,
          durationMs: 100,
        });
      },
    };
    const engine = new TtsEngineService({ adapters: [adapter] });
    await engine.synthesizeSegments(
      [
        { segmentId: 'post', kind: 'MAIN_POST', ttsText: 'a' },
        { segmentId: 'c1', kind: 'COMMENT', ttsText: 'b', voiceId: 'Trúc Ly' },
        { segmentId: 'c2', kind: 'COMMENT', ttsText: 'c', voiceId: 'Thiện Minh' },
      ],
      { voiceId: 'Adam bựa', refAudioPath: '/ref/clone.wav', outputDir: dir },
    );
    expect(seen).toEqual([
      { id: 'post', voiceId: 'Adam bựa', ref: '/ref/clone.wav' },
      { id: 'c1', voiceId: 'Trúc Ly', ref: undefined },
      { id: 'c2', voiceId: 'Thiện Minh', ref: undefined },
    ]);
  });
});

describe('TtsEngineService: voiceParts (lời trích đọc bằng giọng khác)', () => {
  it('đọc từng phần bằng giọng riêng, ghép thành 1 wav, cộng dồn mốc thời gian từng từ', async () => {
    const { execFileSync } = await import('node:child_process');
    const { resolveFfmpegBin } = await import('../../src/audio/ffmpeg-mastering.js');
    const { readWavPcmStats } = await import('../../src/audio/tts-engine.js');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'tts-parts-'));
    try {
      const seen: string[] = [];
      const adapter: TtsBackendAdapter = {
        backend: 'vieneu_gpu',
        synthesize: (req: TtsBackendRequest) => {
          seen.push(`${req.voiceId}|${req.segment.ttsText}`);
          const sec = req.segment.ttsText.length > 5 ? 1 : 0.5;
          execFileSync(resolveFfmpegBin(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${sec}:sample_rate=48000`, '-ac', '1', req.outputPath]);
          return Promise.resolve({ wavPath: req.outputPath, sampleRate: 48000 as const, channels: 1, numSamples: sec * 48000, durationMs: sec * 1000 });
        },
      };
      const engine = new TtsEngineService({ adapters: [adapter] });
      const res = await engine.synthesizeSegments(
        [{
          segmentId: 'c1', kind: 'COMMENT', ttsText: 'ông bảo đi ngủ nhé',
          voiceId: 'Thiện Minh',
          voiceParts: [
            { text: 'ông bảo', voiceId: 'Thiện Minh' },
            { text: 'đi ngủ đi con', voiceId: 'vieneu-clone:ong-lao' },
          ],
        }],
        { outputDir: dir },
      );
      expect(seen).toEqual(['Thiện Minh|ông bảo', 'vieneu-clone:ong-lao|đi ngủ đi con']);
      const seg = res.audioSegments[0]!;
      const stats = await readWavPcmStats(seg.wavPath);
      expect(Math.abs(stats.durationMs - 2000)).toBeLessThan(30);
      const starts = seg.wordTimings.map((w) => w.startMs);
      expect(starts).toEqual([...starts].sort((a, b) => a - b));
      expect(seg.wordTimings.at(-1)!.endMs).toBeGreaterThan(1900);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
