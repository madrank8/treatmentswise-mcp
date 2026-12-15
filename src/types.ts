import type { Category } from "./categories";
import type { Attribution } from "./enrich";

export interface PriceTable {
  section: string | null;
  columns: string[];
  rows: string[][];
}

export interface FactCheck {
  label: string;
  value: string | null;
  source_url: string | null;
  checked: string | null;
}

export interface SourceLink {
  title: string;
  url: string;
}

export interface ProviderReview {
  disclaimer: string;
  canonical_url: string;
  review_url: string;
  provider_name: string;
  program: string | null;
  title: string | null;
  category: Pick<Category, "slug" | "name" | "hub_url" | "reviews_url">;
  prices: PriceTable[] | null;
  billing_cycle: string | null;
  cancellation: string | null;
  cancellation_terms: string | null;
  refund_policy: string | null;
  last_checked: string | null;
  last_checked_statement: string | null;
  offer_note: string | null;
  program_facts: FactCheck[];
  sources: SourceLink[] | null;
  sitemap_lastmod: string | null;
}

export interface CatalogEntry {
  provider_name: string;
  program: string | null;
  slug: string;
  category: Category;
  review_url: string;
  search_text: string;
  sitemap_lastmod: string | null;
}

export interface ToolError {
  disclaimer: string;
  attribution: Attribution;
  data_version: string;
  canonical_url: string | null;
  review_url: string | null;
  error: string;
  message: string;
  matches?: Array<{
    provider_name: string;
    category: string;
    review_url: string;
  }>;
}
