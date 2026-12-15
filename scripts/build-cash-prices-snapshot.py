#!/usr/bin/env python3
"""Build data/cash-prices.v0.5.json from the QA-passed US Online Telehealth Cash-Price Index v0.5.

Usage: build-cash-prices-snapshot.py <dataset_main.csv> <record_id_to_af_row.csv> <out.json>

Values are copied verbatim from the CSV: nothing is recomputed, reworded or filled in.
Only whole rows are removed, and only the ones listed below.
"""
import csv, hashlib, json, sys

# AF rows the Provider Researcher retired (Notes say SUPERSEDED 2026-11-30 by AF 600/601).
RETIRED_AF_ROWS = {146, 147, 148, 181, 182, 506}
# Found in the live sheet after the v0.5 extract: AF 509 is marked "SUPERSEDED 2026-12-02 by AF 600".
RETIRED_AF_ROWS_LATER = {509}
# Not marked superseded in the sheet, but its text embeds the retired Med+ $25 first-month price
# ("$174 = $25 first-month membership + $149 medication"). Held out until Fact & Medical QA rules on it.
HELD_OUT_DERIVED_AF_ROWS = {508}
# Expired promos still awaiting a re-check. They are not in dataset v0.5, and must not be added.
NOT_ADDED_AF_ROWS = {600, 601}

main_csv, map_csv, out_json = sys.argv[1:4]

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        h.update(f.read())
    return h.hexdigest()

rows = list(csv.DictReader(open(main_csv, encoding="utf-8", newline="")))
af_by_record = {r["record_id"]: int(r["af_sheet_row"]) for r in csv.DictReader(open(map_csv, encoding="utf-8", newline=""))}

def reason(af):
    if af in RETIRED_AF_ROWS:
        return "retired_superseded_2026-11-30"
    if af in RETIRED_AF_ROWS_LATER:
        return "retired_superseded_2026-12-02"
    if af in HELD_OUT_DERIVED_AF_ROWS:
        return "held_out_embeds_retired_price_pending_qa"
    return None

kept, excluded = [], []
for r in rows:
    af = af_by_record[r["record_id"]]
    assert af not in NOT_ADDED_AF_ROWS, "AF 600/601 must not be in the snapshot"
    why = reason(af)
    if why:
        excluded.append({"record_id": r["record_id"], "af_sheet_row": af, "reason": why})
    else:
        kept.append(r)

kept.sort(key=lambda r: (r["provider"].lower(), r["plan"].lower(), r["record_id"]))
columns = list(rows[0].keys())
providers = sorted({r["provider"] for r in kept}, key=str.lower)

snapshot = {
    "dataset": "US Online Telehealth Cash-Price Index",
    "dataset_version": "0.5",
    "data_version": "cpi-v0.5-mcp1",
    "source_type": "approved_facts_dataset",
    "dataset_note": "Snapshot of TreatmentsWise APPROVED_FACTS (QA-passed v0.5); dataset DOI pending.",
    "snapshot_qa_status": "PENDING_FACT_QA_CONFIRMATION",
    "treatment_areas": ["Weight Loss"],
    "source_csv_sha256": sha256(main_csv),
    "source_row_count": len(rows),
    "row_count": len(kept),
    "provider_count": len(providers),
    "excluded_record_ids": [e["record_id"] for e in excluded],
    "columns": columns,
    "rows": [{c: r[c] for c in columns} for r in kept],
}
with open(out_json, "w", encoding="utf-8") as f:
    json.dump(snapshot, f, ensure_ascii=False, indent=1)
    f.write("\n")
json.dump(excluded, open(out_json.replace(".json", ".excluded.json"), "w"), indent=1)
print(len(rows), "->", len(kept), "rows;", len(providers), "providers; excluded:", [e["record_id"] for e in excluded])
