import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GET as cashRoute } from "../app/api/v1/cash-prices/route";
import { GET as csvRoute } from "../app/api/v1/cash-prices.csv/route";
import { COMPOUNDED_NOTICE, NORMALIZED_COLUMNS, csvField, getCashPrices, snapshot } from "../src/cash-prices";
import { DISCLAIMER } from "../src/constants";
import { openApiDocument } from "../src/openapi";
import { createTreatmentsWiseHandler } from "../src/mcp";

const root = path.join(import.meta.dirname, "..");
const NOW = new Date("2026-12-20T12:00:00Z");
const normalized = JSON.parse(readFileSync(path.join(root, "data", "cash-prices.v0.5.normalized.json"), "utf8")) as {
  rows: Record<string, Record<string, unknown>>;
};

function allRows() {
  const rows: Array<Record<string, unknown>> = [];
  for (const offset of [0, 200]) {
    const res = getCashPrices({ limit: 200, offset }, NOW);
    if (!res.ok) throw new Error("unexpected error");
    rows.push(...(res.data.rows as unknown as Array<Record<string, unknown>>));
    if (offset === 0) var data = res.data;
  }
  return { data: data!, rows };
}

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
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

function splitComments(text: string) {
  const lines = text.split("\r\n");
  const comments = lines.filter((l) => l.startsWith("#"));
  const table = lines.filter((l) => !l.startsWith("#")).join("\r\n");
  return { comments, table };
}

