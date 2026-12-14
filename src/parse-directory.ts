import { parse } from "node-html-parser";
import type { CatalogEntry } from "./types";
import { collapse } from "./text";
import { reviewPathFromUrl } from "./urls";

/** Provider cards from https://treatmentswise.com/reviews/ */
export function parseDirectory(html: string): CatalogEntry[] {
  const root = parse(html);
  const entries: CatalogEntry[] = [];
  for (const card of root.querySelectorAll("article.tw-directory-card")) {
    const anchor = card.querySelector("h3 a");
    const href = anchor?.getAttribute("href");
    if (!href) continue;
    const path = reviewPathFromUrl(href);
    if (!path) continue;
    const name = collapse(anchor?.text ?? "") || path.slug;
    const program =
      card
        .querySelectorAll("p")
        .map((node) => collapse(node.text))
        .find((text, index) => {
          const element = card.querySelectorAll("p")[index];
          const className = element?.getAttribute("class") ?? "";
          return text.length > 0 && !className.includes("tw-directory-category");
        }) ?? null;
    const search = card.getAttribute("data-search") ?? "";
    entries.push({
      provider_name: name,
      program,
      slug: path.slug,
      category: path.category,
      review_url: path.review_url,
      search_text: collapse(`${search} ${name} ${program ?? ""} ${path.slug}`),
      sitemap_lastmod: null,
    });
  }
  return entries;
}
