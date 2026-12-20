import snapshotJson from "../data/cash-prices.v0.5.json";
import normalizedJson from "../data/cash-prices.v0.5.normalized.json";
import { crossReference, resolveProvider, type ProviderCrossReference } from "./providers";
import { DISCLAIMER, ORIGIN } from "./constants";
import { attributionFor, freshness, type Attribution } from "./enrich";
import type { Result } from "./service";

export const CASH_PRICE_DATA_VERSION = "cpi-v0.5-mcp2";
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

export type CashPriceRow = { [column: string]: string | boolean | number | null; stale: boolean | null };

/** Normalized fields added to each row (v2 names). The 28 dataset columns are unchanged. */
export interface NormalizedRow {
  provider_slug: string;
  amount_usd: number | null;
  amount_is_from: boolean;
  amount_max_cents: number | null;
  amount_scope: "medication_only" | "membership_only" | "all_in" | "calculated_total" | "fee" | "unknown";
  unit: "per_month" | "per_term" | "one_time" | "per_fill" | "per_dose" | "per_visit" | "per_supply" | "unknown";
  price_phase: string | null;
  is_calculated: boolean;
  amount_source_column: string | null;
  normalization_status: "auto" | "reviewed" | "needs_review" | "not_normalizable";
  normalization_note: string;
  states_served: string;
  states_served_label: string;
  states_served_source_url: string;
  states_served_last_checked: string;
  states_served_flag: string;
  hsa_fsa_eligible: "yes" | "no" | "partial" | "reimbursement_only" | "unknown";
  hsa_fsa_note: string;
  hsa_fsa_scope: string;
  hsa_fsa_source_url: string;
  hsa_fsa_last_checked: string;
  hsa_fsa_flag: string;
  consult_mode: "async" | "video" | "audio" | "phone" | "mixed" | "state_dependent" | "unknown";
  video_visit_required_statement: string;
  consult_mode_source_url: string;
  consult_mode_last_checked: string;
  consult_mode_flag: string;
}

const normalized = normalizedJson as unknown as { data_version: string; rows: Record<string, NormalizedRow> };

export const NORMALIZED_COLUMNS = [
  "provider_slug",
  "amount_usd",
  "amount_is_from",
  "amount_max_cents",
  "amount_scope",
  "unit",
  "price_phase",
  "normalization_status",
  "normalization_note",
  "states_served",
  "states_served_label",
  "states_served_source_url",
  "states_served_last_checked",
  "states_served_stale",
  "states_served_flag",
  "hsa_fsa_eligible",
  "hsa_fsa_note",
  "hsa_fsa_scope",
  "hsa_fsa_source_url",
  "hsa_fsa_last_checked",
  "hsa_fsa_stale",
  "hsa_fsa_flag",
  "consult_mode",
  "video_visit_required_statement",
  "consult_mode_source_url",
  "consult_mode_last_checked",
  "consult_mode_stale",
  "consult_mode_flag",
] as const;

/** Columns computed at request time from the provider-fact dates (F7). */
const PROVIDER_FACT_STALE: Record<string, string> = {
  states_served_stale: "states_served_last_checked",
  hsa_fsa_stale: "hsa_fsa_last_checked",
  consult_mode_stale: "consult_mode_last_checked",
};

export const COMPOUNDED_NOTICE =
  "Rows with medication_class COMPOUNDED are compounded medications. Compounded drugs are not FDA-approved; FDA does not review them for safety, effectiveness or quality, and they are not generic versions of FDA-approved drugs.";

/** Public URL of the field notes (OpenAPI description of the cash-price response). */


