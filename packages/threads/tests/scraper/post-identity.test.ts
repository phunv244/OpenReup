import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { BrowserContext, Page, Response as PwResponse, Route } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PostRepository, openDatabase, runMigrations } from '../../src/db/index.js';
import {
  ThreadsScraperService,
  buildRawScrapePayload,
  type BrowserPoolLike,
  type RawMetaPostNode,
} from '../../src/scraper/index.js';

const REQUESTED_URL = 'https://www.threads.com/@dollychan.22/post/DQ3qVX1EoR6';
const REQUESTED_CODE = 'DQ3qVX1EoR6';

const FEED_POST: RawMetaPostNode = {
  pk: '4046148891631764688',
  code: 'DgmzvrCDUTQ',
  user: { username: 'tabico35', full_name: 'Tabico' },
  caption: { text: 'Bài khác trên feed, không phải bài được yêu cầu' },
  taken_at: 1732500000,
  media_type: 19,
  like_count: 10,
  text_post_app_info: { direct_reply_count: 0 },
};

const REQUESTED_POST: RawMetaPostNode = {
  pk: '5000',
  code: REQUESTED_CODE,
  user: { username: 'dollychan.22' },
  caption: { text: 'Bài đúng được yêu cầu' },
  taken_at: 1732500000,
  media_type: 19,
  like_count: 5,
  text_post_app_info: { direct_reply_count: 0 },
};

function ssrHtml(nodes: RawMetaPostNode[]): string {
  const payload = {
    data: { data: { edges: nodes.map((post) => ({ node: { thread_items: [{ post }] } })) } },
  };
  return `<!doctype html><html><body><script type="application/json" data-sjs>${JSON.stringify(
    payload,
  )}</script></body></html>`;
}

/** Trình duyệt giả: trả về `finalUrl` và các bài GraphQL chặn được, không dùng mạng thật. */
function mockPool(opts: { finalUrl: string; graphqlPosts: RawMetaPostNode[] }): BrowserPoolLike {
  return {
    acquireContext: () => {
      let listener: ((res: PwResponse) => void) | undefined;
      const page = {
        on: (event: string, cb: (res: PwResponse) => void) => {
          if (event === 'response') listener = cb;
        },
        goto: () => {
          listener?.({
            url: () => 'https://www.threads.net/api/graphql',
            status: () => 200,
            json: () =>
              Promise.resolve({
                data: {
                  data: {
                    edges: opts.graphqlPosts.map((post) => ({
                      node: { thread_items: [{ post }] },
                    })),
                  },
                },
              }),
          } as unknown as PwResponse);
          return Promise.resolve({ status: () => 200 });
        },
        waitForLoadState: () => Promise.resolve(undefined),
        url: () => opts.finalUrl,
        content: () => Promise.resolve('<html><body>Home feed</body></html>'),
        close: () => Promise.resolve(undefined),
      } as unknown as Page;
      return Promise.resolve({
        route: (_p: string, _h: (route: Route) => Promise<void>) => Promise.resolve(),
        newPage: () => Promise.resolve(page),
        close: () => Promise.resolve(undefined),
      } as unknown as BrowserContext);
    },
    close: () => Promise.resolve(undefined),
  };
}

