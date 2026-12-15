#!/usr/bin/env python3
"""Build data/cash-prices.v0.5.json from the US Online Telehealth Cash-Price Index v0.5.

Usage:
  build-cash-prices-snapshot.py <dataset_main.csv> <record_id_to_af_row.csv> <codebook.md> \
      <CITATION.txt> <live_sheet_notes.json> <out.json>

Values are copied verbatim from the CSV: nothing is recomputed, reworded or filled in.
Only whole rows are removed, and only the ones listed below.

<live_sheet_notes.json> is a checked read of the live fact-sheet tab (af_row, notes,
approval_status per row). The build FAILS if any served row's live-sheet note says SUPERSEDED.
The export itself holds internal notes, so it is not checked in; its sha256 and the result of the
check are written to <out>.build-check.json (checked in). To rebuild, re-read the live tab and save
it in the same shape (see data/README-build.md).
"""
import csv, hashlib, json, re, sys

# AF rows the Provider Researcher retired (live Notes: SUPERSEDED 2026-11-30 by AF 600 / AF 600 and AF 601).
RETIRED_AF_ROWS = {146, 147, 148, 181, 182, 506}
# Live Notes: SUPERSEDED 2026-12-02 by AF 600.
RETIRED_AF_ROWS_LATER = {509}
# Fact QA ruling 2026-12-15 (MCP-F2): permanently excluded. Its $174 total embeds the $25 first month from AF 146
# (superseded 2026-11-30). The live sheet does not carry the SUPERSEDED note on this row yet (owner action).
RETIRED_INPUT_AF_ROWS = {508}
# Fact QA MCP-B4: held while the WeightWatchers Med+ re-check (AF 600/601) is pending. Not retired.
HELD_PENDING_RECHECK_AF_ROWS = {149}
# Expired promos still awaiting a re-check. They are not in dataset v0.5, and must not be added.
NOT_ADDED_AF_ROWS = {600, 601}

main_csv, map_csv, codebook_md, citation_txt, live_json, out_json = sys.argv[1:7]

