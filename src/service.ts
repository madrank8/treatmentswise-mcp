import { CATEGORIES, findCategory, type Category } from "./categories";
import {
  DIRECTORY_TTL_MS,
  DISCLAIMER,
  METHODOLOGY_TTL_MS,
  METHODOLOGY_URL,
  REVIEW_TTL_MS,
  REVIEWS_INDEX,
  SITEMAP_TTL_MS,
  SITEMAP_URL,
} from "./constants";
import {
  DATA_VERSION,
  SOURCE_TYPE_DIRECTORY,
  SOURCE_TYPE_REVIEW,
  SOURCE_TYPE_SITE_PAGE,
  attributionFor,
  enrichReview,
  redactContacts,
  type Attribution,
  type EnrichedReview,
} from "./enrich";
import { getCashPrices, type CashPrices } from "./cash-prices";
import { providerSlugForReview } from "./providers";
import { parseDirectory } from "./parse-directory";
import { parseMethodology, type MethodologyPage } from "./parse-methodology";
import { parseReviewHtml } from "./parse-review";
import { parseSitemapLastmods } from "./parse-sitemap";
import type { CatalogEntry, ProviderReview, ToolError } from "./types";
import { Upstream, UpstreamError } from "./upstream";
import { reviewPathFromUrl } from "./urls";

export type Ok<T> = { ok: true; data: T };
export type Err = { ok: false; error: ToolError };
export type Result<T> = Ok<T> | Err;

export interface CategorySummary {
  name: string;
  slug: string;
  description: string;
  hub_url: string;
  reviews_url: string;
  review_count: number;
}

export interface CategoryList {
  disclaimer: string;
  attribution: Attribution;
  source_type: typeof SOURCE_TYPE_DIRECTORY;
  data_version: string;
  canonical_url: string;
  review_url: null;
  site: string;
  categories: CategorySummary[];
}

export interface ProviderList {
  disclaimer: string;
  attribution: Attribution;
  source_type: typeof SOURCE_TYPE_DIRECTORY;
  data_version: string;
  canonical_url: string;
  review_url: null;
  query: string | null;
  category: string | null;
  /** Always alphabetical by provider name. This list is not a ranking. */
  sort: "provider_name";
  count: number;
  providers: SearchHit[];
}

export interface SearchHit {
  source_type: typeof SOURCE_TYPE_REVIEW;
  provider_name: string;
  program: string | null;
  slug: string;
  /** Canonical provider slug, the same value as provider_slug on cash-price rows. */
  provider_slug: string | null;
  category: Pick<Category, "slug" | "name" | "hub_url" | "reviews_url">;
  review_url: string;
  sitemap_lastmod: string | null;
}

export interface SearchResult {
  disclaimer: string;
  attribution: Attribution;
  source_type: typeof SOURCE_TYPE_DIRECTORY;
  data_version: string;
  canonical_url: string;
  review_url: null;
  query: string;
  category: string | null;
  match_count: number;
  results: SearchHit[];
}

export interface Comparison {
  disclaimer: string;
  attribution: Attribution;
  data_version: string;
  canonical_url: string;
  review_url: null;
  reviews: EnrichedReview[];
}

function failure(
  error: string,
  message: string,
  extra?: Pick<ToolError, "matches" | "canonical_url" | "review_url">,
): Err {
  return {
    ok: false,
    error: {
      disclaimer: DISCLAIMER,
      attribution: attributionFor(extra?.review_url ?? extra?.canonical_url ?? null),
      data_version: DATA_VERSION,
      canonical_url: extra?.canonical_url ?? null,
      review_url: extra?.review_url ?? null,
      error,
      message,
      ...(extra?.matches ? { matches: extra.matches } : {}),
    },
  };
}

function categoryRef(category: Category) {
  return {
    slug: category.slug,
    name: category.name,
    hub_url: category.hub_url,
    reviews_url: category.reviews_url,
  };
}