async function rpc(method: string, params: unknown) {
  const handler = createTreatmentsWiseHandler();
  const res = await handler(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": "T/1" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const text = await res.text();
  const line = text.split("\n").find((l) => l.startsWith("data: "));
  return JSON.parse(line ? line.slice(6) : text);
}

const LEAK = /APPROVED_FACTS|approved_facts|RESEARCH_STAGING|research_staging|\bAF\s?#?\d+|af_sheet_row|MANUAL_REVIEW|SOURCE_VERIFIED|ContentSafe|pending_qa|tw_internal|QA-passed/i;

describe("Fact QA v1.3 fixes: leaks (B2, F4, F11)", () => {
  it("served JSON has no sheet row ids or internal terms", async () => {
    const res = await cashRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices?limit=200"));
    const a = await res.text();
    const res2 = await cashRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices?limit=200&offset=200"));
    const b = await res2.text();
    expect(a + b).not.toMatch(LEAK);
    expect(a).not.toMatch(/P1 resolution/);
    const mcp = await rpc("tools/call", { name: "get_cash_prices", arguments: { limit: 200 } });
    expect(mcp.result.content[0].text).not.toMatch(LEAK);
  });

  it("CSV exports (HTTP and MCP) and OpenAPI have no sheet row ids or internal terms", async () => {
    const csv = await (await csvRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices.csv"))).text();
    const mcp = await rpc("tools/call", { name: "get_cash_prices", arguments: { format: "csv" } });
    const openapi = await JSON.stringify(openApiDocument());
    for (const text of [csv, mcp.result.content[0].text as string, openapi]) expect(text).not.toMatch(LEAK);
    const reasons = snapshot.withheld.held_pending_recheck.filter((h) => h.reason.startsWith("superseded")).map((h) => h.reason);
    expect(reasons).toHaveLength(10);
    for (const r of reasons) expect(r).toBe("superseded_pending_review_2026-12-15");
  });

  it("repo data files carry no internal sheet terms", () => {
    for (const f of readdirSync(path.join(root, "data"))) {
      if (!f.endsWith(".json")) continue;
      const text = readFileSync(path.join(root, "data", f), "utf8");
      expect(text, f).not.toMatch(/approved_facts|APPROVED_FACTS|af_sheet_row|tw_internal|\bAF \d+|MANUAL_REVIEW|SOURCE_VERIFIED|ContentSafe/);
    }
    expect(readdirSync(path.join(root, "data"))).not.toContain("cash-prices.v0.5.refresh-2026-12-20.json");
    const excluded = JSON.parse(readFileSync(path.join(root, "data", "cash-prices.v0.5.excluded.json"), "utf8")) as Array<Record<string, unknown>>;
    for (const e of excluded) expect(Object.keys(e).sort()).toEqual(["reason", "record_id"]);
  });
});

describe("Fact QA v1.3 fixes: CSV disclaimers and notes (B1, F12)", () => {
  it("HTTP CSV carries disclaimer headers and leading comment lines", async () => {
    const res = await csvRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices.csv"));
    expect(res.headers.get("x-disclaimer")).toBe(DISCLAIMER);
    expect(res.headers.get("x-price-disclaimer")).toContain("Not a quote or offer");
    expect(res.headers.get("x-compounded-notice")).toBe(COMPOUNDED_NOTICE);
    expect(res.headers.get("link")).toContain('rel="describedby"');
    const { comments, table } = splitComments(await res.text());
    const joined = comments.join("\n");
    expect(joined).toContain("# Disclaimer: " + DISCLAIMER);
    expect(joined).toContain("# Price disclaimer: ");
    expect(joined).toContain("# Compounded medications: " + COMPOUNDED_NOTICE);
    expect(joined).toContain("# Field notes: ");
    expect(joined).toContain("# Withheld: 28 of 241 rows are not served (14 retired, 14 held)");
    expect(joined).toContain("# Provider note Hers: Some Hers rows were retired");
    expect(joined).toContain("# Row note TW-CPI-0011: ");
    const parsed = parseCsv(table);
    expect(parsed).toHaveLength(214);
    expect(parsed[0].slice(-3)).toEqual(["is_compounded", "stale", "row_note"]);
    const noteCol = parsed[0].indexOf("row_note");
    const r0011 = parsed.find((r) => r[0] === "TW-CPI-0011")!;
    expect(r0011[noteCol]).toContain("source_url now points to that URL.");
    expect(parsed.find((r) => r[0] === "TW-CPI-0210")![noteCol]).toBe("");
  });

  it("MCP CSV carries the same comment lines", async () => {
    const mcp = await rpc("tools/call", { name: "get_cash_prices", arguments: { format: "csv" } });
    const text = (mcp.result.content[0].text as string).replace(/\r\n/g, "\n");
    const comments = text.split("\n").filter((l) => l.startsWith("#")).join("\n");
    expect(comments).toContain("# Disclaimer: " + DISCLAIMER);
    expect(comments).toContain("# Price disclaimer: ");
    expect(comments).toContain("not FDA-approved");
    expect(comments).toContain("# Withheld: 28 of 241");
    expect(comments).toContain("# Row note TW-CPI-0150: ");
    expect(comments).toContain("# Provider note WeightWatchers Clinic: ");
  });

  it("filtered CSV keeps only the notes for the returned rows", async () => {
    const res = await csvRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices.csv?provider=DudeMeds"));
    const { comments } = splitComments(await res.text());
    expect(comments.join("\n")).not.toContain("# Row note");
    expect(comments.join("\n")).not.toContain("# Provider note");
    expect(comments.join("\n")).toContain("# Disclaimer:");
  });

  it("documents CSV comment lines and disclaimer headers in OpenAPI", () => {
    const doc = openApiDocument() as unknown as { paths: Record<string, { get: { description: string; responses: Record<string, { headers?: Record<string, unknown> }> } }> };
    const csv = doc.paths["/cash-prices.csv"].get;
    expect(csv.description).toContain("comment lines");
    expect(csv.description).toContain("row_note");
    expect(csv.description).toContain("not FDA-approved");
    const headers = csv.responses["200"].headers!;
    for (const h of ["X-Disclaimer", "X-Price-Disclaimer", "X-Compounded-Notice"]) expect(headers[h]).toBeTruthy();
  });

  it("JSON payload has the compounded notice and is_compounded per row", () => {
    const { data, rows } = allRows();
    expect((data as unknown as Record<string, unknown>).compounded_notice).toBe(COMPOUNDED_NOTICE);
    const compounded = rows.filter((r) => r.medication_class === "COMPOUNDED");
    expect(compounded).toHaveLength(45);
    for (const r of rows) expect(r.is_compounded).toBe(r.medication_class === "COMPOUNDED");
  });
});

describe("Fact QA v1.3 fixes: csvField (F10)", () => {
  it("quotes values with real CR, LF or CRLF", () => {
    expect(csvField("a\nb")).toBe('"a\nb"');
    expect(csvField("a\rb")).toBe('"a\rb"');
    expect(csvField("a\r\nb")).toBe('"a\r\nb"');
    expect(csvField("barn")).toBe("barn");
    expect(csvField("back\\slash")).toBe("back\\slash");
    const parsed = parseCsv('x,y\r\n' + csvField("line1\nline2") + "," + csvField('q"\r') + "\r\n");
    expect(parsed[1]).toEqual(["line1\nline2", 'q"\r']);
  });
});

describe("Fact QA v1.3 fixes: normalized amounts and provider facts (B3, B4, F1-F7)", () => {
  it("B4: serves an amount only when normalization_status is auto or reviewed", () => {
    let withAmount = 0;
    for (const [id, n] of Object.entries(normalized.rows)) {
      if (n.normalization_status !== "auto" && n.normalization_status !== "reviewed") {
        expect(n.amount_usd, id).toBeNull();
        expect(n.amount_max_cents, id).toBeNull();
        expect(n.amount_is_from, id).toBe(false);
      }
      if (n.amount_usd !== null) withAmount++;
    }
    for (const id of ["0121", "0128", "0136", "0145", "0022", "0053", "0077", "0113", "0228"]) expect(normalized.rows["TW-CPI-" + id].amount_usd, id).toBeNull();
    expect(withAmount).toBe(72);
  });

  it("F1: promo, limited-time, manufacturer-offer and effective-monthly rows are not auto", () => {
    const byId = new Map(snapshot.rows.map((r) => [r.record_id, r]));
    for (const id of ["0189", "0168", "0169", "0171", "0173", "0179", "0180", "0230"]) {
      expect(normalized.rows["TW-CPI-" + id].normalization_status, id).toBe("needs_review");
      expect(normalized.rows["TW-CPI-" + id].price_phase, id).not.toBeNull();
    }
    expect(normalized.rows["TW-CPI-0230"].price_phase).toBe("prepaid");
    expect(normalized.rows["TW-CPI-0189"].price_phase).toBe("manufacturer_promo");
    for (const [id, n] of Object.entries(normalized.rows)) {
      const r = byId.get(id)!;
      if (["EFFECTIVE_MONTHLY", "MANUFACTURER_PROMO", "INTRO_PROMO"].includes(r.price_type) || /limited-time|manufacturer offer/i.test(r.plan)) {
        expect(n.normalization_status, id).not.toBe("auto");
      }
    }
  });

  it("F3: amount_scope is set on every row with a valid value", () => {
    const scopes = ["medication_only", "membership_only", "all_in", "calculated_total", "fee", "unknown"];
    for (const [id, n] of Object.entries(normalized.rows)) expect(scopes, id).toContain(n.amount_scope);
    expect(normalized.rows["TW-CPI-0075"].amount_scope).toBe("medication_only");
    expect(normalized.rows["TW-CPI-0051"].amount_scope).toBe("membership_only");
    expect(normalized.rows["TW-CPI-0163"].amount_scope).toBe("calculated_total");
    expect(normalized.rows["TW-CPI-0149"].amount_scope).toBe("fee");
    expect(NORMALIZED_COLUMNS).toContain("amount_scope");
  });

  it("B3: Hers HSA/FSA conflict statement is not served", () => {
    const { rows } = allRows();
    const hers = rows.filter((r) => r.provider === "Hers");
    expect(hers).toHaveLength(22);
    for (const r of hers) {
      expect(r.hsa_fsa_eligible).toBe("unknown");
      expect(r.hsa_fsa_flag).toBe("conflict");
      expect(r.hsa_fsa_note).toBe("");
    }
  });

  it("F4/F5: public states labels, no P1 wording, no researcher commentary or physician names", () => {
    const { rows } = allRows();
    for (const r of rows) {
      if (r.states_served_label !== "") expect(["States served", "States not served", "State availability"]).toContain(r.states_served_label);
      expect(String(r.states_served)).not.toMatch(/P1|Dr |physician|No complete include\/exclude|no public all-50-states/i);
    }
    expect(rows.find((r) => r.provider === "Maximus")!.states_served_label).toBe("States not served");
    expect(rows.find((r) => r.provider === "Ro")!.states_served).toBe("Certain Services only available in certain states; US-only");
  });

  it("F6: HSA/FSA scope and definitions", () => {
    const { data, rows } = allRows();
    expect(rows.find((r) => r.provider === "WeightWatchers Clinic")!.hsa_fsa_scope).toBe("membership only (not medication)");
    expect(rows.find((r) => r.provider === "Hims")!.hsa_fsa_scope).toBe("medication fee eligible; membership fee not eligible");
    const notes = (data.field_notes as { normalized_fields: Record<string, string> }).normalized_fields;
    expect(notes.hsa_fsa_eligible).toContain("reimbursement_only: the provider does not accept FSA/HSA cards");
    expect(notes.hsa_fsa_eligible).toContain("partial: some charges are eligible");
    expect(notes.states_served).toContain("as recorded by TreatmentsWise");
  });

  it("F7: provider facts carry their own stale flags", () => {
    const { rows } = allRows();
    const hims = rows.find((r) => r.provider === "Hims")!;
    expect(hims.states_served_last_checked).toBe("2026-09-24");
    expect(hims.states_served_stale).toBe(true);
    expect(hims.consult_mode_stale).toBe(true);
    const maximus = rows.find((r) => r.provider === "Maximus")!;
    expect(maximus.states_served_last_checked).toBe("2026-11-02");
    expect(maximus.states_served_stale).toBe(true); // 48 days old on 2026-12-20
    const mochi = rows.find((r) => r.provider === "Mochi Health")!;
    expect(mochi.states_served_stale).toBeNull();
    expect(mochi.consult_mode_flag).toBe("not_classified");
  });
});
