/** Lấy RSS, khớp tin theo chủ đề (config), kiểm ≥2 nguồn độc lập mỗi chủ đề. */
const UA = "Mozilla/5.0 (compatible; OpenReupNewsSampler/0.1)";

const decode = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#8211;/g, "–").replace(/\s+/g, " ").trim();
const tag = (item, name) => { const m = item.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)); return m ? decode(m[1]) : ""; };

export function parseRss(xml, feed) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => ({
    feedId: feed.id, outlet: feed.outlet, lang: feed.lang,
    title: tag(m[1], "title"), description: tag(m[1], "description").slice(0, 400),
    url: tag(m[1], "link").replace(/\?.*$/, ""), pubDate: tag(m[1], "pubDate"),
  })).filter((i) => i.title && i.url);
}

export async function fetchFeeds(feeds, { timeoutMs = 20000 } = {}) {
  const results = await Promise.allSettled(feeds.map(async (f) => {
    const res = await fetch(f.url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`${f.id} HTTP ${res.status}`);
    return parseRss(await res.text(), f);
  }));
  const items = [], errors = [];
  results.forEach((r, i) => (r.status === "fulfilled" ? items.push(...r.value) : errors.push(`${feeds[i].id}: ${r.reason.message}`)));
  return { items, errors };
}

/** Gom tin theo chủ đề. Ném lỗi nếu chủ đề có < minOutlets nguồn khác nhau. */
export function matchTopics(items, topics, { minOutlets = 2, maxPerTopic = 8 } = {}) {
  return topics.map((t) => {
    const any = t.match.map((r) => new RegExp(r, "i"));
    const must = (t.mustMatch ?? []).map((r) => new RegExp(r, "i"));
    const hits = items.filter((i) => {
      const text = `${i.title} ${i.description}`;
      return any.some((r) => r.test(text)) && must.every((r) => r.test(text));
    }).slice(0, maxPerTopic);
    const outlets = [...new Set(hits.map((h) => h.outlet))];
    if (outlets.length < minOutlets) throw new Error(`Chủ đề "${t.id}" chỉ có ${outlets.length} nguồn (${outlets.join(", ")}), cần ≥${minOutlets}`);
    return { topicId: t.id, outlets, items: hits };
  });
}
