# Cash-price snapshot build

`data/cash-prices.v0.5.json` is built by `scripts/build-cash-prices-snapshot.py` (see its header for the arguments).

Inputs: the v0.5 dataset CSV, the record-id to sheet-row map, the v0.5 codebook, CITATION.txt, a checked read of the live fact sheet and the 2026-12-15 re-check changeset (AF_CHANGESET.csv). Rows the changeset classes CHANGED, GONE or CONFLICT are held until the sheet writes are approved, along with any served row whose live Notes, Conflicting Value (K) or Supporting Evidence (G) reference a held AF row (regex AF followed by a number). The live read therefore needs the supporting_evidence and conflicting_value fields as well as notes.

The live read is a JSON file of this shape. It holds internal notes, so it is not checked in:

```json
{ "read_at_utc": "...", "rows": [ { "af_row": 146, "notes": "...", "conflicting_value": "...", "supporting_evidence": "...", "approval_status": "APPROVED" } ] }
```

The build fails if a served row's sheet note contains SUPERSEDED, or if its approval status is not APPROVED. `cash-prices.v0.5.build-check.json` records the sha256 of the export that was checked, when it was read, and the result. Retired rows that the sheet does not yet mark SUPERSEDED are listed there too.