export const NORMALIZED_FIELD_NOTES = {
  provider_slug:
    "Canonical provider slug shared by the cash-price rows and the review pages (for example peter-md for both \"Peter MD\" and the review-page name \"PeterMD\"). The provider column is unchanged.",
  amount_usd:
    "Numeric USD amount parsed from the row's own price text (advertised_cash_price, or calculated_total when advertised_cash_price is blank). Null when the text has no single amount: several amounts, tiers, schedules, approximate amounts, or no price. For a range, the low end. For a calculated total, the leading total, never its parts. Nothing is computed or estimated. Served only when normalization_status is auto or reviewed; otherwise null. Not an all-in cost unless amount_scope=all_in; read price_qualifiers.",
  amount_is_from: "True when the amount is a lower bound (\"From\", \"Starting at\", \"As low as\").",
  amount_max_cents: "High end of a range, in US cents. Null when the row is not a range.",
  amount_scope:
    "What the price covers: medication_only, membership_only, all_in, calculated_total (a TreatmentsWise total of membership and medication), fee, or unknown. Derived from price_type, plan_product and the row text.",
  unit: "Billing unit stated in the row text: per_month, per_term, one_time, per_fill, per_dose, per_visit, per_supply, or unknown when the text states none.",
  price_phase:
    "intro when the text or billing_period says first month, or the row is a month 1 total; promo or manufacturer_promo for promotional or manufacturer-offer prices; prepaid for an effective monthly price that needs a prepaid commitment; otherwise null.",
  normalization_status:
    "auto: parsed by fixed rules; reviewed: checked by a reviewer; needs_review: parsed but a unit, split or condition (promo, commitment, first-month total) is unclear; not_normalizable: no usable single price. amount_usd is null unless the status is auto or reviewed.",
  normalization_note: "Short reason for the normalization_status.",
  states_served:
    "Provider-level statement of states served or not served for the weight-loss program, as recorded by TreatmentsWise. It may include a TreatmentsWise note on what is not published. Blank when no verified statement is available; see states_served_flag (not_published, not_verified, conflict, superseded, resolved_conflict_recorded). The row column states is unchanged.",
  states_served_label: "States served, States not served, or State availability.",
  states_served_stale: "True when states_served_last_checked is more than 30 days ago (same rule as stale). Null when there is no date.",
  hsa_fsa_eligible:
    "Provider-level FSA/HSA statement class: yes, no, partial, reimbursement_only, or unknown. hsa_fsa_note keeps the statement verbatim. reimbursement_only: the provider does not accept FSA/HSA cards; it says receipts may be submitted for reimbursement; eligibility depends on your plan and is not guaranteed. partial: some charges are eligible and others are not; see hsa_fsa_note and hsa_fsa_scope. unknown with hsa_fsa_flag=conflict: the provider statement has an open conflict and is not served.",
  hsa_fsa_scope: "What the FSA/HSA statement covers, for example 'membership only (not medication)'. Blank when not stated.",
  hsa_fsa_stale: "True when hsa_fsa_last_checked is more than 30 days ago. Null when there is no date.",
  consult_mode:
    "Provider-level consult mode: async, video, audio, phone, mixed, state_dependent, or unknown. video_visit_required_statement keeps the statement verbatim. consult_mode_flag not_classified: a related statement exists but does not state the consult requirement.",
  consult_mode_stale: "True when consult_mode_last_checked is more than 30 days ago. Null when there is no date.",
  is_compounded: "True when medication_class is COMPOUNDED. See compounded_notice.",
  row_note: "Note for this row, if any (same text as row_notes in the JSON response).",
};

export interface CashPrices {
  disclaimer: string;
  attribution: Attribution;
  price_disclaimer: string;
  compounded_notice: string;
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
  available_providers: Array<{ provider: string; provider_slug: string | null; rows: number }>;
  provider_crosswalk: ProviderCrossReference[];
  normalized_columns: readonly string[];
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
  const wanted = provider ? resolveProvider(provider) : null;

  const counts = new Map<string, number>();
  for (const row of data.rows) counts.set(row.provider, (counts.get(row.provider) ?? 0) + 1);
  const available = [...counts.entries()]
    .sort((a, b) => a[0].toLowerCase().localeCompare(b[0].toLowerCase()))
    .map(([name, rows]) => ({ provider: name, provider_slug: resolveProvider(name)?.canonical_slug ?? null, rows }));

  let matches = data.rows;
  if (provider) {
    const p = norm(provider);
    const exact = data.rows.filter((row) => norm(row.provider) === p);
    matches = exact.length > 0 ? exact : data.rows.filter((row) => norm(row.provider).includes(p));
    if (matches.length === 0 && wanted) {
      matches = data.rows.filter((row) => resolveProvider(row.provider)?.canonical_slug === wanted.canonical_slug);
    }
  }
  const page = matches.slice(offset, offset + limit).map((row) => ({
    ...row,
    ...normalizedFields(row.record_id, now),
    is_compounded: row.medication_class === "COMPOUNDED",
    stale: freshness(row.last_checked_date || null, now).stale,
  }));
  const dates = matches.map((row) => row.last_checked_date).filter(Boolean).sort();
  const next = offset + page.length < matches.length ? offset + page.length : null;
  return {
    ok: true,
    data: {
      disclaimer: DISCLAIMER,
      price_disclaimer: data.price_disclaimer,
      compounded_notice: COMPOUNDED_NOTICE,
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
      provider_crosswalk: crosswalkFor(data),
      normalized_columns: NORMALIZED_COLUMNS,
      field_notes: { ...data.field_notes, normalized_fields: NORMALIZED_FIELD_NOTES },
      rows: page,
    },
  };
}

