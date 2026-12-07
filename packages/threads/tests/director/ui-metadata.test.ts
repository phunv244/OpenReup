import { describe, expect, it } from 'vitest';
import { buildCommentSegments } from '../../src/director/ai-director.js';
import { normalizeVietnameseTtsText } from '../../src/director/tts-normalizer.js';
import { makePostWithComments } from '../helpers-comments.js';

const speak = (text: string) => {
  const post = makePostWithComments(1);
  return buildCommentSegments(post, { ...post.topReplies[0]!, text }, 1);
};

describe('H-05: metadata và số trong bình luận', () => {
  it.each([
    ['500k', 'năm trăm nghìn'],
    ['2024', '2024'],
    ['3 giờ', '3 giờ'],
  ])('bình luận chỉ có "%s" là nội dung, vẫn đọc', (text, spoken) => {
    expect(speak(text)[0]!.ttsText).toBe(spoken);
  });

  it('bình luận nhiều dòng: không đọc header, giờ đăng, số like; chữ trên card giữ nguyên', () => {
    const [seg] = speak('Đang trả lời @x\n3 giờ\nMình đồng ý nha.\n12');
    expect(seg!.ttsText).toBe('Mình đồng ý nha.');
    expect(seg!.displayText).toBe('Đang trả lời @x 3 giờ Mình đồng ý nha. 12');
  });

  it('bình luận 2 trang: bỏ metadata ở đầu trang 1 và cuối trang cuối, kể cả khi bị cắt "..."', () => {
    const body = 'Câu chuyện này dài lắm nha cả nhà ơi. '.repeat(10).trim();
    const full = speak(`3 giờ\n${body}\n12`);
    expect(full).toHaveLength(2);
    expect(full.map((s) => s.ttsText).join(' ')).toBe(body);

    const cut = speak(`3 giờ\n${`${body} `.repeat(3)}\n12`);
    expect(cut[0]!.ttsText.startsWith('Câu chuyện')).toBe(true);
    expect(cut[1]!.ttsText.endsWith('...')).toBe(true);
  });

  it('số nằm giữa nội dung vẫn đọc', () => {
    expect(speak('Năm\n2024\nvui quá')[0]!.ttsText).toBe('Năm 2024 vui quá');
  });

  it.each([
    ['lãi 2.5 triệu', 'lãi hai phẩy năm triệu'],
    ['lãi 2,5tr', 'lãi hai phẩy năm triệu'],
    ['giá 1.5k', 'giá một phẩy năm nghìn'],
    ['tăng 3.05%', 'tăng ba phẩy không năm phần trăm'],
    ['giá 1.500.000đ', 'giá 1.500.000đ'],
    ['giá 1.500k', 'giá 1.500k'],
  ])('số thập phân: %s', (raw, spoken) => {
    expect(normalizeVietnameseTtsText(raw).ttsText).toBe(spoken);
  });
});
