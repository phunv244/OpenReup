import { describe, expect, it } from 'vitest';
import { quantizeAudioTimeline } from '../../src/audio/timeline-quantizer.js';
import type { DirectorSegment } from '../../src/contracts/ai-director.js';
import { AIDirectorService } from '../../src/director/index.js';
import { fitCommentsToDuration } from '../../src/pipeline/duration-fit.js';
import { fakeSynthesize, makePostWithComments } from '../helpers-comments.js';

const FPS = 30 as const;

async function setup(totalComments: number, initialComments: number, maxComments = 15) {
  const post = makePostWithComments(totalComments);
  const script = await new AIDirectorService().direct(post, { maxComments: initialComments });
  const audio = fakeSynthesize(script.segments);
  const synthCalls: string[][] = [];
  const run = (minDurationSec: number, maxDurationSec: number) =>
    fitCommentsToDuration({
      post,
      script,
      audio,
      fps: FPS,
      minDurationSec,
      maxDurationSec,
      maxComments,
      synthesize: (segments: DirectorSegment[]) => {
        synthCalls.push(segments.map((s) => s.segmentId));
        return Promise.resolve(fakeSynthesize(segments));
      },
    });
  const durationOf = (a: typeof audio) => quantizeAudioTimeline(a, FPS).totalFrames / FPS;
  return { post, script, audio, synthCalls, run, durationOf };
}

describe('fitCommentsToDuration (TTS giả, thời lượng cố định)', () => {
  it('đúng biên dưới (min = thời lượng hiện tại): không thêm, không TTS thêm', async () => {
    const t = await setup(12, 4);
    const res = await t.run(t.durationOf(t.audio), 60);
    expect(res.usedCommentIds).toHaveLength(4);
    expect(res.shortfallReason).toBeUndefined();
    expect(t.synthCalls).toEqual([]);
  });

  it('min lớn hơn hiện tại chút (biên dưới −): thêm bình luận, chỉ TTS phần thêm', async () => {
    const t = await setup(12, 4);
    const d = t.durationOf(t.audio);
    const res = await t.run(d + 0.01, 60);
    expect(res.usedCommentIds.length).toBeGreaterThan(4);
    expect(res.durationSec).toBeGreaterThanOrEqual(d + 0.01);
    expect(res.shortfallReason).toBeUndefined();
    const initialIds = new Set(t.script.segments.map((s) => s.segmentId));
    for (const call of t.synthCalls) {
      for (const id of call) expect(initialIds.has(id)).toBe(false);
    }
    expect(res.rounds).toBeLessThanOrEqual(3);
  });

  it('đạt khoảng 30–45s từ kịch bản ban đầu 3 bình luận', async () => {
    const t = await setup(15, 3);
    const res = await t.run(30, 45);
    expect(res.durationSec).toBeGreaterThanOrEqual(30);
    expect(res.durationSec).toBeLessThanOrEqual(45);
    expect(res.shortfallReason).toBeUndefined();
  });

  it('đúng biên trên (max = thời lượng hiện tại): giữ nguyên', async () => {
    const t = await setup(12, 5);
    const d = t.durationOf(t.audio);
    const res = await t.run(10, d);
    expect(res.usedCommentIds).toHaveLength(5);
    expect(res.durationSec).toBe(d);
  });

  it('vượt biên trên (max < hiện tại): bỏ bình luận cuối cho tới khi ≤ max', async () => {
    const t = await setup(12, 5);
    const d = t.durationOf(t.audio);
    const res = await t.run(10, d - 0.01);
    expect(res.usedCommentIds.length).toBeLessThan(5);
    expect(res.durationSec).toBeLessThanOrEqual(d - 0.01);
    expect(res.usedCommentIds).toEqual(t.script.selectedCommentIds.slice(0, res.usedCommentIds.length));
  });

  it('bài thiếu bình luận: video ngắn hơn min, báo NOT_ENOUGH_COMMENTS, không kéo dài giả', async () => {
    const t = await setup(4, 4, 10);
    const res = await t.run(60, 90);
    expect(res.usedCommentIds).toHaveLength(4);
    expect(res.durationSec).toBeLessThan(60);
    expect(res.shortfallReason).toBe('NOT_ENOUGH_COMMENTS');
    // Thời lượng chỉ là tổng các đoạn thật + khoảng nghỉ chuẩn của timeline (không apad/lặp)
    expect(res.durationSec).toBe(t.durationOf(res.audio));
  });

  it('chạm max_comments mà vẫn thiếu: MAX_COMMENTS_REACHED', async () => {
    const t = await setup(12, 3, 3);
    const res = await t.run(60, 90);
    expect(res.usedCommentIds).toHaveLength(3);
    expect(res.shortfallReason).toBe('MAX_COMMENTS_REACHED');
  });

  it('không lặp đoạn: segmentId và wav là duy nhất, audio khớp segments', async () => {
    const t = await setup(15, 3);
    const res = await t.run(30, 45);
    const ids = res.script.segments.map((s) => s.segmentId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(res.audio.map((a) => a.segmentId)).toEqual(ids);
    expect(new Set(res.audio.map((a) => a.wavPath)).size).toBe(ids.length);
    expect(new Set(res.usedCommentIds).size).toBe(res.usedCommentIds.length);
    expect(res.script.selectedCommentIds).toEqual(res.usedCommentIds);
  });

  it('CTA chỉ có khi dưới 3 bình luận', async () => {
    const few = await setup(2, 2);
    const resFew = await few.run(10, 90);
    expect(resFew.script.segments.some((s) => s.kind === 'CTA_OUTRO')).toBe(true);
    const many = await setup(12, 5);
    const resMany = await many.run(10, 90);
    expect(resMany.script.segments.some((s) => s.kind === 'CTA_OUTRO')).toBe(false);
  });
});
