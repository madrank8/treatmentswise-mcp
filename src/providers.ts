import crosswalkJson from "../data/provider-crosswalk.json";

/**
 * Canonical provider crosswalk (data/provider-crosswalk.json).
 * Names follow the v2 schema draft: providers.canonical_slug / display_name and
 * provider_aliases.alias / alias_source. Matching uses the same normalization as
 * norm_name(): lowercase, drop everything that is not a letter or digit.
 */
export type AliasSource = "cash_price_index" | "fact_sheet" | "review_page" | "review_slug" | "brand" | "manual";

export interface ProviderAlias {
  alias: string;
  alias_source: AliasSource;
}

export interface ReviewPageRef {
  category: string;
  slug: string;
  review_url: string;
}

export interface CanonicalProvider {
  canonical_slug: string;
  display_name: string;
  aliases: ProviderAlias[];
  review_pages: ReviewPageRef[];
  in_cash_price_snapshot: boolean;
  note?: string;
}

const crosswalk = crosswalkJson as unknown as { description: string; providers: CanonicalProvider[] };

export const CANONICAL_PROVIDERS: CanonicalProvider[] = crosswalk.providers;

export const normName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");

const byKey = new Map<string, CanonicalProvider>();
for (const p of CANONICAL_PROVIDERS) {
  for (const key of [p.canonical_slug, p.display_name, ...p.aliases.map((a) => a.alias)]) {
    const k = normName(key);
    const existing = byKey.get(k);
    if (existing && existing !== p) throw new Error("provider crosswalk alias collision: " + key);
    byKey.set(k, p);
  }
}
const byReview = new Map<string, CanonicalProvider>();
for (const p of CANONICAL_PROVIDERS) {
  for (const page of p.review_pages) byReview.set(page.category + "/" + page.slug, p);
}

/** Resolve any name, canonical slug, alias or review slug to the canonical provider, or null. */
export function resolveProvider(value: string | null | undefined): CanonicalProvider | null {
  if (!value) return null;
  return byKey.get(normName(value)) ?? null;
}

/** Resolve a review page (category slug + review slug) to the canonical provider, or null. */
export function providerForReview(categorySlug: string, reviewSlug: string): CanonicalProvider | null {
  return byReview.get(categorySlug + "/" + reviewSlug) ?? resolveProvider(reviewSlug);
}

export function providerSlugForReview(categorySlug: string, reviewSlug: string, providerName?: string): string | null {
  const p = byReview.get(categorySlug + "/" + reviewSlug) ?? resolveProvider(providerName) ?? resolveProvider(reviewSlug);
  return p ? p.canonical_slug : null;
}

export interface ProviderCrossReference {
  provider_slug: string;
  canonical_slug: string;
  display_name: string;
  /** Distinct alias spellings (names, review names and review slugs). */
  aliases: string[];
  review_pages: ReviewPageRef[];
  in_cash_price_snapshot: boolean;
}

export function crossReference(p: CanonicalProvider): ProviderCrossReference {
  return {
    provider_slug: p.canonical_slug,
    canonical_slug: p.canonical_slug,
    display_name: p.display_name,
    aliases: [...new Set(p.aliases.map((a) => a.alias))],
    review_pages: p.review_pages,
    in_cash_price_snapshot: p.in_cash_price_snapshot,
  };
}