function matchesQuery(entry: CatalogEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  const name = entry.provider_name.toLowerCase();
  const slug = entry.slug.toLowerCase();
  const program = (entry.program ?? "").toLowerCase();
  const blob = entry.search_text.toLowerCase();
  if (name === q || slug === q) return true;
  if (name.includes(q) || slug.includes(q) || program.includes(q)) return true;
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1) {
    return words.every(
      (word) => blob.includes(word) || name.includes(word) || slug.includes(word) || program.includes(word),
    );
  }
  return q.length >= 3 && blob.includes(q);
}

function score(entry: CatalogEntry, query: string): number {
  const q = query.trim().toLowerCase();
  const name = entry.provider_name.toLowerCase();
  const slug = entry.slug.toLowerCase();
  if (name === q || slug === q) return 100;
  if (name.startsWith(q) || slug.startsWith(q)) return 80;
  if (name.includes(q) || slug.includes(q)) return 60;
  if ((entry.program ?? "").toLowerCase().includes(q)) return 40;
  return 20;
}

interface Resolved {
  entry: CatalogEntry;
}

export class TreatmentsWise {
  constructor(
    private readonly upstream = new Upstream(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async listCategories(): Promise<Result<CategoryList>> {
    const catalog = await this.catalog();
    return {
      ok: true,
      data: {
        disclaimer: DISCLAIMER,
        attribution: attributionFor(REVIEWS_INDEX),
        source_type: SOURCE_TYPE_DIRECTORY,
        data_version: DATA_VERSION,
        canonical_url: REVIEWS_INDEX,
        review_url: null,
        site: "https://treatmentswise.com",
        categories: CATEGORIES.map((category) => ({
          name: category.name,
          slug: category.slug,
          description: category.description,
          hub_url: category.hub_url,
          reviews_url: category.reviews_url,
          review_count: catalog.filter((entry) => entry.category.slug === category.slug).length,
        })),
      },
    };
  }

  async searchProviders(query: string, categoryInput?: string): Promise<Result<SearchResult>> {
    const category = categoryInput ? findCategory(categoryInput) : undefined;
    if (categoryInput && !category) {
      return failure(
        "unknown_category",
        `No TreatmentsWise category matches "${categoryInput}". Use list_categories for the published hubs.`,
        { canonical_url: REVIEWS_INDEX, review_url: null },
      );
    }
    const catalog = await this.catalog();
    const pool = category
      ? catalog.filter((entry) => entry.category.slug === category.slug)
      : catalog;
    const results = pool
      .filter((entry) => matchesQuery(entry, query))
      .sort((a, b) => score(b, query) - score(a, query) || a.provider_name.localeCompare(b.provider_name))
      .slice(0, 25)
      .map((entry) => this.toHit(entry));
    return {
      ok: true,
      data: {
        disclaimer: DISCLAIMER,
        attribution: attributionFor(category?.reviews_url ?? REVIEWS_INDEX),
        source_type: SOURCE_TYPE_DIRECTORY,
        data_version: DATA_VERSION,
        canonical_url: category?.reviews_url ?? REVIEWS_INDEX,
        review_url: null,
        query,
        category: category?.name ?? null,
        match_count: results.length,
        results,
      },
    };
  }

  /** Directory listing for the REST API: optional name/keyword filter, optional category, alphabetical. */
  async listProviders(query?: string, categoryInput?: string): Promise<Result<ProviderList>> {
    const category = categoryInput ? findCategory(categoryInput) : undefined;
    if (categoryInput && !category) {
      return failure(
        "unknown_category",
        "No TreatmentsWise category matches \"" + categoryInput + "\". Use the categories endpoint for the published hubs.",
        { canonical_url: REVIEWS_INDEX, review_url: null },
      );
    }
    const catalog = await this.catalog();
    const q = query?.trim() ?? "";
    const providers = catalog
      .filter((entry) => !category || entry.category.slug === category.slug)
      .filter((entry) => q.length === 0 || matchesQuery(entry, q))
      .sort(
        (a, b) =>
          a.provider_name.localeCompare(b.provider_name) || a.category.slug.localeCompare(b.category.slug),
      )
      .map((entry) => this.toHit(entry));
    return {
      ok: true,
      data: {
        disclaimer: DISCLAIMER,
        attribution: attributionFor(category?.reviews_url ?? REVIEWS_INDEX),
        source_type: SOURCE_TYPE_DIRECTORY,
        data_version: DATA_VERSION,
        canonical_url: category?.reviews_url ?? REVIEWS_INDEX,
        review_url: null,
        query: q.length > 0 ? q : null,
        category: category?.name ?? null,
        sort: "provider_name",
        count: providers.length,
        providers,
      },
    };
  }

  async getProviderReview(input: {
    slug?: string;
    url?: string;
    category?: string;
  }): Promise<Result<EnrichedReview>> {
    if (!input.slug && !input.url) {
      return failure("missing_input", "Provide a provider slug or a TreatmentsWise review URL.");
    }
    const resolved = await this.resolve(input.slug ?? input.url ?? "", input.category, input.url);
    if (!resolved.ok) return resolved;
    return this.loadReview(resolved.data.entry);
  }

  async compareProviders(slugs: string[]): Promise<Result<Comparison>> {
    const resolved: CatalogEntry[] = [];
    for (const slug of slugs) {
      const match = await this.resolve(slug);
      if (!match.ok) return match;
      resolved.push(match.data.entry);
    }
    const loaded = await Promise.all(resolved.map((entry) => this.loadReview(entry)));
    const failed = loaded.find((item) => !item.ok);
    if (failed && !failed.ok) return failed;
    return {
      ok: true,
      data: {
        disclaimer: DISCLAIMER,
        attribution: attributionFor(REVIEWS_INDEX),
        data_version: DATA_VERSION,
        canonical_url: REVIEWS_INDEX,
        review_url: null,
        reviews: loaded.flatMap((item) => (item.ok ? [item.data] : [])),
      },
    };
  }

  /** Approved-facts price rows from the bundled Cash-Price Index snapshot. No upstream fetch. */
  async getCashPrices(input: {
    provider?: string;
    area?: string;
    limit?: number;
    offset?: number;
  }): Promise<Result<CashPrices>> {
    return getCashPrices(input, this.now());
  }

  async getMethodology(): Promise<Result<MethodologyPage>> {
    const html = await this.upstream.getText(METHODOLOGY_URL, METHODOLOGY_TTL_MS);
    const page = parseMethodology(html);
    return {
      ok: true,
      data: redactContacts({
        ...page,
        attribution: attributionFor(METHODOLOGY_URL),
        source_type: SOURCE_TYPE_SITE_PAGE,
        data_version: DATA_VERSION,
      }),
    };
  }

  private async catalog(): Promise<CatalogEntry[]> {
    const [directory, sitemap] = await Promise.all([
      this.upstream.getText(REVIEWS_INDEX, DIRECTORY_TTL_MS),
      this.upstream.getText(SITEMAP_URL, SITEMAP_TTL_MS).catch((error: unknown) => {
        if (error instanceof UpstreamError) return "";
        throw error;
      }),
    ]);
    const entries = parseDirectory(directory);
    if (entries.length === 0) {
      throw new UpstreamError(
        "The TreatmentsWise reviews directory did not list any providers.",
        200,
        REVIEWS_INDEX,
      );
    }
    const lastmods = sitemap ? parseSitemapLastmods(sitemap) : new Map<string, string>();
    for (const entry of entries) {
      entry.sitemap_lastmod = lastmods.get(entry.review_url) ?? null;
    }
    return entries;
  }

  private async resolve(
    raw: string,
    categoryInput?: string,
    explicitUrl?: string,
  ): Promise<Result<Resolved>> {
    const catalog = await this.catalog();
    const urlCandidate = explicitUrl ?? (/^https?:\/\//i.test(raw) ? raw : null);
    if (urlCandidate) {
      const path = reviewPathFromUrl(urlCandidate);
      if (!path) {
        return failure(
          "invalid_url",
          "The URL must be a TreatmentsWise provider review, such as https://treatmentswise.com/ed-treatments/reviews/rugiet/.",
        );
      }
      const known = catalog.find((entry) => entry.review_url === path.review_url);
      return {
        ok: true,
        data: {
          entry: known ?? {
            provider_name: path.slug,
            program: null,
            slug: path.slug,
            category: path.category,
            review_url: path.review_url,
            search_text: path.slug,
            sitemap_lastmod: null,
          },
        },
      };
    }

    const cleaned = raw.trim().replace(/^\/+|\/+$/g, "");
    const parts = cleaned.split("/").filter(Boolean);
    let provider = cleaned;
    let categoryHint = categoryInput;
    if (parts.length === 2) {
      categoryHint = categoryHint ?? parts[0];
      provider = parts[1];
    } else if (parts.length === 3 && parts[1] === "reviews") {
      categoryHint = categoryHint ?? parts[0];
      provider = parts[2];
    } else if (parts.length > 1) {
      return failure(
        "invalid_slug",
        'Pass a provider slug such as "rugiet", a category/slug such as "hair-loss-treatments/ro", or a full review URL.',
      );
    }

    const category = categoryHint ? findCategory(categoryHint) : undefined;
    if (categoryHint && !category) {
      return failure(
        "unknown_category",
        `No TreatmentsWise category matches "${categoryHint}".`,
        { canonical_url: REVIEWS_INDEX, review_url: null },
      );
    }

    const needle = provider.trim().toLowerCase();
    let matches = catalog.filter((entry) => {
      const name = entry.provider_name.toLowerCase();
      return entry.slug === needle || name === needle;
    });
    if (category) {
      matches = matches.filter((entry) => entry.category.slug === category.slug);
    }
    if (matches.length === 1) return { ok: true, data: { entry: matches[0] } };
    if (matches.length === 0) {
      return failure(
        "not_found",
        `No published TreatmentsWise review matches "${raw}". Search providers or pass the review URL.`,
        { canonical_url: REVIEWS_INDEX, review_url: null },
      );
    }
    return failure(
      "ambiguous_provider",
      `“${provider}” matches more than one published review. Pass category or the review URL.`,
      {
        canonical_url: REVIEWS_INDEX,
        review_url: null,
        matches: matches.map((entry) => ({
          provider_name: entry.provider_name,
          category: entry.category.name,
          review_url: entry.review_url,
        })),
      },
    );
  }

  private async loadReview(entry: CatalogEntry): Promise<Result<EnrichedReview>> {
    let html: string;
    try {
      html = await this.upstream.getText(entry.review_url, REVIEW_TTL_MS);
    } catch (error) {
      if (error instanceof UpstreamError && error.status === 404) {
        return failure("not_found", `No published review was found at ${entry.review_url}.`, {
          review_url: entry.review_url,
          canonical_url: entry.review_url,
        });
      }
      throw error;
    }
    const review = parseReviewHtml(html, entry.review_url);
    if (!review) {
      return failure(
        "unreadable_review",
        `The page at ${entry.review_url} did not include a provider review article.`,
        { review_url: entry.review_url, canonical_url: entry.review_url },
      );
    }
    review.provider_name = entry.provider_name || review.provider_name;
    if (!review.program && entry.program) review.program = entry.program;
    review.sitemap_lastmod = entry.sitemap_lastmod;
    return {
      ok: true,
      data: {
        ...enrichReview(review, this.now()),
        provider_slug: providerSlugForReview(entry.category.slug, entry.slug, entry.provider_name),
      },
    };
  }

  private toHit(entry: CatalogEntry): SearchHit {
    return {
      source_type: SOURCE_TYPE_REVIEW,
      provider_name: entry.provider_name,
      program: entry.program,
      slug: entry.slug,
      provider_slug: providerSlugForReview(entry.category.slug, entry.slug, entry.provider_name),
      category: categoryRef(entry.category),
      review_url: entry.review_url,
      sitemap_lastmod: entry.sitemap_lastmod,
    };
  }
}
