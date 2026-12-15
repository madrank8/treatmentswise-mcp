import { describe, expect, it } from "vitest";
import { GET as cashRoute, OPTIONS as cashOptions } from "../app/api/v1/cash-prices/route";
import { CASH_PRICE_NOTE, getCashPrices, snapshot } from "../src/cash-prices";
import { createTreatmentsWiseHandler } from "../src/mcp";
import { TreatmentsWise } from "../src/service";
import { Upstream, type UpstreamFetcher } from "../src/upstream";

const NOW = new Date("2026-12-15T12:00:00Z");
const EXCLUDED = ["TW-CPI-0200", "TW-CPI-0201", "TW-CPI-0202", "TW-CPI-0204", "TW-CPI-0205"];

describe("cash price snapshot", () => {
  it("has 236 weight-loss rows from 16 providers and none of the retired or held-out rows", () => {
    expect(snapshot.row_count).toBe(236);
    expect(snapshot.rows).toHaveLength(236);
    expect(snapshot.dataset_version).toBe("0.5");
    expect(snapshot.data_version).toBe("cpi-v0.5-mcp1");
    expect(snapshot.source_type).toBe("approved_facts_dataset");
    expect(snapshot.snapshot_qa_status).toBe("PENDING_FACT_QA_CONFIRMATION");
    expect(new Set(snapshot.rows.map((r) => r.provider)).size).toBe(16);
    const ids = new Set(snapshot.rows.map((r) => r.record_id));
    for (const id of EXCLUDED) expect(ids.has(id)).toBe(false);
    expect(ids.size).toBe(236);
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
    expect(d.source_type).toBe("approved_facts_dataset");
    expect(d.data_version).toBe("cpi-v0.5-mcp1");
    expect(d.dataset_note).toBe(CASH_PRICE_NOTE);
    expect(CASH_PRICE_NOTE).toBe("Snapshot of TreatmentsWise APPROVED_FACTS (QA-passed v0.5); dataset DOI pending.");
    expect(d.attribution.text).toBe("Data by TreatmentsWise");
    expect(d.dataset.qa_status).toBe("PENDING_FACT_QA_CONFIRMATION");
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
    const last = getCashPrices({ limit: 200, offset: 230 }, NOW);
    expect(last.ok && last.data.returned).toBe(6);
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
      const { rows: _rows, ...meta } = ok.data;
      expect(JSON.stringify(meta).toLowerCase()).not.toMatch(/cheapest|best price|top rated|\brank/);
    }
  });

  it("returns rows with no email or phone", () => {
    const text = JSON.stringify(snapshot.rows);
    expect(text).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    expect(text).not.toMatch(/(?<![\w$.\d])\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?![\w\d])/);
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
    expect(body.source_type).toBe("approved_facts_dataset");
    expect(new URL(body.attribution.url).searchParams.get("utm_campaign")).toBe("get_cash_prices");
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
    expect(body.data_version).toBe("cpi-v0.5-mcp1");
    expect(new URL(body.attribution.url).searchParams.get("utm_campaign")).toBe("api_cash_prices");
    const bad = await cashRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices?limit=abc"));
    expect(bad.status).toBe(400);
    const ed = await cashRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices?area=ed"));
    expect(ed.status).toBe(400);
    expect((await ed.json()).error).toBe("area_not_available");
    expect(cashOptions().status).toBe(204);
  });
});
