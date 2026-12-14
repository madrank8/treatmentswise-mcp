import { categoryBySlug, type Category } from "./categories";
import { ORIGIN } from "./constants";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface ReviewPath {
  category: Category;
  slug: string;
  review_url: string;
}

export function reviewPathFromUrl(input: string): ReviewPath | null {
  let url: URL;
  try {
    url = new URL(input, ORIGIN);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== "treatmentswise.com") {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 3 || parts[1] !== "reviews") return null;
  const category = categoryBySlug(parts[0]);
  if (!category || !SLUG.test(parts[2])) return null;
  return {
    category,
    slug: parts[2],
    review_url: `${ORIGIN}/${category.slug}/reviews/${parts[2]}/`,
  };
}

export function absoluteSiteUrl(href: string): string | null {
  try {
    const url = new URL(href, ORIGIN);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.href;
  } catch {
    return null;
  }
}
