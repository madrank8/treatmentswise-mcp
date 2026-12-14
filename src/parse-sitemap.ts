import { reviewPathFromUrl } from "./urls";

/** lastmod values for provider review URLs in the public sitemap. */
export function parseSitemapLastmods(xml: string): Map<string, string> {
  const lastmods = new Map<string, string>();
  const blocks = xml.split(/<url\b/i).slice(1);
  for (const block of blocks) {
    const loc = /<loc>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/loc>/i.exec(block)?.[1]?.trim();
    const lastmod = /<lastmod>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/lastmod>/i
      .exec(block)?.[1]
      ?.trim();
    if (!loc || !lastmod) continue;
    const path = reviewPathFromUrl(loc);
    if (!path) continue;
    lastmods.set(path.review_url, lastmod);
  }
  return lastmods;
}
