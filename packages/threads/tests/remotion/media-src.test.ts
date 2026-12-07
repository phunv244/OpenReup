import { describe, expect, it } from 'vitest';
import { AIDirectorService } from '../../src/director/index.js';
import { buildVideoCompositionProps } from '../../src/remotion/builder.js';
import { computeImageMaxHeight } from '../../src/remotion/components/ThreadsCard.js';
import { isAbsoluteSrc, resolveStaticSrc } from '../../src/remotion/static-src.js';
import { fakeSynthesize, makePostWithComments } from '../helpers-comments.js';

describe('resolveStaticSrc (ảnh/avatar không bị 404 vì đường dẫn tương đối)', () => {
  it('giữ nguyên http(s)/data URI, đưa đường dẫn tương đối qua staticFile', () => {
    expect(resolveStaticSrc('https://cdn.x/a.jpg')).toBe('https://cdn.x/a.jpg');
    expect(resolveStaticSrc('http://cdn.x/a.jpg')).toBe('http://cdn.x/a.jpg');
    expect(resolveStaticSrc('data:image/png;base64,AAA')).toBe('data:image/png;base64,AAA');
    expect(isAbsoluteSrc('//cdn.x/a.jpg')).toBe(true);
    const rel = resolveStaticSrc('.cache/images/p1/img0.webp');
    expect(rel).toContain('.cache/images/p1/img0.webp');
    expect(rel).not.toBe('.cache/images/p1/img0.webp'); // đã qua staticFile
    expect(resolveStaticSrc('/.cache/a.webp')).toBe(resolveStaticSrc('.cache/a.webp'));
    expect(resolveStaticSrc('')).toBe('');
    expect(resolveStaticSrc(undefined)).toBe('');
  });
});

describe('ảnh đính kèm bình luận', () => {
  it('builder đưa ảnh của bình luận vào đúng thẻ bình luận (không lẫn sang thẻ khác)', async () => {
    const post = makePostWithComments(2);
    post.topReplies[0]!.image = { src: '.cache/images/c1/img0.webp', width: 600, height: 900 } as never;
    const script = await new AIDirectorService().direct(post, { maxComments: 2 });
    const props = buildVideoCompositionProps({
      jobId: 'j1',
      directorScript: script,
      synthesizedSegments: fakeSynthesize(script.segments),
      masterAudioPath: '/tmp/m.wav',
      scrapedPost: post,
      fps: 30,
      theme: 'dark',
    });
    const withImg = props.segments.filter((s) => (s.card.images?.length ?? 0) > 0);
    expect(withImg).toHaveLength(1);
    expect(withImg[0]!.kind).toBe('COMMENT');
    expect(withImg[0]!.card.images[0]!.src).toContain('c1/img0.webp');
  });
});

describe('computeImageMaxHeight: thẻ dài + ảnh không tràn khung', () => {
  it('ảnh tối đa 460 khi chữ ngắn, co lại khi chữ dài, không dưới 160', () => {
    expect(computeImageMaxHeight(40, 40)).toBe(460);
    const long = computeImageMaxHeight(900, 40);
    expect(long).toBeLessThan(460);
    expect(long).toBeGreaterThanOrEqual(160);
    expect(computeImageMaxHeight(100000, 30)).toBe(160);
    expect(computeImageMaxHeight(300, 30)).toBeGreaterThanOrEqual(computeImageMaxHeight(300, 40));
  });
});