describe('Đối chiếu bài thu được với URL yêu cầu (hồi quy: threads_scrape_post trả bài khác)', () => {
  let server: Server;
  let baseUrl: string;
  let cacheDir: string;
  const routes = new Map<string, { status: number; headers?: Record<string, string>; body?: string }>();

  beforeAll(async () => {
    server = createServer((req, res) => {
      const r = routes.get(req.url ?? '/');
      res.writeHead(r?.status ?? 404, r?.headers ?? { 'content-type': 'text/html' });
      res.end(r?.body ?? 'Not Found');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('bind failed');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  beforeEach(async () => {
    cacheDir = await mkdtemp(path.join(os.tmpdir(), 'vt-identity-'));
    routes.clear();
  });
  afterEach(async () => {
    await rm(cacheDir, { recursive: true, force: true });
  });

  const routedFetch = (input: string | URL, init?: RequestInit): Promise<Response> => {
    const parsed = new URL(typeof input === 'string' ? input : input.toString());
    return fetch(`${baseUrl}${parsed.pathname}${parsed.search}`, init);
  };

  function setup(pool?: BrowserPoolLike, tier2 = true) {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const repo = new PostRepository(db);
    const service = new ThreadsScraperService(
      {
        cacheDir,
        postRepository: repo,
        fetchFn: routedFetch,
        allowLocalTestHosts: true,
        enableTier2Fallback: tier2,
      },
      pool ? { browserPool: pool } : undefined,
    );
    const count = () => (db.prepare('SELECT COUNT(*) AS n FROM posts').get() as { n: number }).n;
    return { db, repo, service, count };
  }

  it('buildRawScrapePayload: có shortcode đích mà không khớp => null, không lấy bài đầu tiên', () => {
    expect(buildRawScrapePayload([FEED_POST], REQUESTED_CODE)).toBeNull();
    expect(buildRawScrapePayload([FEED_POST, REQUESTED_POST], REQUESTED_CODE)?.rootPost.code).toBe(
      REQUESTED_CODE,
    );
  });

  it('Tier 2: chỉ thấy bài khác (shortcode không khớp) => ERR_POST_UNAVAILABLE, không ghi cache', async () => {
    routes.set('/@dollychan.22/post/DQ3qVX1EoR6', { status: 200, body: '<html>shell</html>' });
    const { service, count, db } = setup(
      mockPool({ finalUrl: REQUESTED_URL, graphqlPosts: [FEED_POST] }),
    );
    await expect(service.scrapePost(REQUESTED_URL)).rejects.toMatchObject({
      code: 'ERR_POST_UNAVAILABLE',
    });
    expect(count()).toBe(0);
    db.close();
  });

  it('Tier 2: bị đẩy về Home (login wall) dù feed có bài khác => ERR_LOGIN_WALL, không ghi cache', async () => {
    routes.set('/@dollychan.22/post/DQ3qVX1EoR6', { status: 200, body: '<html>shell</html>' });
    const { service, count, db } = setup(
      mockPool({ finalUrl: 'https://www.threads.com/', graphqlPosts: [FEED_POST] }),
    );
    await expect(service.scrapePost(REQUESTED_URL)).rejects.toMatchObject({
      code: 'ERR_LOGIN_WALL',
    });
    expect(count()).toBe(0);
    db.close();
  });

  it('Tier 1: 302 về Home hoặc /login => ERR_LOGIN_WALL', async () => {
    const { service, count, db } = setup(undefined, false);
    routes.set('/@u/post/HOME_REDIRECT', { status: 302, headers: { location: 'https://www.threads.com/' } });
    routes.set('/@u/post/LOGIN_REDIRECT', { status: 302, headers: { location: '/login' } });
    await expect(service.scrapePost('https://www.threads.net/@u/post/HOME_REDIRECT')).rejects.toMatchObject({
      code: 'ERR_LOGIN_WALL',
    });
    await expect(service.scrapePost('https://www.threads.net/@u/post/LOGIN_REDIRECT')).rejects.toMatchObject({
      code: 'ERR_LOGIN_WALL',
    });
    expect(count()).toBe(0);
    db.close();
  });

  it('Tier 1: HTML SSR chỉ chứa bài khác => không trả bài khác, không ghi cache', async () => {
    routes.set('/@dollychan.22/post/DQ3qVX1EoR6', { status: 200, body: ssrHtml([FEED_POST]) });
    const { service, count, db } = setup(undefined, false);
    await expect(service.scrapePost(REQUESTED_URL)).rejects.toBeInstanceOf(Error);
    expect(count()).toBe(0);
    db.close();
  });

  it('khớp shortcode: Tier 2 vẫn ok và ghi cache; đọc lại từ cache vẫn đúng bài', async () => {
    routes.set('/@dollychan.22/post/DQ3qVX1EoR6', { status: 200, body: '<html>shell</html>' });
    const { service, count, db } = setup(
      mockPool({ finalUrl: REQUESTED_URL, graphqlPosts: [FEED_POST, REQUESTED_POST] }),
    );
    const first = await service.scrapePost(REQUESTED_URL);
    expect(first.source).toBe('tier2_playwright');
    expect(first.post.shortcode).toBe(REQUESTED_CODE);
    expect(first.post.authorHandle).toBe('dollychan.22');
    expect(count()).toBe(1);
    const second = await service.scrapePost(REQUESTED_URL);
    expect(second.source).toBe('cache');
    expect(second.post.shortcode).toBe(REQUESTED_CODE);
    db.close();
  });

  it('handle trong URL lệch tác giả thật (shortcode khớp): cảnh báo, sourceUrl dùng tác giả thật', async () => {
    routes.set('/@wrong_handle/post/DQ3qVX1EoR6', { status: 200, body: ssrHtml([REQUESTED_POST]) });
    const { service, db } = setup(undefined, false);
    const res = await service.scrapePost('https://www.threads.net/@wrong_handle/post/DQ3qVX1EoR6');
    expect(res.post.authorHandle).toBe('dollychan.22');
    expect(res.post.sourceUrl).toBe('https://www.threads.net/@dollychan.22/post/DQ3qVX1EoR6');
    expect(res.warnings.some((w) => w.includes('khác tác giả thật'))).toBe(true);
    db.close();
  });

  it('cache cũ sai (sourceUrl trỏ bài khác) bị xóa và cào lại, không trả về', async () => {
    routes.set('/@tabico35/post/DgmzvrCDUTQ', { status: 200, body: ssrHtml([FEED_POST]) });
    const { service, db, repo } = setup(undefined, false);
    const good = await service.scrapePost('https://www.threads.net/@tabico35/post/DgmzvrCDUTQ');
    // Giả lập dữ liệu hỏng từ lỗi cũ: shortcode Dgmz nhưng sourceUrl trỏ sang bài DQ3q.
    db.prepare('UPDATE posts SET source_url = ? WHERE shortcode = ?').run(
      'https://www.threads.net/@dollychan.22/post/DQ3qVX1EoR6',
      'DgmzvrCDUTQ',
    );
    const res = await service.scrapePost('https://www.threads.net/@tabico35/post/DgmzvrCDUTQ');
    expect(res.source).toBe('tier1_ssr');
    expect(res.warnings.some((w) => w.includes('Đã xóa cache sai'))).toBe(true);
    expect(repo.findByShortcode('DgmzvrCDUTQ')?.sourceUrl).toBe(good.post.sourceUrl);
    db.close();
  });
});
