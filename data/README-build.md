# Cash-price snapshot build

`data/cash-prices.v0.5.json` is built by `scripts/build-cash-prices-snapshot.py` (see its header for the arguments).

Inputs: the v0.5 dataset CSV, the record-id to sheet-row map, the v0.5 codebook, CITATION.txt, a checked read of the live fact sheet and the 2026-12-15 re-check changeset (AF_CHANGESET.csv). Rows the changeset classes CHANGED, GONE or CONFLICT are held until the sheet writes are approved, along with any served row whose live Notes, Conflicting Value (K) or Supporting Evidence (G) reference a held AF row (regex AF followed by a number). The live read therefore needs the supporting_evidence and conflicting_value fields as well as notes.

The live read is a JSON file of this shape. It holds internal notes, so it is not checked in:

```json
{ "read_at_utc": "...", "rows": [ { "af_row": 146, "notes": "...", "conflicting_value": "...", "supporting_evidence": "...", "approval_status": "APPROVED" } ] }
```

The build fails if a served row's sheet note contains SUPERSEDED, or if its approval status is not APPROVED. `cash-prices.v0.5.build-check.json` records the sha256 of the export that was checked, when it was read, and the result. Retired rows that the sheet does not yet mark SUPERSEDED are listed there too.

## Normalized sidecar (`cash-prices.v0.5.normalized.json`)

The 28 dataset columns in `cash-prices.v0.5.json` are unchanged. The added fields live in the sidecar `cash-prices.v0.5.normalized.json`, keyed by `record_id`, so the served rows stay byte-identical to the dataset snapshot.

To write it, pass three extra arguments to the builder:

```
build-cash-prices-snapshot.py <dataset_main.csv> <record_id_to_af_row.csv> <codebook.md> \
    <CITATION.txt> <live_sheet_notes.json> <AF_CHANGESET.csv> <out.json> \
    <fact_sheet_extract.json> <provider_crosswalk.json> <out.normalized.json>
```

- `<fact_sheet_extract.json>` is a read-only extract of the fact sheet with all columns and `af_row` = the sheet row number. It holds internal notes, so it is not checked in. Only its sha256 is recorded in the sidecar.
- `<provider_crosswalk.json>` is `data/provider-crosswalk.json`.
- The sidecar records `snapshot_sha256`, which must match `cash-prices.v0.5.json`.

Rules, in `scripts/cash_price_normalize.py`:

- Field names follow the v2 schema draft: `amount_usd`, `amount_is_from`, `amount_max_cents`, `unit` (`per_month`, `per_term`, `one_time`, `per_fill`, `per_dose`, `per_visit`, `per_supply`, `unknown`), `price_phase`, `normalization_status`.
- A number is used only when it is written in the row text. Nothing is computed or estimated.
- One explicit USD amount gives `amount_usd`. "From", "Starting at" and "As low as" set `amount_is_from`.
- A range `$a-$b` gives `amount_usd` = a and `amount_max_cents` = b in cents.
- Several amounts (tiers, schedules, "then" prices), approximate amounts, blank text and rows without a dollar amount give null.
- A calculated total uses the leading figure before the breakdown in parentheses. Several totals give null.
- `unit` comes only from words in the text. For calculated first-month totals, `billing_period` = `first-month` gives `per_month` with `price_phase` = `intro`. Otherwise `unit` = `unknown`.
- Rows that fixed rules cannot decide are listed by record_id in `MANUAL` and stay null.

Provider facts, in `scripts/provider_facts.py`:

- Weight-loss statements only, joined by provider: `states_served`, `hsa_fsa_eligible` / `hsa_fsa_note`, `consult_mode` / `video_visit_required_statement`.
- A statement is used only when it is approved, source-verified and has no open conflict. Otherwise the fields stay blank or `unknown`, and the flag says why (`not_published`, `not_verified`, `conflict`, `superseded`).
- Statements are kept verbatim. No state list is derived.
- `resolved_conflict_recorded` marks a states statement that keeps an earlier conflicting value which was resolved.

## Provider crosswalk (`provider-crosswalk.json`)

`canonical_slug` and `display_name` follow the v2 schema draft (v2 `providers`), and `aliases` follow the v2 provider aliases with `alias_source` = `cash_price_index`, `fact_sheet`, `review_page` or `review_slug`. Names match after lowercasing and dropping non-alphanumerics. "Peter MD" (cash-price data and fact sheet) and "PeterMD" / `petermd` (review page) are `peter-md`. Hone Health's review slug `hone` maps to `hone-health`. The review page "Keeps TRT (legacy Titan page)" uses `titan`, its published review slug.

Refresh after the 2026-12-15 re-check (`cpi-v0.5-mcp2`), by the internal refresh script kept outside this repository:

- Updates `last_checked_date` and the three moved source URLs on served rows, removes `stale_last_checked` where the date is no longer 2026-09-24, retires the 9 rows no longer found, and keeps the changed and conflict rows held. Changed rows that were superseded use the reason `superseded_pending_review_2026-12-15`. No replacement rows are added.
- Rebuilds the sidecar with the rules below.
- `data/cash-prices.v0.5.excluded.json` lists `record_id` and `reason` only.

Fact & Medical QA fixes for v1.3.0, in the sidecar rules:

- `amount_usd`, `amount_is_from` and `amount_max_cents` are served only when `normalization_status` is `auto` or `reviewed`.
- Rows with price_type `EFFECTIVE_MONTHLY`, `MANUFACTURER_PROMO` or `INTRO_PROMO`, or a plan that says "limited-time" or "manufacturer offer", are never `auto`. `price_phase` is `prepaid`, `manufacturer_promo`, `intro` or `promo`.
- Every "month 1 total" row gets `price_phase` = `intro` and `unit` = `per_month`; all are `needs_review` until reviewed.
- `amount_scope`: `medication_only`, `membership_only`, `all_in`, `calculated_total`, `fee` or `unknown`.
- A provider statement with an open conflict is not served, not even as a note (the flag is `conflict`).
- `states_served_label` uses a fixed set: `States served`, `States not served`, `State availability`. Researcher commentary and physician names are removed from the states text.
- `hsa_fsa_scope` says what the FSA/HSA statement covers.
