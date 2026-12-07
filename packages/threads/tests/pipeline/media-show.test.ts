import { describe, expect, it } from 'vitest';
import { applyMediaHold, planMediaShow, toCompositionMediaShow } from '../../src/pipeline/media-show.js';
import { quantizeAudioTimeline } from '../../src/audio/timeline-quantizer.js';

describe('7b: thời điểm hiện ảnh', () => {
  it('toàn màn hình luôn hiện sau lời đọc; giữ tối thiểu 2s, mặc định 3,5s', () => {
    const plan = planMediaShow({ mode: 'fullscreen', reveal: 'with_text' }, 2000);
    expect(plan).toMatchObject({ mode: 'fullscreen', appearMs: 3500, holdMs: 3500, extraHoldMs: 3500 + 1500 });
    expect(() => planMediaShow({ holdMs: 1000 }, 1000)).toThrow();
  });

  it('trong card cùng lúc với chữ: chỉ thêm lặng khi lời đọc ngắn hơn thời gian hiện', () => {
    expect(planMediaShow({ mode: 'in_card', reveal: 'with_text', delayMs: 500, holdMs: 3000 }, 5000).extraHoldMs).toBe(0);
    expect(planMediaShow({ mode: 'in_card', reveal: 'with_text', delayMs: 500, holdMs: 3000 }, 1000).extraHoldMs).toBe(2500);
  });

  it('đổi sang frame và cộng khoảng lặng vào timeline (lời đọc dừng khi ảnh to)', () => {
    expect(toCompositionMediaShow(planMediaShow({ mode: 'fullscreen' }, 2000), 60)).toEqual({
      mode: 'fullscreen',
      appearLocalFrame: Math.round(((2000 + 1500) / 1000) * 60),
      holdFrames: 210,
    });
    const seg = (id: string, holdAfterMs?: number) => ({
      segmentId: id, kind: 'COMMENT' as const, wavPath: `/${id}.wav`, sampleRate: 48000 as const, channels: 1,
      numSamples: 96000, durationMs: 2000, trimmedLeadingMs: 0, wordTimings: [], backendUsed: 'vieneu_gpu' as const,
      ...(holdAfterMs ? { holdAfterMs } : {}),
    });
    const base = quantizeAudioTimeline([seg('a'), seg('b')], 60);
    const held = quantizeAudioTimeline(
      applyMediaHold([seg('a'), seg('b')], new Map([['a', { mode: 'fullscreen' as const }]]), (id) => id === 'a'),
      60,
    );
    const startB = (t: typeof base) => t.quantizedSegments[1]!.startMs;
    expect(startB(held) - startB(base)).toBe(5000);
    const noImage = applyMediaHold([seg('a')], new Map([['a', { mode: 'fullscreen' as const }]]), () => false);
    expect(noImage[0]!.holdAfterMs).toBeUndefined();
  });
});
