/**
 * Threads UI metadata that gets scraped along with a post/comment and must never be spoken:
 * the "Đang trả lời @x" header, a timestamp line ("3 giờ") at the top or right under that header,
 * and bare like counts on the last lines. A text made only of numbers/times is real content.
 */
const REPLY_HEADER = /(Đang trả lời\s+@?[\w.]+)/iu;
const TIMESTAMP_LINE = /^\d+\s*(?:giờ|phút|ngày|tuần|h|m)$/iu;
const COUNT_LINE = /^\d+(?:[.,]\d+)?\s*[KkMm]?$/u;

export interface TextChunk {
  readonly text: string;
  readonly isMetadata: boolean;
}

/** Splits `raw` into chunks that, joined by one space, equal its whitespace-collapsed form. */
export function splitUiMetadata(raw: string): TextChunk[] {
  const parts = raw
    .split('\n')
    .flatMap((line) => line.split(REPLY_HEADER))
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const isHeader = parts.map((part) => REPLY_HEADER.test(part));
  const isMeta = [...isHeader];

  for (let i = 0; i < parts.length; i += 1) {
    if (TIMESTAMP_LINE.test(parts[i]!) && (i === 0 || isMeta[i - 1])) isMeta[i] = true;
  }
  for (let i = parts.length - 1; i >= 0 && (isMeta[i] || COUNT_LINE.test(parts[i]!)); i -= 1) {
    isMeta[i] = true;
  }

  const nothingLeft = !isHeader.includes(true) && !isMeta.includes(false);
  return parts.map((text, i) => ({ text, isMetadata: !nothingLeft && isMeta[i]! }));
}

/**
 * What to speak for each card page. `pages` come from `paginatePostText(raw)`, which merges lines, so
 * metadata has to be located on the original lines; the pages themselves (card text) are not changed.
 */
export function toSpokenPages(raw: string, pages: readonly string[]): string[] {
  const chunks = splitUiMetadata(raw);
  const collapsed = chunks.map((c) => c.text).join(' ');
  let cursor = 0;

  return pages.map((page) => {
    let start = collapsed.indexOf(page, cursor);
    let body = page;
    if (start < 0 && page.endsWith('...')) {
      body = page.slice(0, -3); // last page cut by the page cap
      start = collapsed.indexOf(body, cursor);
    }
    if (start < 0) return page;
    const end = start + body.length;
    cursor = end;

    let offset = 0;
    const spoken: string[] = [];
    for (const chunk of chunks) {
      const from = Math.max(start, offset);
      const to = Math.min(end, offset + chunk.text.length);
      if (!chunk.isMetadata && from < to) spoken.push(collapsed.slice(from, to));
      offset += chunk.text.length + 1;
    }
    const joined = spoken.join(' ');
    return body === page ? joined : `${joined}...`;
  });
}
