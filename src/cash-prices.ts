import snapshotJson from "../data/cash-prices.v0.5.json";
import { DISCLAIMER, ORIGIN } from "./constants";
import { attributionFor, freshness, type Attribution } from "./enrich";
import type { Result } from "./service";

export const CASH_PRICE_DATA_VERSION = "cpi-v0.5-mcp1";
export const SOURCE_TYPE_DATASET = "cash_price_index_dataset";
export const CASH_PRICE_CREDIT_REQUEST = "Attribution required under CC BY 4.0: use dataset_attribution or citation.";
export const CASH_PRICE_LICENSE = "CC BY 4.0";
export const CASH_PRICE_LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";
export const CASH_PRICE_LICENSE_SCOPE =
  "CC BY 4.0 applies to the dataset rows served by get_cash_prices and /api/v1/cash-prices (US Online Telehealth Cash-Price Index v0.5) and requires attribution: use dataset_attribution or citation. It does not apply to the review-page tools and endpoints.";
export const SUPPORTED_AREA = "Weight Loss";
export const DEFAULT_LIMIT = 25;
export const MAX_LIMIT = 200;

/** One dataset row, exactly as in the CSV (all strings; an empty string means not published). */
export type CashPriceRowData = Record<string, string>;

export interface CashPriceSnapshot {
  dataset: string;
  dataset_version: string;
  data_version: string;
  source_type: string;
  dataset_note: string;
  license: string;
  license_url: string;
  dataset_attribution: string;
  citation: string;
  changes_note: string;
  price_disclaimer: string;
  withheld: {
    count: number;
    retired_record_ids: string[];
    held_pending_recheck_record_ids: string[];
    held_pending_recheck: Array<{ record_id: string; reason: string }>;
  };
  row_notes: Array<{ record_id: string; note: string }>;
  provider_notes: Array<{ provider: string; note: string }>;
  field_notes: Record<string, unknown>;
  snapshot_qa_status: string;
  treatment_areas: string[];
  row_count: number;
  provider_count: number;
  source_row_count: number;
  columns: string[];
  rows: CashPriceRowData[];
}

export const snapshot = snapshotJson as unknown as CashPriceSnapshot;

export type CashPriceRow = { [column: string]: string | boolean | null; stale: boolean | null };

export interface CashPrices {
  disclaimer: string;
  attribution: Attribution;
  price_disclaimer: string;
  license: string;
  license_url: string;
  license_scope: string;
  dataset_attribution: string;
  citation: string;
  changes_note: string;
  source_type: typeof SOURCE_TYPE_DATASET;
  data_version: string;
  dataset_note: string;
  dataset: {
    name: string;
    version: string;
    treatment_areas: string[];
    rows_in_snapshot: number;
    rows_in_source_dataset: number;
    withheld: CashPriceSnapshot["withheld"];
  };
  provider_notes: Array<{ provider: string; note: string }>;
  row_notes: Array<{ record_id: string; note: string }>;
  field_notes: Record<string, unknown>;
  canonical_url: string;
  review_url: null;
  filters: { provider: string | null; area: string };
  sort: "provider, plan, record_id";
  total_matches: number;
  offset: number;
  limit: number;
  returned: number;
  next_offset: number | null;
  newest_last_checked_date: string | null;
  oldest_last_checked_date: string | null;
  stale_rows_in_matches: number;
  available_providers: Array<{ provider: string; rows: number }>;
  rows: CashPriceRow[];
}

function failure(error: string, message: string): Result<never> {
  return {
    ok: false,
    error: {
      disclaimer: DISCLAIMER,
      attribution: attributionFor(ORIGIN + "/"),
      data_version: CASH_PRICE_DATA_VERSION,
      canonical_url: ORIGIN + "/",
      review_url: null,
      error,
      message,
    },
  };
}

const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");

export function getCashPrices(
  input: { provider?: string; area?: string; limit?: number; offset?: number },
  now: Date = new Date(),
  data: CashPriceSnapshot = snapshot,
): Result<CashPrices> {
  if (input.area && !["weightloss", "weightlosstreatments"].includes(norm(input.area))) {
    return failure(
      "area_not_available",
      'Only weight-loss cash prices are in the Cash-Price Index snapshot so far. ED and other areas are not available yet.',
    );
  }
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(input.limit ?? DEFAULT_LIMIT)));
  const offset = Math.max(0, Math.floor(input.offset ?? 0));
  const provider = input.provider?.trim() ?? "";

  const counts = new Map<string, number>();
  for (const row of data.rows) counts.set(row.provider, (counts.get(row.provider) ?? 0) + 1);
  const available = [...counts.entries()]
    .sort((a, b) => a[0].toLowerCase().localeCompare(b[0].toLowerCase()))
    .map(([name, rows]) => ({ provider: name, rows }));

  let matches = data.rows;
  if (provider) {
    const p = norm(provider);
    const exact = data.rows.filter((row) => norm(row.provider) === p);
    matches = exact.length > 0 ? exact : data.rows.filter((row) => norm(row.provider).includes(p));
  }
  const page = matches.slice(offset, offset + limit).map((row) => ({
    ...row,
    stale: freshness(row.last_checked_date || null, now).stale,
  }));
  const dates = matches.map((row) => row.last_checked_date).filter(Boolean).sort();
  const next = offset + page.length < matches.length ? offset + page.length : null;
  return {
    ok: true,
    data: {
      disclaimer: DISCLAIMER,
      price_disclaimer: data.price_disclaimer,
      attribution: { ...attributionFor(ORIGIN + "/"), credit_request: CASH_PRICE_CREDIT_REQUEST },
      license: data.license,
      license_url: data.license_url,
      license_scope: CASH_PRICE_LICENSE_SCOPE,
      dataset_attribution: data.dataset_attribution,
      citation: data.citation,
      changes_note: data.changes_note,
      source_type: SOURCE_TYPE_DATASET,
      data_version: data.data_version,
      dataset_note: data.dataset_note,
      dataset: {
        name: data.dataset,
        version: data.dataset_version,
        treatment_areas: data.treatment_areas,
        rows_in_snapshot: data.row_count,
        rows_in_source_dataset: data.source_row_count,
        withheld: data.withheld,
      },
      provider_notes: data.provider_notes.filter((n) => matches.some((row) => row.provider === n.provider)),
      row_notes: data.row_notes.filter((n) => page.some((row) => String((row as Record<string, unknown>).record_id) === n.record_id)),
      field_notes: data.field_notes,
      canonical_url: ORIGIN + "/",
      review_url: null,
      filters: { provider: provider || null, area: SUPPORTED_AREA },
      sort: "provider, plan, record_id",
      total_matches: matches.length,
      offset,
      limit,
      returned: page.length,
      next_offset: next,
      newest_last_checked_date: dates.at(-1) ?? null,
      oldest_last_checked_date: dates[0] ?? null,
      stale_rows_in_matches: matches.filter((row) => freshness(row.last_checked_date || null, now).stale === true).length,
      available_providers: available,
      rows: page,
    },
  };
}
