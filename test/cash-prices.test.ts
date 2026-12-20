import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GET as cashRoute, OPTIONS as cashOptions } from "../app/api/v1/cash-prices/route";
import { getCashPrices, snapshot } from "../src/cash-prices";
import { createTreatmentsWiseHandler } from "../src/mcp";
import { TreatmentsWise } from "../src/service";
import { Upstream, type UpstreamFetcher } from "../src/upstream";

const NOW = new Date("2026-12-15T12:00:00Z");
const RETIRED = ["TW-CPI-0200", "TW-CPI-0201", "TW-CPI-0202", "TW-CPI-0204", "TW-CPI-0205"];
const HELD_WW = ["TW-CPI-0186"];
const RECHECK_CHANGED = ["TW-CPI-0206", "TW-CPI-0083", "TW-CPI-0084", "TW-CPI-0085", "TW-CPI-0086", "TW-CPI-0032", "TW-CPI-0065", "TW-CPI-0066", "TW-CPI-0067", "TW-CPI-0068"];
const RECHECK_GONE = ["TW-CPI-0062", "TW-CPI-0063", "TW-CPI-0064", "TW-CPI-0036", "TW-CPI-0009", "TW-CPI-0044", "TW-CPI-0017", "TW-CPI-0049", "TW-CPI-0005"];
const RECHECK_CONFLICT = ["TW-CPI-0060", "TW-CPI-0078"];
const HELD_DEPENDENT = ["TW-CPI-0103"];
const HELD = [...HELD_WW, ...RECHECK_CHANGED, ...RECHECK_GONE, ...RECHECK_CONFLICT, ...HELD_DEPENDENT];
const GONE_RETIRED = ["TW-CPI-0005", "TW-CPI-0009", "TW-CPI-0017", "TW-CPI-0036", "TW-CPI-0044", "TW-CPI-0049", "TW-CPI-0062", "TW-CPI-0063", "TW-CPI-0064"];
const EXCLUDED = [...RETIRED, ...HELD];

describe("cash price snapshot", () => {
  it("has 213 weight-loss rows from 16 providers and none of the retired or held-out rows", () => {
    expect(snapshot.row_count).toBe(213);
    expect(snapshot.rows).toHaveLength(213);
    expect(snapshot.dataset_version).toBe("0.5");
    expect(snapshot.data_version).toBe("cpi-v0.5-mcp2");
    expect(snapshot.source_type).toBe("cash_price_index_dataset");
    expect(snapshot.snapshot_qa_status).toBe("FACT_QA_RE-REVIEW_FIX_APPLIED_PENDING_NARROW_CONFIRM");
    expect(new Set(snapshot.rows.map((r) => r.provider)).size).toBe(16);
    const ids = new Set(snapshot.rows.map((r) => r.record_id));
    for (const id of EXCLUDED) expect(ids.has(id)).toBe(false);
    expect(ids.size).toBe(213);
    expect(new Set(snapshot.rows.map((r) => r.treatment_area))).toEqual(new Set(["Weight Loss"]));
  });

  it("keeps every column as a plain string and sorts alphabetically", () => {
    for (const row of snapshot.rows) {
      expect(Object.keys(row)).toEqual(snapshot.columns);
      for (const value of Object.values(row)) expect(typeof value).toBe("string");
    }
    const providers = snapshot.rows.map((r) => r.provider.toLowerCase());
    expect(providers).toEqual([...providers].sort());
  });

  it("does not carry the WeightWatchers Med+ promo ids that are awaiting a re-check", () => {
    const text = JSON.stringify(snapshot.rows);
    expect(text).not.toMatch(/Black Friday offer: Core \$5/);
    for (const row of snapshot.rows) {
      expect(row.plan).not.toBe("Med+ membership fee");
      expect(row.plan).not.toBe("Med+ plan length options");
    }
  });
});

