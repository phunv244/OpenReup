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
