import { describe, expect, it } from 'vitest';
import { buildRawScrapePayload } from '../../src/scraper/relay-parser.js';
import type { RawMetaPostNode } from '../../src/scraper/types.js';

function node(
  code: string,
  username: string,
  likes: number,
  info?: RawMetaPostNode['text_post_app_info'],
): RawMetaPostNode {
  return {
    pk: `pk-${code}`,
    code,
    user: { username },
    caption: { text: `text ${code}` },
    like_count: likes,
    text_post_app_info: info,
  };
}

describe('buildRawScrapePayload: lọc bình luận thật trước khi sắp xếp/cắt', () => {
  const root = node('ROOT', 'author', 500, { direct_reply_count: 1, is_reply: false });

  it('bỏ bài "liên quan" (is_reply=false) dù nhiều lượt thích hơn bình luận thật', () => {
    const real = node('REAL1', 'fan', 3, {
      is_reply: true,
      reply_to_post_id: 'pk-ROOT',
      reply_to_author: { username: 'author' },
    });
    const related = Array.from({ length: 7 }, (_, i) =>
      node(`REL${i}`, `other${i}`, 900 - i, { is_reply: false }),
    );
    const payload = buildRawScrapePayload([root, ...related, real], 'ROOT');
    expect(payload?.replies.map((r) => r.code)).toEqual(['REAL1']);
  });

  it('bỏ trả lời của bài khác (reply_to_post_id / reply_to_author không khớp bài gốc)', () => {
    const nested = node('NEST', 'a', 50, {
      is_reply: true,
      reply_to_post_id: 'pk-REAL1',
      reply_to_author: { username: 'fan' },
    });
    const real = node('REAL1', 'fan', 3, { is_reply: true, reply_to_post_id: 'pk-ROOT' });
    const payload = buildRawScrapePayload([root, nested, real], 'ROOT');
    expect(payload?.replies.map((r) => r.code)).toEqual(['REAL1']);
  });

  it('lọc trước rồi mới cắt top 20: 25 bình luận thật + 10 bài liên quan → 20 bình luận thật', () => {
    const real = Array.from({ length: 25 }, (_, i) =>
      node(`R${i}`, `u${i}`, i, { is_reply: true, reply_to_post_id: 'pk-ROOT' }),
    );
    const related = Array.from({ length: 10 }, (_, i) =>
      node(`X${i}`, `x${i}`, 10_000 + i, { is_reply: false }),
    );
    const payload = buildRawScrapePayload([root, ...related, ...real], 'ROOT');
    expect(payload?.replies).toHaveLength(20);
    expect(payload?.replies.every((r) => r.code?.startsWith('R'))).toBe(true);
    expect(payload?.replies[0]?.code).toBe('R24');
  });

  it('payload không có trường is_reply ở đâu cả: giữ hành vi cũ (coi bài khác gốc là bình luận)', () => {
    const legacyRoot = node('ROOT', 'author', 5);
    const payload = buildRawScrapePayload(
      [legacyRoot, node('A', 'a', 1), node('B', 'b', 9)],
      'ROOT',
    );
    expect(payload?.replies.map((r) => r.code)).toEqual(['B', 'A']);
  });
});
