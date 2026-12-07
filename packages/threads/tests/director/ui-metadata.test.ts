import { describe, expect, it } from 'vitest';
import { buildCommentSegments } from '../../src/director/ai-director.js';
import { normalizeVietnameseTtsText } from '../../src/director/tts-normalizer.js';
import { makePostWithComments } from '../helpers-comments.js';

const speak = (text: string, likes = 1000) => {
  const post = makePostWithComments(1);
  return buildCommentSegments(post, { ...post.topReplies[0]!, text, likes }, 1);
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
    ['Đang trả lời @abc 500k', 'năm trăm nghìn'],
    ['Đang trả lời @abc\n500k', 'năm trăm nghìn'],
    ['Đang trả lời @abc\n3 giờ\n500k', 'năm trăm nghìn'],
    ['Lương mình có\n500k', 'Lương mình có năm trăm nghìn'],
    ['Mình sinh năm\n1998', 'Mình sinh năm 1998'],
    ['Bao nhiêu tuổi?\n25', 'Bao nhiêu tuổi? 25'],
    ['Đáp án là\n12', 'Đáp án là 12'],
    ['3 giờ\nsáng rồi mà vẫn chưa ngủ', '3 giờ sáng rồi mà vẫn chưa ngủ'],
    ['3 giờ\n500k', '3 giờ năm trăm nghìn'],
  ])('không mất số trong lời đọc: %j', (text, spoken) => {
    expect(speak(text).map((s) => s.ttsText).join(' ')).toBe(spoken);
  });

  it.each([
    ['Đang trả lời @x\n3 giờ\nMình đồng ý nha.\n12', 1000],
    ['3 giờ\nMình đồng ý nha.\n12\n3', 1000],
    ['Mình đồng ý nha.\n12', 12],
    ['Mình đồng ý nha.\n12\n3', 12],
    ['Mình đồng ý nha.\n1,2K', 1234],
    ['Mình đồng ý nha.\n1.234', 1234],
    ['Đang trả lời @x\nMình đồng ý nha.\n12', 12],
  ])('vẫn bỏ giờ/số like khi có bằng chứng: %j (%i like)', (text, likes) => {
    expect(speak(text, likes)[0]!.ttsText).toBe('Mình đồng ý nha.');
  });

  it('số cuối không khớp lượt thích được đọc; chỉ bỏ từ dòng khớp trở đi', () => {
    expect(speak('Mình đồng ý nha.\n1,2K', 5000)[0]!.ttsText).toBe('Mình đồng ý nha. một phẩy hai nghìn');
    expect(speak('Giá là\n500k\n12', 12)[0]!.ttsText).toBe('Giá là năm trăm nghìn');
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
