import { describe, expect, it } from 'vitest';
import { quantizeAudioTimeline } from '../../src/audio/timeline-quantizer.js';
import type { DirectorSegment } from '../../src/contracts/ai-director.js';
import { AIDirectorService } from '../../src/director/index.js';
import { MAX_FIT_ROUNDS, fitCommentsToDuration } from '../../src/pipeline/duration-fit.js';
import { FAKE_DURATION_MS, fakeSynthesize, makePostWithComments } from '../helpers-comments.js';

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
    const t = await setup(12, 4, 4);
    const res = await t.run(t.durationOf(t.audio), 60);
    expect(res.usedCommentIds).toHaveLength(4);
    expect(res.shortfallReason).toBeUndefined();
    expect(t.synthCalls).toEqual([]);
  });

  it('min lớn hơn hiện tại chút (biên dưới −): thêm bình luận, chỉ TTS phần thêm', async () => {
    const t = await setup(12, 4, 8);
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
    expect(res.shortfallReason).toBe('MAX_DURATION_REACHED');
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

  it('bài thiếu bình luận: video ngắn hơn min, báo NOT_ENOUGH_SCRAPED, không kéo dài giả', async () => {
    const t = await setup(4, 4, 10);
    const res = await t.run(60, 90);
    expect(res.usedCommentIds).toHaveLength(4);
    expect(res.durationSec).toBeLessThan(60);
    expect(res.shortfallReason).toBe('NOT_ENOUGH_SCRAPED');
    // Thời lượng chỉ là tổng các đoạn thật + khoảng nghỉ chuẩn của timeline (không apad/lặp)
    expect(res.durationSec).toBe(t.durationOf(res.audio));
  });

  it('chạm max_comments (đủ số yêu cầu) dù chưa tới min: không có shortfallReason', async () => {
    const t = await setup(12, 3, 3);
    const res = await t.run(60, 90);
    expect(res.usedCommentIds).toHaveLength(3);
    expect(res.shortfallReason).toBeUndefined();
  });

  it('lấp đầy: đã đạt min vẫn thêm tiếp tới khi bình luận kế vượt max (MAX_DURATION_REACHED)', async () => {
    const t = await setup(15, 3);
    const res = await t.run(10, 45);
    expect(res.usedCommentIds.length).toBeGreaterThan(5);
    expect(res.durationSec).toBeLessThanOrEqual(45);
    // thêm một bình luận nữa sẽ vượt max
    expect(res.durationSec + FAKE_DURATION_MS.COMMENT / 1000).toBeGreaterThan(45);
    expect(res.shortfallReason).toBe('MAX_DURATION_REACHED');
  });

  it('lấp đủ trần max_comments khi còn chỗ: không dừng sớm, không shortfallReason', async () => {
    const t = await setup(15, 3, 8);
    const res = await t.run(10, 90);
    expect(res.usedCommentIds).toHaveLength(8);
    expect(res.shortfallReason).toBeUndefined();
  });

  it('nhiều vòng: ước lượng ban đầu quá thấp vẫn lấp tiếp, không bị MAX_FIT_ROUNDS chặn sớm', async () => {
    const t = await setup(15, 1, 15);
    const res = await t.run(10, 90);
    expect(res.usedCommentIds).toHaveLength(15);
    expect(res.shortfallReason).toBeUndefined();
    expect(MAX_FIT_ROUNDS).toBeGreaterThanOrEqual(15);
  });

  it('bình luận bị lọc chính sách: không đủ số yêu cầu → POLICY_FILTERED', async () => {
    const post = makePostWithComments(8);
    for (const reply of post.topReplies.slice(4)) reply.text = 'kêu gọi diệt chủng người khác';
    const script = await new AIDirectorService().direct(post, { maxComments: 4 });
    const res = await fitCommentsToDuration({
      post,
      script,
      audio: fakeSynthesize(script.segments),
      fps: FPS,
      minDurationSec: 10,
      maxDurationSec: 90,
      maxComments: 6,
      synthesize: (segments: DirectorSegment[]) => Promise.resolve(fakeSynthesize(segments)),
    });
    expect(res.usedCommentIds).toHaveLength(4);
    expect(res.shortfallReason).toBe('POLICY_FILTERED');
  });

  it('thứ tự nhãn: cào thiếu (6/10) nhưng còn bình luận bị bỏ vì max → MAX_DURATION_REACHED', async () => {
    const t = await setup(6, 3, 10);
    const res = await t.run(5, 25);
    expect(res.usedCommentIds.length).toBeLessThan(6);
    expect(res.shortfallReason).toBe('MAX_DURATION_REACHED');
  });

  it('thứ tự nhãn: cào 8/10, bị lọc 2, hết bình luận → NOT_ENOUGH_SCRAPED', async () => {
    const post = makePostWithComments(8);
    for (const reply of post.topReplies.slice(6)) reply.text = 'kêu gọi diệt chủng người khác';
    const script = await new AIDirectorService().direct(post, { maxComments: 3 });
    const res = await fitCommentsToDuration({
      post,
      script,
      audio: fakeSynthesize(script.segments),
      fps: FPS,
      minDurationSec: 5,
      maxDurationSec: 90,
      maxComments: 10,
      synthesize: (segments: DirectorSegment[]) => Promise.resolve(fakeSynthesize(segments)),
    });
    expect(res.usedCommentIds).toHaveLength(6);
    expect(res.shortfallReason).toBe('NOT_ENOUGH_SCRAPED');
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
