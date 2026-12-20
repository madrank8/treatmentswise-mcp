import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GET as cashRoute } from "../app/api/v1/cash-prices/route";
import { GET as csvRoute } from "../app/api/v1/cash-prices.csv/route";
import { NORMALIZED_COLUMNS, csvField, getCashPrices, snapshot } from "../src/cash-prices";
import { SERVER_VERSION } from "../src/constants";
import { DATA_VERSION } from "../src/enrich";
import { openApiDocument } from "../src/openapi";
import { CANONICAL_PROVIDERS, providerForReview, resolveProvider } from "../src/providers";

const root = path.join(import.meta.dirname, "..");
const normalized = JSON.parse(readFileSync(path.join(root, "data", "cash-prices.v0.5.normalized.json"), "utf8")) as {
  snapshot_sha256: string;
  rows: Record<string, Record<string, unknown>>;
};

function allRows() {
  const res = getCashPrices({ limit: 200 }, new Date("2026-12-20T12:00:00Z"));
  if (!res.ok) throw new Error("unexpected error");
  const rows = [...res.data.rows];
  const second = getCashPrices({ limit: 200, offset: 200 }, new Date("2026-12-20T12:00:00Z"));
  if (!second.ok) throw new Error("unexpected error");
  rows.push(...second.data.rows);
  return { data: res.data, rows };
}

