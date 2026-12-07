/**
 * Threads UI metadata that gets scraped along with a post/comment and must never be spoken:
 * the "Đang trả lời @x" header, a timestamp line ("3 giờ") and the like counts under the text.
 * Numbers and times are often real content, so a line is dropped only on evidence that it is UI.
 */
const REPLY_HEADER = /(Đang trả lời\s+@?[\w.]+)/iu;
const TIMESTAMP_LINE = /^\d+\s*(?:giờ|phút|ngày|tuần|h|m)$/iu;
const COUNT_LINE = /^(\d+)(?:[.,](\d+))?\s*([KkMm])?$/u;
const STARTS_LOWERCASE = /^\p{Ll}/u;

export interface TextChunk {
  readonly text: string;
  readonly isMetadata: boolean;
}

/** Whether a count line shows `likes`; "1,2K" is a rounded form, so it matches within 0.1K. */
function showsLikes(line: string, likes: number): boolean {
  const match = COUNT_LINE.exec(line);
  if (!match || likes <= 0) return false;
  const [, whole, fraction = '', suffix] = match;
  if (!suffix) return Number(`${whole}${fraction}`) === likes;
  const scale = suffix.toLowerCase() === 'k' ? 1_000 : 1_000_000;
  return Math.abs(Number(`${whole}.${fraction}`) * scale - likes) < scale / 10 ** fraction.length;
}

/**
 * Splits `raw` into chunks that, joined by one space, equal its whitespace-collapsed form.
 * `likes` is the like count of this post/comment, used to recognise it under the text.
 */
export function splitUiMetadata(raw: string, likes = 0): TextChunk[] {
  const parts = raw
    .split('\n')
    .flatMap((line) => line.split(REPLY_HEADER))
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const isMeta = parts.map((part) => REPLY_HEADER.test(part));

  // A timestamp is UI right under the header, or on top of a text that does not continue it
  // ("3 giờ" / "sáng rồi" is one sentence). Alone, or followed only by a number, it is content.
  let hasUiTimestamp = false;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const next = parts[i + 1]!;
    const underHeader = i > 0 && isMeta[i - 1];
    const onTop = i === 0 && !STARTS_LOWERCASE.test(next) && !COUNT_LINE.test(next);
    if (TIMESTAMP_LINE.test(parts[i]!) && (underHeader || onTop)) {
      isMeta[i] = true;
      hasUiTimestamp = true;
    }
  }

  // Trailing numbers are the UI footer when the text carries a UI timestamp; otherwise only
  // from the line that shows the like count. They are never dropped if nothing else would be left.
  let footer = parts.length;
  while (footer > 0 && COUNT_LINE.test(parts[footer - 1]!)) footer -= 1;
  if (!hasUiTimestamp) {
    while (footer < parts.length && !showsLikes(parts[footer]!, likes)) footer += 1;
  }
  if (isMeta.slice(0, footer).includes(false)) isMeta.fill(true, footer);

  return parts.map((text, i) => ({ text, isMetadata: isMeta[i]! }));
}

/**
 * What to speak for each card page. `pages` come from `paginatePostText(raw)`, which merges lines, so
 * metadata has to be located on the original lines; the pages themselves (card text) are not changed.
 */
export function toSpokenPages(raw: string, pages: readonly string[], likes = 0): string[] {
  const chunks = splitUiMetadata(raw, likes);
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
