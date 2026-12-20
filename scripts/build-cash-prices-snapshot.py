#!/usr/bin/env python3
"""Build data/cash-prices.v0.5.json from the US Online Telehealth Cash-Price Index v0.5.

Usage:
  build-cash-prices-snapshot.py <dataset_main.csv> <record_id_to_af_row.csv> <codebook.md> \
      <CITATION.txt> <live_sheet_notes.json> <AF_CHANGESET.csv> <out.json> \
      [<approved_facts_extract.json> <provider_crosswalk.json> <out.normalized.json>]

<AF_CHANGESET.csv> is the Provider Researcher's 2026-12-15 re-check (job TW-DB-REFRESH-002). Rows it classes
CHANGED, GONE or CONFLICT are held (not served) until Levi approves the sheet writes. Any served row whose live note
reuses a held AF row is held too.

Values are copied verbatim from the CSV: nothing is recomputed, reworded or filled in.

With the three optional arguments, the build also writes <out.normalized.json>: per served record_id the
canonical provider_slug, the parsed amount_usd / amount_is_from / amount_max_cents / unit / price_phase
(scripts/cash_price_normalize.py) and the joined provider facts states_served, hsa_fsa_eligible and
consult_mode (scripts/provider_facts.py). <out.json> itself is not changed by them.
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

main_csv, map_csv, codebook_md, citation_txt, live_json, changeset_csv, out_json = sys.argv[1:8]
extra_args = sys.argv[8:]
if extra_args and len(extra_args) != 3:
    sys.exit("optional arguments: <approved_facts_extract.json> <provider_crosswalk.json> <out.normalized.json>")
sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.abspath(__file__)))

def sha256(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()

rows = list(csv.DictReader(open(main_csv, encoding="utf-8", newline="")))
af_by_record = {r["record_id"]: int(r["af_sheet_row"]) for r in csv.DictReader(open(map_csv, encoding="utf-8", newline=""))}
live = json.load(open(live_json, encoding="utf-8"))
live_by_af = {r["af_row"]: r for r in live["rows"]}

# Re-check 2026-12-15 (TW-DB-REFRESH-002). The lists are asserted against the changeset classes below.
RECHECK_CHANGED = {532, 76, 77, 78, 79, 101, 600, 601, 51, 52, 53, 54}
RECHECK_GONE = {48, 49, 50, 110, 204, 118, 212, 127, 199}
RECHECK_CONFLICT = {46, 71}
# Same price at a new URL: still served unchanged, with a note.
RECHECK_SOURCE_MOVED = {38, 112, 206}
changeset = list(csv.DictReader(open(changeset_csv, encoding="utf-8", newline="")))
cls = {}
for c in changeset:
    cls.setdefault(c["classification"], set()).add(int(c["af_row"]))
assert cls.get("CHANGED") == RECHECK_CHANGED, cls.get("CHANGED")
assert cls.get("GONE") == RECHECK_GONE, cls.get("GONE")
assert cls.get("CONFLICT") == RECHECK_CONFLICT, cls.get("CONFLICT")
assert cls.get("UNCHANGED_SOURCE_MOVED") == RECHECK_SOURCE_MOVED, cls.get("UNCHANGED_SOURCE_MOVED")
moved_url = {int(c["af_row"]): c["evidence_url"] for c in changeset if int(c["af_row"]) in RECHECK_SOURCE_MOVED}

def reason(af):
    if af in RECHECK_CHANGED:
        return "pending_recheck_changed_2026-12-15"
    if af in RECHECK_GONE:
        return "pending_recheck_gone_2026-12-15"
    if af in RECHECK_CONFLICT:
        return "pending_recheck_conflict_2026-12-15"
    if af in RETIRED_AF_ROWS:
        return "retired_superseded_2026-11-30"
    if af in RETIRED_AF_ROWS_LATER:
        return "retired_superseded_2026-12-02"
    if af in RETIRED_INPUT_AF_ROWS:
        return "retired_input_superseded_2026-11-30"
    if af in HELD_PENDING_RECHECK_AF_ROWS:
        return "held_pending_recheck_2026-12-15"
    return None

by_id = {r["record_id"]: r for r in rows}
kept, excluded = [], []
for r in rows:
    af = af_by_record[r["record_id"]]
    assert af not in NOT_ADDED_AF_ROWS, "AF 600/601 must not be in the snapshot"
    why = reason(af)
    if why:
        excluded.append({"record_id": r["record_id"], "af_sheet_row": af, "reason": why})
    else:
        kept.append(r)

# Dependents: a served row is held too when its live Notes, Conflicting Value (K) or Supporting Evidence (G)
# reference a held AF row ("SUPERSEDES/REUSES=AF195;AF203/AF208", "$39 first month (AF46)", "AF 97 ..."), or when it restates
# a row that is withheld. Repeated until no new rows are caught.
AF_REF = re.compile(r"\bAF\s?#?(\d+)")
held_af = RECHECK_CHANGED | RECHECK_GONE | RECHECK_CONFLICT
dependent_detail = []
af_refs_checked = 0
changed = True
while changed:
    changed = False
    af_refs_checked = 0
    for r in list(kept):
        af = af_by_record[r["record_id"]]
        live_row = live_by_af[af]
        found = {}
        for col in ("notes", "conflicting_value", "supporting_evidence"):
            text = live_row.get(col, "")
            refs = {int(x) for x in AF_REF.findall(text)}
            if col == "notes":
                for m in re.finditer(r"(?:SUPERSEDES/REUSES|REUSES|SUPERSEDES)=([^|]*)", text):
                    refs |= {int(x) for x in re.findall(r"\d+", m.group(1))}
            refs.discard(af)
            if refs:
                af_refs_checked += 1
            hit = refs & held_af
            if hit:
                found[col] = sorted(hit)
        if found or r["restates_record_id"] in {e["record_id"] for e in excluded}:
            kept.remove(r)
            excluded.append({"record_id": r["record_id"], "af_sheet_row": af, "reason": "pending_recheck_dependent_2026-12-15"})
            dependent_detail.append({"record_id": r["record_id"], "af_sheet_row": af, "references_held_af_rows": found})
            held_af.add(af)
            changed = True
dependents = [e["record_id"] for e in excluded if e["reason"] == "pending_recheck_dependent_2026-12-15"]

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

excluded.sort(key=lambda e: e["record_id"])
retired_ids = sorted(e["record_id"] for e in excluded if e["reason"].startswith("retired"))
held_wwr = sorted(e["record_id"] for e in excluded if e["reason"].startswith("held_"))
held_recheck = [{"record_id": e["record_id"], "reason": e["reason"]} for e in excluded if e["reason"].startswith("pending_recheck")]
held_ids = held_wwr + [h["record_id"] for h in held_recheck]
withheld = len(excluded)
held_providers = sorted({by_id[h["record_id"]]["provider"] for h in held_recheck})
moved_records = sorted(r["record_id"] for r in rows if af_by_record[r["record_id"]] in RECHECK_SOURCE_MOVED)
GONE_CARD_NOTE = "The $1,899 Zepbound card named in conflicting_value was not found on the 2026-12-15 re-check; that row (TW-CPI-0017) is withheld pending sheet updates."
row_note_text = {}
for r in rows:
    if af_by_record[r["record_id"]] in RECHECK_SOURCE_MOVED:
        row_note_text[r["record_id"]] = "Same price re-verified 2026-12-15 at a new URL (" + moved_url[af_by_record[r["record_id"]]] + "); row served unchanged."
# Hers Zepbound Vial (0011) and KwikPen (0012): their conflicting_value names the $1,899 card (TW-CPI-0017, GONE).
assert "TW-CPI-0017" in {e["record_id"] for e in excluded}
for rid in ("TW-CPI-0011", "TW-CPI-0012"):
    assert "$1,899" in by_id[rid]["conflicting_value"] and rid in kept_ids
    row_note_text[rid] = (row_note_text[rid] + " " if rid in row_note_text else "") + GONE_CARD_NOTE
row_notes = [{"record_id": rid, "note": row_note_text[rid]} for rid in sorted(row_note_text)]
dataset_note = ("Snapshot of the TreatmentsWise US Online Telehealth Cash-Price Index v0.5 (%d of %d rows; %d retired WeightWatchers rows withheld, %d rows held pending re-check). Fact-QA reviewed; dataset DOI pending."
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
    "changes_note": ("%d of %d rows withheld (%d retired WeightWatchers rows; %d rows held pending re-check, see withheld.held_pending_recheck); per-row stale field added at request time; all other values verbatim."
                     % (withheld, len(rows), len(retired_ids), len(held_ids))),
    "price_disclaimer": "Advertised cash prices as recorded on each row's last_checked_date. Prices and promotions may have changed. Not a quote or offer, and insurance is not reflected. Confirm on the provider's site. calculated_total values are TreatmentsWise calculations, not provider-advertised prices. Do not add a restatement or partial-overlap row to the row it repeats. Not medical advice; not a ranking.",
    "withheld": {
        "count": withheld,
        "retired_record_ids": retired_ids,
        "held_pending_recheck_record_ids": held_ids,
        "held_pending_recheck": [{"record_id": i, "reason": "held_pending_recheck_2026-12-15"} for i in held_wwr] + held_recheck,
    },
    "provider_notes": [
        {"provider": "WeightWatchers Clinic", "note": "WeightWatchers Clinic Med+ membership pricing is pending re-check; no current Med+ fee row is served."}
    ] + [
        {"provider": p, "note": "Some %s rows are held pending a 2026-12-15 re-check (price changed, no longer shown, or conflicting) and are not served." % p}
        for p in held_providers
    ],
    "row_notes": row_notes,
    "field_notes": field_notes,
    "snapshot_qa_status": "FACT_QA_RE-REVIEW_FIX_APPLIED_PENDING_NARROW_CONFIRM",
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
    "recheck_changeset_sha256": sha256(changeset_csv),
    "recheck_rows_held": len(held_recheck),
    "recheck_dependents_held": dependent_detail,
    "dependency_scan_columns": "live Notes, Conflicting Value (K), Supporting Evidence (G); regex \\bAF\\s?#?(\\d+) plus SUPERSEDES/REUSES lists",
    "served_rows_with_af_references_checked": af_refs_checked,
    "recheck_source_moved_served_unchanged": moved_records,
}, open(out_json.replace(".json", ".build-check.json"), "w"), indent=1)
print(len(rows), "->", len(kept), "rows;", len(providers), "providers; excluded:", [e["record_id"] + ":" + e["reason"] for e in excluded])

if extra_args:
    from cash_price_normalize import normalize_row, PRICE_UNITS
    from provider_facts import provider_facts

    af_extract_json, crosswalk_json, normalized_json = extra_args
    af_full = json.load(open(af_extract_json, encoding="utf-8"))
    af_by_row = {r["af_row"]: r for r in af_full["rows"]}
    crosswalk = json.load(open(crosswalk_json, encoding="utf-8"))

    def norm_name(value):
        return re.sub(r"[^a-z0-9]+", "", value.lower())

    slug_by_name = {}
    for p in crosswalk["providers"]:
        for name in [p["canonical_slug"], p["display_name"]] + [a["alias"] for a in p["aliases"]]:
            slug_by_name[norm_name(name)] = p["canonical_slug"]

    normalized = {}
    facts_cache = {}
    for r in kept:
        slug = slug_by_name.get(norm_name(r["provider"]))
        assert slug, "provider not in crosswalk: " + r["provider"]
        if r["provider"] not in facts_cache:
            facts_cache[r["provider"]] = provider_facts(r["provider"], af_by_row)
        n = normalize_row(r)
        assert n["unit"] in PRICE_UNITS
        normalized[r["record_id"]] = {"provider_slug": slug, **n, **facts_cache[r["provider"]]}
    with open(normalized_json, "w", encoding="utf-8") as f:
        json.dump({
            "data_version": snapshot["data_version"],
            "snapshot_sha256": sha256(out_json),
            "fact_sheet_extract_sha256": sha256(af_extract_json),
            "provider_crosswalk_sha256": sha256(crosswalk_json),
            "rules": "scripts/cash_price_normalize.py and scripts/provider_facts.py; see data/README-build.md",
            "rows": dict(sorted(normalized.items())),
        }, f, ensure_ascii=False, indent=1)
        f.write(chr(10))
    filled = sum(1 for v in normalized.values() if v["amount_usd"] is not None)
    print("normalized:", len(normalized), "rows;", filled, "with amount_usd")