def sha256(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()

rows = list(csv.DictReader(open(main_csv, encoding="utf-8", newline="")))
af_by_record = {r["record_id"]: int(r["af_sheet_row"]) for r in csv.DictReader(open(map_csv, encoding="utf-8", newline=""))}
live = json.load(open(live_json, encoding="utf-8"))
live_by_af = {r["af_row"]: r for r in live["rows"]}

def reason(af):
    if af in RETIRED_AF_ROWS:
        return "retired_superseded_2026-11-30"
    if af in RETIRED_AF_ROWS_LATER:
        return "retired_superseded_2026-12-02"
    if af in RETIRED_INPUT_AF_ROWS:
        return "retired_input_superseded_2026-11-30"
    if af in HELD_PENDING_RECHECK_AF_ROWS:
        return "held_pending_recheck_2026-12-15"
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

# N3: no served row may be superseded in the live sheet.
bad = []
for r in kept:
    af = af_by_record[r["record_id"]]
    live_row = live_by_af.get(af)
    assert live_row is not None, "no live-sheet row for AF %d (%s)" % (af, r["record_id"])
    if "SUPERSEDED" in live_row["notes"] or live_row["approval_status"] != "APPROVED":
        bad.append((r["record_id"], af))
if bad:
    sys.exit("BUILD FAILED: served rows are superseded or not APPROVED in the live sheet: %r" % (bad,))
retired_confirmed = sorted(e["af_sheet_row"] for e in excluded if e["reason"].startswith("retired_s") and "SUPERSEDED" in live_by_af[e["af_sheet_row"]]["notes"])
retired_not_marked = sorted(e["af_sheet_row"] for e in excluded if e["reason"].startswith("retired") and "SUPERSEDED" not in live_by_af[e["af_sheet_row"]]["notes"])

excluded_ids = {e["record_id"] for e in excluded}
kept_ids = {r["record_id"] for r in kept}
for r in kept:
    assert not r["restates_record_id"] or r["restates_record_id"] in kept_ids, "dangling restatement target"

kept.sort(key=lambda r: (r["provider"].lower(), r["plan"].lower(), r["record_id"]))
columns = list(rows[0].keys())
providers = sorted({r["provider"] for r in kept}, key=str.lower)

# ---- codebook text (verbatim) for field_notes ----
cb = open(codebook_md, encoding="utf-8").read()
def cell(column):
    for line in cb.splitlines():
        if line.startswith("| " + column + " |"):
            parts = [p.strip() for p in line.strip().strip("|").split(" | ")]
            return {"definition": parts[1], "how_filled": parts[2], "if_missing": parts[3]}
    raise SystemExit("codebook column not found: " + column)
flag_defs = {}
in_flags = False
for line in cb.splitlines():
    if line.startswith("## Flag codes"):
        in_flags = True
        continue
    if in_flags and line.startswith("## "):
        break
    m = re.match(r"^\| (\S+(?: / \S+)?) \| (.+) \|$", line)
    if in_flags and m and m.group(1) not in ("Flag", "---"):
        flag_defs[m.group(1)] = m.group(2)
used_flags = sorted({f for r in kept for f in r["flag"].split(";") if f})
unknown = [f for f in used_flags if f not in flag_defs]
assert not unknown, "flags without a codebook definition: %r" % unknown
dont_sum = re.search(r"The restatement row may be the source.*?\*\*Do not sum a restatement row with the row in `restates_record_id`\.\*\*", cb, re.S).group(0)

conflict_no = sorted(r["record_id"] for r in kept if r["conflict"] == "NO" and r["conflicting_value"])
assert conflict_no == ["TW-CPI-0208", "TW-CPI-0224", "TW-CPI-0238", "TW-CPI-0242"], conflict_no
restatements = sorted(r["record_id"] for r in kept if r["is_restatement"] == "yes")
overlap = sorted(r["record_id"] for r in kept if "partial_amount_overlap_do_not_double_count" in r["flag"])
assert len(restatements) == 5 and "TW-CPI-0200" in excluded_ids and "TW-CPI-0202" in excluded_ids

field_notes = {
    "source": "Definitions are copied from the codebook of US Online Telehealth Cash-Price Index v0.5. A public codebook URL will be added once the dataset is deposited.",
    "conflict": cell("conflict"),
    "conflicting_value": cell("conflicting_value"),
    "conflict_no_with_conflicting_value_record_ids": conflict_no,
    "content_scope": cell("content_scope"),
    "calculated_total": cell("calculated_total"),
    "is_calculated": cell("is_calculated"),
    "is_restatement": cell("is_restatement"),
    "restates_record_id": cell("restates_record_id"),
    "restatement_rows_served": restatements,
    "restatement_rows_note": "5 restatement rows are served; the codebook lists six. 0200\u21920202 not served (retired).",
    "partial_overlap_rows_served": overlap,
    "do_not_double_count": dont_sum,
    "flags": {f: flag_defs[f] for f in used_flags},
}

citation_lines = open(citation_txt, encoding="utf-8").read().splitlines()
citation = "TreatmentsWise (Madrank Digital). (2026). US Online Telehealth Cash-Price Index (Version 0.5) [Data set]. License: CC BY 4.0. DOI: pending (not yet issued)."
assert citation_lines[2].startswith("TreatmentsWise (Madrank Digital). (2026). US Online Telehealth Cash-Price Index")

retired_ids = sorted(e["record_id"] for e in excluded if e["reason"].startswith("retired"))
held_ids = sorted(e["record_id"] for e in excluded if e["reason"].startswith("held"))
withheld = len(excluded)
dataset_note = ("Snapshot of the TreatmentsWise US Online Telehealth Cash-Price Index v0.5 (%d of %d rows; %d retired WeightWatchers rows withheld, %d held pending re-check). Fact-QA reviewed; dataset DOI pending."
                % (len(kept), len(rows), len(retired_ids), len(held_ids)))

snapshot = {
    "dataset": "US Online Telehealth Cash-Price Index",
    "dataset_version": "0.5",
    "data_version": "cpi-v0.5-mcp1",
    "source_type": "cash_price_index_dataset",
    "dataset_note": dataset_note,
    "license": "CC BY 4.0",
    "license_url": "https://creativecommons.org/licenses/by/4.0/",
    "dataset_attribution": "TreatmentsWise (Madrank Digital). (2026). US Online Telehealth Cash-Price Index (Version 0.5).",
    "citation": citation,
    "changes_note": ("%d of %d rows withheld (%d retired WeightWatchers rows; %d WeightWatchers row held pending re-check); per-row stale field added at request time; all other values verbatim."
                     % (withheld, len(rows), len(retired_ids), len(held_ids))),
    "price_disclaimer": "Advertised cash prices as recorded on each row's last_checked_date. Prices and promotions may have changed. Not a quote or offer, and insurance is not reflected. Confirm on the provider's site. calculated_total values are TreatmentsWise calculations, not provider-advertised prices. Do not add a restatement or partial-overlap row to the row it repeats. Not medical advice; not a ranking.",
    "withheld": {"count": withheld, "retired_record_ids": retired_ids, "held_pending_recheck_record_ids": held_ids},
    "provider_notes": [
        {"provider": "WeightWatchers Clinic", "note": "WeightWatchers Clinic Med+ membership pricing is pending re-check; no current Med+ fee row is served."}
    ],
    "field_notes": field_notes,
    "snapshot_qa_status": "FACT_QA_FIX_APPLIED_PENDING_RECONFIRMATION",
    "treatment_areas": ["Weight Loss"],
    "source_csv_sha256": sha256(main_csv),
    "codebook_sha256": sha256(codebook_md),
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
json.dump({
    "checked": "no served row has SUPERSEDED in its live-sheet note and every served row is APPROVED",
    "live_sheet_read_at_utc": live["read_at_utc"],
    "live_export_sha256": sha256(live_json),
    "live_export_rows": len(live["rows"]),
    "served_rows_checked": len(kept),
    "served_rows_failing": 0,
    "retired_af_rows_confirmed_superseded_in_live_notes": retired_confirmed,
    "retired_af_rows_not_yet_annotated_in_live_sheet": retired_not_marked,
    "af_600_601_in_snapshot": False,
}, open(out_json.replace(".json", ".build-check.json"), "w"), indent=1)
print(len(rows), "->", len(kept), "rows;", len(providers), "providers; excluded:", [e["record_id"] + ":" + e["reason"] for e in excluded])