/** Minimal RFC 4180 parser for checking the export. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\r" && text[i + 1] === "\n") { row.push(field); rows.push(row); row = []; field = ""; i++; }
    else field += c;
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

describe("version 1.3.0", () => {
  it("is 1.3.0 and mcp-1.3.0", () => {
    expect(SERVER_VERSION).toBe("1.3.0");
    expect(DATA_VERSION).toBe("mcp-1.3.0");
    expect(openApiDocument().info.version).toBe("1.3.0");
  });
});

describe("provider crosswalk", () => {
  it("maps Peter MD, PeterMD and petermd to peter-md", () => {
    for (const name of ["Peter MD", "PeterMD", "petermd", "peter-md"]) {
      expect(resolveProvider(name)?.canonical_slug).toBe("peter-md");
    }
    expect(resolveProvider("PeterMD")?.display_name).toBe("Peter MD");
    expect(providerForReview("testosterone-replacement-therapy", "petermd")?.canonical_slug).toBe("peter-md");
  });

  it("maps the review slugs hone and titan", () => {
    expect(providerForReview("testosterone-replacement-therapy", "hone")?.canonical_slug).toBe("hone-health");
    expect(resolveProvider("hone")?.display_name).toBe("Hone Health");
    expect(providerForReview("testosterone-replacement-therapy", "titan")?.canonical_slug).toBe("titan");
    expect(resolveProvider("Keeps TRT (legacy Titan page)")?.canonical_slug).toBe("titan");
  });

  it("has unique canonical slugs and no alias shared by two providers", () => {
    const slugs = CANONICAL_PROVIDERS.map((p) => p.canonical_slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const p of CANONICAL_PROVIDERS) expect(p.canonical_slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    for (const row of snapshot.rows) expect(resolveProvider(row.provider)?.canonical_slug).toBeTruthy();
  });

  it("adds provider_slug to cash-price rows and lets the provider filter use slugs and aliases", () => {
    const { data, rows } = allRows();
    expect(rows).toHaveLength(213);
    const peter = rows.filter((r) => r.provider === "Peter MD");
    expect(peter.length).toBeGreaterThan(0);
    for (const r of peter) expect(r.provider_slug).toBe("peter-md");
    expect(data.provider_crosswalk).toHaveLength(16);
    expect(JSON.stringify(data)).not.toMatch(/approved_facts|APPROVED_FACTS/);
    for (const q of ["petermd", "PeterMD", "peter-md"]) {
      const res = getCashPrices({ provider: q, limit: 200 });
      expect(res.ok && res.data.total_matches).toBe(peter.length);
    }
    const hone = getCashPrices({ provider: "hone", limit: 200 });
    const honeName = getCashPrices({ provider: "Hone Health", limit: 200 });
    expect(hone.ok && honeName.ok && hone.data.total_matches).toBe(honeName.ok ? honeName.data.total_matches : -1);
  });
});

describe("normalized amounts, units and provider facts", () => {
  it("matches the committed snapshot and covers every served row", () => {
    const sha = createHash("sha256").update(readFileSync(path.join(root, "data", "cash-prices.v0.5.json"))).digest("hex");
    expect(normalized.snapshot_sha256).toBe(sha);
    expect(Object.keys(normalized.rows).sort()).toEqual(snapshot.rows.map((r) => r.record_id).sort());
  });

  it("keeps the 28 dataset columns unchanged and adds the normalized fields", () => {
    const { rows } = allRows();
    for (const row of rows) {
      const original = snapshot.rows.find((r) => r.record_id === row.record_id)!;
      for (const c of snapshot.columns) expect(row[c]).toBe(original[c]);
      for (const c of NORMALIZED_COLUMNS) expect(c in row).toBe(true);
    }
  });

  it("uses only v2 units and statuses, and never fills an amount without a written number", () => {
    const units = ["per_month", "per_term", "one_time", "per_fill", "per_dose", "per_visit", "per_supply", "unknown"];
    const byId = new Map(snapshot.rows.map((r) => [r.record_id, r]));
    for (const [id, n] of Object.entries(normalized.rows)) {
      expect(units).toContain(n.unit);
      expect(["auto", "reviewed", "needs_review", "not_normalizable"]).toContain(n.normalization_status);
      if (n.amount_usd !== null) {
        const src = byId.get(id)!;
        const text = (src.advertised_cash_price || src.calculated_total).replace(/,/g, "");
        const amount = Number(n.amount_usd);
        const written = text.includes("$" + amount) || text.includes("$" + amount.toFixed(2));
        expect(written, id + " amount " + amount + " not written in: " + text).toBe(true);
      }
      if (n.amount_max_cents !== null) expect(n.amount_usd).not.toBeNull();
    }
  });

  it("parses ranges as low end plus high end in cents, and leaves multi-amount rows null", () => {
    const r = normalized.rows;
    expect(r["TW-CPI-0100"].amount_usd).toBe(60);
    expect(r["TW-CPI-0100"].amount_max_cents).toBe(9900);
    expect(r["TW-CPI-0100"].unit).toBe("per_month");
    expect(r["TW-CPI-0104"].amount_usd).toBeNull();
    expect(r["TW-CPI-0020"].amount_usd).toBeNull();
    expect(r["TW-CPI-0216"].amount_usd).toBeNull();
  });

  it("uses the leading total of a calculated row and keeps a missing unit unknown", () => {
    const r = normalized.rows;
    expect(r["TW-CPI-0163"].amount_usd).toBe(298);
    expect(r["TW-CPI-0163"].unit).toBe("per_month");
    // Month 1 totals: same rule for Ro, Hers and Hims (intro, per_month, needs_review until reviewed, so amount null).
    for (const id of ["TW-CPI-0162", "TW-CPI-0166", "TW-CPI-0172", "TW-CPI-0176", "TW-CPI-0022", "TW-CPI-0024", "TW-CPI-0026", "TW-CPI-0053", "TW-CPI-0055", "TW-CPI-0057"]) {
      expect(r[id].price_phase, id).toBe("intro");
      expect(r[id].unit, id).toBe("per_month");
      expect(r[id].normalization_status, id).toBe("needs_review");
      expect(r[id].amount_usd, id).toBeNull();
    }
    expect(r["TW-CPI-0121"].unit).toBe("unknown");
  });

  it("joins states, FSA/HSA and video-visit facts without classifying open conflicts", () => {
    const { rows } = allRows();
    const of = (provider: string) => rows.find((r) => r.provider === provider)!;
    expect(of("Hims").hsa_fsa_eligible).toBe("partial");
    expect(of("Ro").hsa_fsa_eligible).toBe("reimbursement_only");
    expect(of("Hers").hsa_fsa_eligible).toBe("unknown");
    expect(of("Hers").hsa_fsa_flag).toBe("conflict");
    expect(of("Hims").consult_mode).toBe("state_dependent");
    expect(of("Hers").consult_mode).toBe("state_dependent");
    expect(of("Ro").consult_mode).toBe("unknown");
    expect(of("Mochi Health").states_served).toBe("");
    expect(of("Mochi Health").states_served_flag).toBe("not_published");
    expect(String(of("DudeMeds").states_served)).toContain("Alabama");
    expect(of("Maximus").states_served_flag).toBe("resolved_conflict_recorded");
    const withStates = new Set(rows.filter((r) => r.states_served !== "").map((r) => r.provider));
    expect(withStates.size).toBe(11);
  });
});

describe("CSV export", () => {
  it("escapes fields per RFC 4180", () => {
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField("line1\nline2")).toBe('"line1\nline2"');
    expect(csvField(null)).toBe("");
    expect(csvField(false)).toBe("false");
  });

  it("serves all 213 rows from /api/v1/cash-prices.csv with CORS, ETag and CC BY 4.0 headers", async () => {
    const res = await csvRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices.csv"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("etag")).toBeTruthy();
    expect(res.headers.get("cache-control")).toContain("public");
    expect(res.headers.get("x-license")).toBe("CC BY 4.0");
    expect(res.headers.get("link")).toContain("creativecommons.org/licenses/by/4.0/");
    expect(res.headers.get("x-dataset-attribution")).toContain("TreatmentsWise");
    const text = await res.text();
    expect(text).not.toMatch(/APPROVED_FACTS|approved_facts|QA-passed/i);
    const parsed = parseCsv(text.split("\r\n").filter((l) => !l.startsWith("#")).join("\r\n"));
    expect(parsed).toHaveLength(214);
    expect(parsed[0]).toEqual([...snapshot.columns, ...NORMALIZED_COLUMNS, "is_compounded", "stale", "row_note"]);
    const ids = parsed.slice(1).map((r) => r[0]);
    expect(new Set(ids).size).toBe(213);
    expect(res.headers.get("x-row-count")).toBe("213");
    const again = await csvRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices.csv", { headers: { "if-none-match": res.headers.get("etag")! } }));
    expect(again.status).toBe(304);
  });

  it("serves CSV from ?format=csv, keeps JSON by default, and rejects other formats", async () => {
    const csv = await cashRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices?format=csv&provider=petermd"));
    expect(csv.headers.get("content-type")).toContain("text/csv");
    const rows = parseCsv((await csv.text()).split("\r\n").filter((l) => !l.startsWith("#")).join("\r\n")).slice(1);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r[1]).toBe("Peter MD");
    const json = await cashRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices"));
    expect(json.headers.get("content-type")).toContain("application/json");
    const bad = await cashRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices?format=xml"));
    expect(bad.status).toBe(400);
  });

  it("documents the CSV route in OpenAPI", () => {
    const doc = openApiDocument() as unknown as { paths: Record<string, unknown> };
    expect(doc.paths["/cash-prices.csv"]).toBeTruthy();
  });
});