describe("getCashPrices", () => {
  it("returns attribution, dataset note, source_type, version and per-row stale flags", () => {
    const result = getCashPrices({ provider: "DudeMeds" }, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const d = result.data;
    expect(d.source_type).toBe("cash_price_index_dataset");
    expect(d.data_version).toBe("cpi-v0.5-mcp2");
    expect(d.dataset_note).toBe(
      "Snapshot of the TreatmentsWise US Online Telehealth Cash-Price Index v0.5 (213 of 241 rows; 14 retired rows withheld (5 WeightWatchers rows and 9 rows no longer found on the 2026-12-15 re-check), 14 rows held pending re-check or review). last_checked_date and source URLs updated from the 2026-12-15 re-check. Fact-QA reviewed; dataset DOI pending.",
    );
    expect(d.attribution.text).toBe("Data by TreatmentsWise");
    expect(d.total_matches).toBeGreaterThan(0);
    for (const row of d.rows) {
      expect(row.provider).toBe("DudeMeds");
      expect(row.source_url).toMatch(/^https?:\/\//);
      expect(typeof row.stale).toBe("boolean");
      expect(row.stale).toBe(String(row.last_checked_date) < "2026-11-15");
    }
    expect(d.available_providers).toHaveLength(16);
    const names = d.available_providers.map((p) => p.provider.toLowerCase());
    expect(names).toEqual([...names].sort());
  });

  it("matches providers case-insensitively and by fragment, and pages with next_offset", () => {
    const exact = getCashPrices({ provider: "dudemeds" }, NOW);
    const part = getCashPrices({ provider: "dude" }, NOW);
    expect(exact.ok && part.ok && exact.data.total_matches === part.data.total_matches).toBe(true);
    const first = getCashPrices({ limit: 10 }, NOW);
    expect(first.ok && first.data.returned).toBe(10);
    expect(first.ok && first.data.next_offset).toBe(10);
    const last = getCashPrices({ limit: 200, offset: 210 }, NOW);
    expect(last.ok && last.data.returned).toBe(3);
    expect(last.ok && last.data.next_offset).toBeNull();
    const none = getCashPrices({ provider: "no such provider" }, NOW);
    expect(none.ok && none.data.total_matches).toBe(0);
  });

  it("refuses other areas and never ranks", () => {
    const ed = getCashPrices({ area: "ED treatments" }, NOW);
    expect(ed.ok).toBe(false);
    if (!ed.ok) {
      expect(ed.error.error).toBe("area_not_available");
      expect(ed.error.attribution.text).toBe("Data by TreatmentsWise");
    }
    expect(getCashPrices({ area: "weight loss" }, NOW).ok).toBe(true);
    expect(getCashPrices({ area: "Weight-Loss-Treatments" }, NOW).ok).toBe(true);
    const ok = getCashPrices({ provider: "DudeMeds" }, NOW);
    if (ok.ok) {
      const { rows: _rows, field_notes: _notes, price_disclaimer: _pd, ...meta } = ok.data;
      expect(JSON.stringify(meta).toLowerCase()).not.toMatch(/cheapest|best price|top rated|\brank/);
    }
  });

  it("returns rows with no email or phone", () => {
    const text = JSON.stringify(snapshot.rows);
    expect(text).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    expect(text).not.toMatch(/(?<![\w$.\d])\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?![\w\d])/);
  });
});

describe("QA fixes (MCP-B1..B4, F1..F3)", () => {
  const payload = () => {
    const r = getCashPrices({ limit: 200 }, NOW);
    if (!r.ok) throw new Error("expected ok");
    return r.data;
  };

  it("B1: carries CC BY 4.0, the dataset attribution, citation and the changes note", () => {
    const d = payload();
    expect(d.license).toBe("CC BY 4.0");
    expect(d.license_url).toBe("https://creativecommons.org/licenses/by/4.0/");
    expect(d.dataset_attribution).toBe("TreatmentsWise (Madrank Digital). (2026). US Online Telehealth Cash-Price Index (Version 0.5).");
    expect(d.citation).toBe(
      "TreatmentsWise (Madrank Digital). (2026). US Online Telehealth Cash-Price Index (Version 0.5) [Data set]. License: CC BY 4.0. DOI: pending (not yet issued).",
    );
    expect(d.citation).not.toMatch(/XXXXXXX/);
    expect(d.changes_note).toBe(
      "28 of 241 rows withheld (14 retired: 5 WeightWatchers rows and 9 rows no longer found on the 2026-12-15 re-check; 14 rows held, see withheld.held_pending_recheck); last_checked_date updated to 2026-12-15 on 140 rows and source_url updated on 3 rows re-verified at a new URL on the 2026-12-15 re-check; per-row stale field added at request time; all other values verbatim.",
    );
    expect(d.license_scope).toMatch(/does not apply to the review-page tools/);
    expect(d.dataset.rows_in_snapshot).toBe(213);
    expect(d.dataset.rows_in_source_dataset).toBe(241);
    expect(d.dataset.withheld.retired_record_ids).toEqual([...RETIRED, ...GONE_RETIRED].sort());
    expect([...d.dataset.withheld.held_pending_recheck_record_ids].sort()).toEqual(HELD.filter((id) => !GONE_RETIRED.includes(id)).sort());
    expect(d.dataset.withheld.count).toBe(28);
    const reasons = Object.fromEntries(d.dataset.withheld.held_pending_recheck.map((h) => [h.record_id, h.reason]));
    // After the 2026-12-20 sheet writes, the changed rows are superseded; their replacements wait for QA.
    for (const id of RECHECK_CHANGED) expect(reasons[id]).toBe("superseded_pending_review_2026-12-15");
    // The gone rows are now retired, not held.
    for (const id of RECHECK_GONE) expect(reasons[id]).toBeUndefined();
    for (const id of RECHECK_GONE) expect(d.dataset.withheld.retired_record_ids).toContain(id);
    for (const id of RECHECK_CONFLICT) expect(reasons[id]).toBe("pending_recheck_conflict_2026-12-15");
    expect(reasons["TW-CPI-0186"]).toBe("held_pending_recheck_2026-12-15");
    for (const id of HELD_DEPENDENT) expect(reasons[id]).toBe("pending_recheck_dependent_2026-12-15");
  });

  it("B2: carries the price disclaimer verbatim", () => {
    expect(payload().price_disclaimer).toBe(
      "Advertised cash prices as recorded on each row's last_checked_date. Prices and promotions may have changed. Not a quote or offer, and insurance is not reflected. Confirm on the provider's site. calculated_total values are TreatmentsWise calculations, not provider-advertised prices. Do not add a restatement or partial-overlap row to the row it repeats. Not medical advice; not a ranking.",
    );
  });

  it("B3: serves codebook field notes, including the conflict=NO rows and the restatement count", () => {
    const fn = payload().field_notes as Record<string, any>;
    expect(fn.conflict.how_filled).toContain("conflict=NO");
    expect(fn.conflict.how_filled).toContain("the source did not record that other wording as withdrawn");
    expect(fn.conflict_no_with_conflicting_value_record_ids).toEqual(["TW-CPI-0208", "TW-CPI-0224", "TW-CPI-0238", "TW-CPI-0242"]);
    expect(fn.content_scope.how_filled).toContain("Limited rows should be used only within the recorded wording");
    expect(fn.calculated_total.definition).toMatch(/not a provider-advertised single price/);
    expect(fn.restates_record_id.how_filled).toMatch(/Do not sum this row/);
    expect(fn.do_not_double_count).toMatch(/Do not sum a restatement row/);
    expect(fn.restatement_rows_served).toHaveLength(5);
    expect(fn.restatement_rows_note).toContain("0200→0202 not served (retired).");
    expect(Object.keys(fn.flags)).toEqual(expect.arrayContaining(["content_scope_limited", "restatement_of_membership_price_do_not_double_count", "partial_amount_overlap_do_not_double_count", "calculated_total_not_recomputed", "treatmentswise_calculation_not_provider_advertised", "historical_expired_promo_2026-04-15"]));
    const used = new Set(snapshot.rows.flatMap((r) => r.flag.split(";").filter(Boolean)));
    for (const flag of used) expect(fn.flags[flag]).toBeTruthy();
    // conflict=NO rows really do carry a conflicting value in the data
    for (const id of fn.conflict_no_with_conflicting_value_record_ids) {
      const row = snapshot.rows.find((r) => r.record_id === id)!;
      expect(row.conflict).toBe("NO");
      expect(row.conflicting_value).not.toBe("");
    }
  });

  it("B4: holds TW-CPI-0186 and notes the WeightWatchers Med+ re-check; AF 600/601 are not added", () => {
    expect(snapshot.rows.some((r) => r.record_id === "TW-CPI-0186")).toBe(false);
    const ww = getCashPrices({ provider: "WeightWatchers" }, NOW);
    expect(ww.ok && ww.data.provider_notes).toEqual([
      { provider: "WeightWatchers Clinic", note: "Current WeightWatchers Clinic Med+ membership pricing was re-checked on 2026-12-14 and is pending a new record; no Med+ fee row is served yet." },
    ]);
    const dude = getCashPrices({ provider: "DudeMeds" }, NOW);
    expect(dude.ok && dude.data.provider_notes).toEqual([]);
    const text = JSON.stringify(snapshot.rows);
    expect(text).not.toMatch(/first three months/i);
  });

  it("TW-DB-REFRESH-002: holds the changed, gone and conflict rows, keeps source-moved rows, and holds no dependents silently", () => {
    const ids = new Set(snapshot.rows.map((r) => r.record_id));
    for (const id of [...RECHECK_CHANGED, ...RECHECK_GONE, ...RECHECK_CONFLICT]) expect(ids.has(id)).toBe(false);
    // AF 38, 112, 206: same price at a new URL, still served unchanged, with a row note.
    for (const id of ["TW-CPI-0150", "TW-CPI-0038", "TW-CPI-0011"]) expect(ids.has(id)).toBe(true);
    const r = getCashPrices({ limit: 200 }, NOW);
    expect(r.ok && r.data.row_notes.map((n) => n.record_id)).toEqual(["TW-CPI-0011", "TW-CPI-0012", "TW-CPI-0038", "TW-CPI-0150"]);
    const dude = getCashPrices({ provider: "DudeMeds" }, NOW);
    expect(dude.ok && dude.data.row_notes).toEqual([]);
    const mochi = getCashPrices({ provider: "Mochi Health" }, NOW);
    expect(mochi.ok && mochi.data.provider_notes[0].note).toMatch(/not served/);
    // nothing served restates a held or retired row
    for (const row of snapshot.rows) if (row.restates_record_id) expect(ids.has(row.restates_record_id)).toBe(true);
  });

  it("RR-B1/RR-F1: TW-CPI-0103 is held while AF46 (TW-CPI-0060) is held, found through the conflicting-value column (check regenerated for mcp2)", () => {
    const ids = new Set(snapshot.rows.map((r) => r.record_id));
    expect(ids.has("TW-CPI-0060")).toBe(false);
    expect(ids.has("TW-CPI-0103")).toBe(false);
    const check = JSON.parse(readFileSync(new URL("../data/cash-prices.v0.5.build-check.json", import.meta.url), "utf8"));
    expect(check.recheck_dependents_held).toEqual([
      { record_id: "TW-CPI-0103", references_a_held_conflict_row: true },
    ]);
    expect(check.data_version).toBe("cpi-v0.5-mcp2");
    // Mochi Health: 38 rows before, 37 now.
    const mochi = getCashPrices({ provider: "Mochi Health" }, NOW);
    expect(mochi.ok && mochi.data.total_matches).toBe(37);
    expect(snapshot.rows.filter((r) => r.conflict === "YES")).toHaveLength(6);
    expect(snapshot.rows.filter((r) => r.conflicting_value !== "")).toHaveLength(10);
  });

  it("RR-F2: 0011 and 0012 carry the note that the $1,899 card was not found on the re-check", () => {
    const sentence =
      "The $1,899 Zepbound card named in conflicting_value was not found on the 2026-12-15 re-check; that row (TW-CPI-0017) is retired.";
    const r = getCashPrices({ provider: "Hers", limit: 200 }, NOW);
    const notes = Object.fromEntries((r.ok ? r.data.row_notes : []).map((n) => [n.record_id, n.note]));
    expect(notes["TW-CPI-0012"]).toBe(sentence);
    expect(notes["TW-CPI-0011"]).toMatch(/^Same price re-verified 2026-12-15 at a new URL \(https:\/\/www\.forhers\.com\/[^)]+\); source_url now points to that URL\. /);
    expect(notes["TW-CPI-0011"].endsWith(sentence)).toBe(true);
    // the rows themselves stay verbatim
    for (const id of ["TW-CPI-0011", "TW-CPI-0012"]) {
      expect(snapshot.rows.find((x) => x.record_id === id)!.conflicting_value).toContain("$1,899");
    }
  });

  it("RR-N2/N3: the area error says Cash-Price Index snapshot, and the credit line is the CC BY one on cash prices only", () => {
    const ed = getCashPrices({ area: "ED" }, NOW);
    expect(!ed.ok && ed.error.message).toBe("Only weight-loss cash prices are in the Cash-Price Index snapshot so far. ED and other areas are not available yet.");
    const ok = getCashPrices({ provider: "DudeMeds" }, NOW);
    expect(ok.ok && ok.data.attribution.credit_request).toBe("Attribution required under CC BY 4.0: use dataset_attribution or citation.");
    expect(ok.ok && ok.data.attribution.text).toBe("Data by TreatmentsWise");
  });

  it("F1: no internal tab name or QA-passed claim in anything served, and source_type is renamed", () => {
    const d = payload();
    const { rows: _rows, ...meta } = d;
    const served = JSON.stringify(meta) + JSON.stringify(snapshot.rows);
    expect(served).not.toMatch(/APPROVED_FACTS|approved_facts|QA-passed|approved facts/i);
    expect(d.source_type).toBe("cash_price_index_dataset");
  });

  it("F3: reports newest and oldest last-checked dates, not data_as_of", () => {
    const d = payload() as unknown as Record<string, unknown>;
    expect(d.newest_last_checked_date).toBe("2026-12-15");
    expect(d.oldest_last_checked_date).toBe("2026-11-20");
    expect("data_as_of" in d).toBe(false);
    const none = getCashPrices({ provider: "no such provider" }, NOW);
    expect(none.ok && none.data.newest_last_checked_date).toBeNull();
    expect(none.ok && none.data.oldest_last_checked_date).toBeNull();
  });
});