function normalizedFields(recordId: string, now: Date): Record<string, string | boolean | number | null> {
  const n = normalized.rows[recordId] as unknown as Record<string, string | boolean | number | null> | undefined;
  const out: Record<string, string | boolean | number | null> = {};
  for (const c of NORMALIZED_COLUMNS) {
    const dateCol = PROVIDER_FACT_STALE[c];
    if (dateCol) {
      const d = n ? n[dateCol] : null;
      out[c] = freshness(typeof d === "string" && d ? d : null, now).stale;
    } else {
      out[c] = n ? (n[c] ?? null) : null;
    }
  }
  return out;
}

/** Note text per record_id from the snapshot row notes. */
export function rowNoteMap(notes: Array<{ record_id: string; note: string }>): Map<string, string> {
  const m = new Map<string, string>();
  for (const n of notes) m.set(n.record_id, m.has(n.record_id) ? m.get(n.record_id) + " " + n.note : n.note);
  return m;
}

function crosswalkFor(data: CashPriceSnapshot): ProviderCrossReference[] {
  const seen = new Set<string>();
  const out: ProviderCrossReference[] = [];
  for (const row of data.rows) {
    const p = resolveProvider(row.provider);
    if (p && !seen.has(p.canonical_slug)) {
      seen.add(p.canonical_slug);
      out.push(crossReference(p));
    }
  }
  return out.sort((a, b) => a.display_name.toLowerCase().localeCompare(b.display_name.toLowerCase()));
}

/** RFC 4180 field: quote when it contains a comma, quote, CR or LF; double inner quotes. */
export function csvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "boolean" ? (value ? "true" : "false") : String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

/**
 * All matched served rows as CSV: the 28 dataset columns, then the normalized columns, then
 * is_compounded, stale and row_note.
 */
export function cashPricesCsv(data: CashPrices, columns: string[], rowNotes: Array<{ record_id: string; note: string }> = snapshot.row_notes): string {
  const header = [...columns, ...NORMALIZED_COLUMNS, "is_compounded", "stale", "row_note"];
  const notes = rowNoteMap(rowNotes);
  const lines = [header.map(csvField).join(",")];
  for (const row of data.rows) {
    const rec = row as Record<string, unknown>;
    lines.push(header.map((c) => csvField(c === "row_note" ? (notes.get(String(rec.record_id)) ?? "") : rec[c])).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, " ");
}

/**
 * Comment lines ("# ...") that carry the disclaimers and notes of the JSON response into a CSV
 * export, so a republished CSV keeps them (Fact QA v1.3, B1 and F12).
 */
export function cashPricesCsvComments(data: CashPrices, opts: { fieldNotes: string }): string[] {
  const w = data.dataset.withheld;
  const lines = [
    "# License: " + data.license + ". Attribution required: " + data.dataset_attribution,
    "# Citation: " + data.citation,
    "# data_version: " + data.data_version,
    "# Disclaimer: " + data.disclaimer,
    "# Price disclaimer: " + data.price_disclaimer,
    "# Compounded medications: " + data.compounded_notice,
    "# Field notes: " + opts.fieldNotes,
    "# Withheld: " + w.count + " of " + data.dataset.rows_in_source_dataset + " rows are not served (" +
      w.retired_record_ids.length + " retired, " + w.held_pending_recheck.length + " held). Retired: " +
      (w.retired_record_ids.join(", ") || "none") + ". Held: " +
      (w.held_pending_recheck.map((h) => h.record_id + " (" + h.reason + ")").join(", ") || "none") + ".",
    "# Changes: " + data.changes_note,
  ];
  for (const n of data.provider_notes) lines.push("# Provider note " + n.provider + ": " + n.note);
  const ids = new Set(data.rows.map((r) => String((r as Record<string, unknown>).record_id)));
  for (const n of snapshot.row_notes) if (ids.has(n.record_id)) lines.push("# Row note " + n.record_id + ": " + n.note);
  return lines.map((l) => oneLine(l));
}
