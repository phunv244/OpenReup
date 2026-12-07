import type { NormalizedThreadsPost } from '../contracts/index.js';
import { ScraperError } from './errors.js';
import type { RawScrapePayload } from './types.js';

/** URL sau điều hướng là trang chủ (Threads đẩy khách chưa đăng nhập về Home). */
export function isHomeRedirectUrl(url: string): boolean {
  try {
    const { pathname } = new URL(url, 'https://www.threads.net');
    return pathname === '' || pathname === '/';
  } catch {
    return false;
  }
}

/** Bài trong cache phải đúng shortcode và sourceUrl phải trỏ đúng bài đó. */
export function cachedPostMatchesShortcode(
  post: Pick<NormalizedThreadsPost, 'shortcode' | 'sourceUrl'>,
  shortcode: string,
): boolean {
  return (
    post.shortcode === shortcode &&
    post.sourceUrl.includes(`/post/${shortcode}`)
  );
}

/**
 * Đối chiếu bài gốc thu được với URL yêu cầu. Sai shortcode => ERR_POST_UNAVAILABLE.
 * Handle lệch (không phân biệt hoa/thường) chỉ trả cảnh báo vì Threads vẫn mở bài với handle sai.
 */
export function assertPayloadMatchesRequest(
  payload: RawScrapePayload,
  expected: { shortcode: string; handle?: string; canonicalUrl: string },
): string[] {
  const actualCode = payload.rootPost.code;
  if (actualCode !== expected.shortcode) {
    throw new ScraperError('ERR_POST_UNAVAILABLE', {
      retryable: false,
      details: {
        canonicalUrl: expected.canonicalUrl,
        expectedShortcode: expected.shortcode,
        actualShortcode: actualCode ?? null,
        actualHandle: payload.rootPost.user?.username ?? null,
      },
    });
  }

  const actualHandle = payload.rootPost.user?.username;
  if (
    expected.handle &&
    actualHandle &&
    actualHandle.toLowerCase() !== expected.handle.toLowerCase()
  ) {
    return [
      `Handle trong URL (@${expected.handle}) khác tác giả thật (@${actualHandle}); dùng tác giả thật`,
    ];
  }
  return [];
}
