import { describe, expect, it } from 'vitest';
import { findSegmentImages } from '../../src/remotion/builder.js';
import { makePostWithComments } from '../helpers-comments.js';

describe('ảnh bình luận: khớp đúng bình luận, không chỉ theo tác giả', () => {
  const base = makePostWithComments(2);
  const [first, second] = base.topReplies;
  const img = (src: string) => ({ kind: 'image' as const, src, width: 800, height: 600, aspectRatio: 4 / 3 });
  const post = {
    ...base,
    topReplies: [
      { ...first!, authorHandle: 'same', image: img('/one.jpg') },
      { ...second!, authorHandle: 'same', image: img('/two.jpg') },
    ],
  };
  const srcs = (sourceCommentId: string | undefined, segmentId = 'seg') =>
    findSegmentImages(post, { kind: 'COMMENT', authorHandle: 'same', sourceCommentId, segmentId }).map((i) => i.src);

  it('một tác giả nhiều bình luận: lấy ảnh theo sourceCommentId, rồi segmentId', () => {
    expect(srcs(second!.id)).toEqual(['/two.jpg']);
    expect(srcs(first!.id)).toEqual(['/one.jpg']);
    expect(srcs(undefined, second!.id)).toEqual(['/two.jpg']);
  });

  it('bình luận khớp id không có ảnh thì không mượn ảnh bình luận khác của cùng tác giả', () => {
    const noImg = { ...post, topReplies: [post.topReplies[0]!, { ...post.topReplies[1]!, image: undefined }] };
    expect(findSegmentImages(noImg, { kind: 'COMMENT', authorHandle: 'same', sourceCommentId: second!.id, segmentId: 's' })).toEqual([]);
  });
});