describe("MCP tool and REST endpoint", () => {
  const fetcher: UpstreamFetcher = async (url) => ({ status: 404, body: "", headers: new Headers(), url });
  async function rpc(handler: (r: Request) => Promise<Response>, method: string, params: unknown, id = 1) {
    const res = await handler(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": "T/1" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      }),
    );
    const text = await res.text();
    const line = text.split("\n").find((l) => l.startsWith("data: "));
    return JSON.parse(line ? line.slice(6) : text);
  }

  it("lists get_cash_prices and answers it with a tagged credit link and one clean log line", async () => {
    const events: unknown[] = [];
    const service = new TreatmentsWise(new Upstream({ fetcher, sleep: async () => {} }), () => NOW);
    const handler = createTreatmentsWiseHandler(service, (e) => events.push(e)) as (r: Request) => Promise<Response>;
    const tools = (await rpc(handler, "tools/list", {})).result.tools.map((t: { name: string }) => t.name);
    expect(tools).toEqual(["list_categories", "search_providers", "get_provider_review", "compare_providers", "get_methodology", "get_cash_prices"]);
    const out = await rpc(handler, "tools/call", { name: "get_cash_prices", arguments: { provider: "DudeMeds", limit: 3 } }, 2);
    const body = JSON.parse(out.result.content[0].text);
    expect(body.returned).toBe(3);
    expect(body.source_type).toBe("cash_price_index_dataset");
    expect(new URL(body.attribution.url).searchParams.get("utm_campaign")).toBe("get_cash_prices");
    expect(body.attribution.credit_request).toBe("Attribution required under CC BY 4.0: use dataset_attribution or citation.");
    expect(events).toEqual([{ event: "mcp_tool_call", tool: "get_cash_prices", category: null, client: "t", outcome: "ok" }]);
    expect(JSON.stringify(events)).not.toContain("dudemeds");
  });

  it("serves /api/v1/cash-prices with CORS and ETag and validates parameters", async () => {
    const res = await cashRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices?provider=DudeMeds&limit=2"));
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("etag")).toBeTruthy();
    const body = await res.json();
    expect(body.returned).toBe(2);
    expect(body.data_version).toBe("cpi-v0.5-mcp2");
    expect(new URL(body.attribution.url).searchParams.get("utm_campaign")).toBe("api_cash_prices");
    expect(body.attribution.credit_request).toBe("Attribution required under CC BY 4.0: use dataset_attribution or citation.");
    const bad = await cashRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices?limit=abc"));
    expect(bad.status).toBe(400);
    const ed = await cashRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices?area=ed"));
    expect(ed.status).toBe(400);
    expect((await ed.json()).error).toBe("area_not_available");
    expect(cashOptions().status).toBe(204);
  });
});
