import { describe, expect, it } from 'vitest';
import { fullscreenMediaBox } from '../src/remotion/components/ThreadsCard.js';
import { CANVAS_HEIGHT, CANVAS_WIDTH, HOOK_BANNER_MAX_BOTTOM, SAFE_ZONES } from '../src/remotion/constants.js';

describe('M-04: ảnh toàn màn hình không đè banner tiêu đề', () => {
  it.each([1 / 5, 1 / 3, 9 / 16, 1, 16 / 9])('tỉ lệ %f nằm giữa banner và vùng an toàn dưới', (ratio) => {
    const { height, centerY, width } = fullscreenMediaBox(ratio, CANVAS_WIDTH * 0.75);
    expect(centerY - height / 2).toBeGreaterThan(HOOK_BANNER_MAX_BOTTOM);
    expect(centerY + height / 2).toBeLessThanOrEqual(CANVAS_HEIGHT - SAFE_ZONES.bottom);
    expect(width / height).toBeCloseTo(ratio);
  });

  it('ảnh vuông/ngang giữ nguyên vị trí giữa khung', () => {
    expect(fullscreenMediaBox(1, CANVAS_WIDTH * 0.75).centerY).toBe(CANVAS_HEIGHT / 2);
  });
});
