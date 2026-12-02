import { describe, expect, it } from 'vitest';
import { directVideoScript } from '../../src/code-mode/index.js';
import { RunThreadsVideoPipelineInputSchema } from '../../src/code-mode/pipeline.js';
import { DirectVideoScriptInputSchema } from '../../src/code-mode/director.js';
import { makePostWithComments } from '../helpers-comments.js';

describe('code-mode: giới hạn max_comments và độ dài mục tiêu', () => {
  const base = { url: 'https://www.threads.net/@a/post/xyz' };

  it('pipeline: 1 và 15 hợp lệ; 0 và 16 bị từ chối', () => {
    for (const ok of [1, 10, 15]) {
      expect(RunThreadsVideoPipelineInputSchema.safeParse({ ...base, maxComments: ok }).success).toBe(true);
    }
    for (const bad of [0, 16, 2.5]) {
      expect(RunThreadsVideoPipelineInputSchema.safeParse({ ...base, maxComments: bad }).success).toBe(false);
    }
  });

  it('pipeline: min/max duration là số nguyên 10–90 và min ≤ max', () => {
    expect(
      RunThreadsVideoPipelineInputSchema.safeParse({ ...base, minDurationSec: 30, maxDurationSec: 45 }).success,
    ).toBe(true);
    for (const bad of [
      { minDurationSec: 9 },
      { maxDurationSec: 91 },
      { minDurationSec: 40, maxDurationSec: 30 },
      { minDurationSec: 30.5 },
    ]) {
      expect(RunThreadsVideoPipelineInputSchema.safeParse({ ...base, ...bad }).success).toBe(false);
    }
  });

  it('director code-mode: mặc định 10, tối đa 15, 16 bị từ chối', () => {
    const post = makePostWithComments(3);
    expect(DirectVideoScriptInputSchema.parse({ post }).maxComments).toBe(10);
    expect(DirectVideoScriptInputSchema.safeParse({ post, maxComments: 15 }).success).toBe(true);
    expect(DirectVideoScriptInputSchema.safeParse({ post, maxComments: 16 }).success).toBe(false);
  });

  it('directVideoScript chọn 15 bình luận khi có 20 và yêu cầu 15', async () => {
    const res = await directVideoScript({ post: makePostWithComments(20), maxComments: 15 });
    expect(res.ok).toBe(true);
    if (res.success) {
      expect(res.data.script.selectedCommentIds).toHaveLength(15);
    }
  });

  it('chỉ truyền một trong minDurationSec/maxDurationSec: lỗi validation rõ ràng', async () => {
    const post = makePostWithComments(3);
    for (const only of [{ minDurationSec: 30 }, { maxDurationSec: 45 }]) {
      expect(RunThreadsVideoPipelineInputSchema.safeParse({ ...base, ...only }).success).toBe(false);
      expect(DirectVideoScriptInputSchema.safeParse({ post, ...only }).success).toBe(false);
      const res = await directVideoScript({ post, ...only });
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.code).toBe('ERR_VALIDATION_FAILED');
        expect(res.error.message).toMatch(/cả minDurationSec và maxDurationSec/);
      }
    }
    expect(
      DirectVideoScriptInputSchema.safeParse({ post, minDurationSec: 30, maxDurationSec: 45 }).success,
    ).toBe(true);
    expect(
      DirectVideoScriptInputSchema.safeParse({ post, minDurationSec: 50, maxDurationSec: 40 }).success,
    ).toBe(false);
  });
});
