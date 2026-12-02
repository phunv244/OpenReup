import { describe, expect, it } from 'vitest';
import {
  AIDirectorService,
  DEFAULT_MAX_SELECTED_COMMENTS,
  MAX_COMMENTS_CAP,
  estimateSegmentDurationMs,
  rankComments,
  selectBestComments,
} from '../../src/director/index.js';
import { makePostWithComments } from '../helpers-comments.js';

describe('director: giới hạn bình luận mới (tối đa 15, mặc định 10)', () => {
  it('hằng số: cap 15, mặc định 10', () => {
    expect(MAX_COMMENTS_CAP).toBe(15);
    expect(DEFAULT_MAX_SELECTED_COMMENTS).toBe(10);
  });

  it('20 bình luận, maxComments 15 → chọn đúng 15, không lỗi schema', async () => {
    const script = await new AIDirectorService().direct(makePostWithComments(20), {
      maxComments: 15,
    });
    expect(script.selectedCommentIds).toHaveLength(15);
    expect(script.segments.filter((s) => s.kind === 'COMMENT')).toHaveLength(15);
  });

  it('maxComments > 15 bị kẹp về 15; không truyền thì mặc định 10', async () => {
    const director = new AIDirectorService();
    const post = makePostWithComments(20);
    expect((await director.direct(post, { maxComments: 99 })).selectedCommentIds).toHaveLength(15);
    expect((await director.direct(post)).selectedCommentIds).toHaveLength(10);
    expect(selectBestComments(post.topReplies, 99)).toHaveLength(15);
  });

  it('rankComments có tiền tố ổn định: top-k luôn là đầu của top-(k+1)', () => {
    const post = makePostWithComments(8);
    const ranked = rankComments(post.topReplies).map((c) => c.id);
    for (let k = 1; k <= 8; k += 1) {
      expect(selectBestComments(post.topReplies, k).map((c) => c.id)).toEqual(ranked.slice(0, k));
    }
  });

  it('chọn theo thời lượng ước lượng: dừng khi đạt min, không vượt max', async () => {
    const post = makePostWithComments(20);
    const director = new AIDirectorService();
    const short = await director.direct(post, {
      maxComments: 15,
      targetDuration: { minSec: 10, maxSec: 12 },
    });
    const long = await director.direct(post, {
      maxComments: 15,
      targetDuration: { minSec: 30, maxSec: 45 },
    });
    expect(long.selectedCommentIds.length).toBeGreaterThan(short.selectedCommentIds.length);
    const estMs = long.segments.reduce((sum, s) => sum + estimateSegmentDurationMs(s.ttsText), 0);
    expect(estMs).toBeLessThanOrEqual(45_000);
  });

  it('bình luận vi phạm chính sách bị loại và được thay bằng bình luận kế tiếp', async () => {
    const post = makePostWithComments(6);
    post.topReplies[0]!.text = 'Xem clip sex ở đây nè mọi người ơi';
    const script = await new AIDirectorService().direct(post, { maxComments: 3 });
    expect(script.selectedCommentIds).toHaveLength(3);
    expect(script.selectedCommentIds).not.toContain('c1');
  });
});
