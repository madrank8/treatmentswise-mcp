import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GET as csvRoute } from "../app/api/v1/cash-prices.csv/route";
import { snapshot } from "../src/cash-prices";
import { API_BASE, openApiDocument } from "../src/openapi";

const root = path.join(import.meta.dirname, "..");
const normalized = JSON.parse(readFileSync(path.join(root, "data", "cash-prices.v0.5.normalized.json"), "utf8")) as {
  rows: Record<string, Record<string, unknown>>;
};
const byId = new Map(snapshot.rows.map((r) => [r.record_id, r]));

describe("Fact QA confirm residuals R1-R6", () => {
  it("R1: the CSV Link describedby URL is on the API host", async () => {
    const res = await csvRoute(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices.csv"));
    const link = res.headers.get("link") ?? "";
    const m = link.match(/<([^>]+)>;\s*rel="describedby"/);
    expect(m).toBeTruthy();
    expect(new URL(m![1]).host).toBe(new URL(API_BASE).host);
    expect(m![1]).toBe(API_BASE + "/openapi.json");
    expect(link).not.toContain("https://treatmentswise.com/api/v1");
    const text = await res.text();
    expect(text).toContain("# Field notes: see /api/v1/cash-prices (JSON) field_notes");
    expect(JSON.stringify(openApiDocument())).not.toContain("https://treatmentswise.com/api/v1/openapi.json");
  });

  it("R2: promo rows 0134, 0146 and 0208 are needs_review with price_phase promo and no amount", () => {
    for (const id of ["TW-CPI-0134", "TW-CPI-0146", "TW-CPI-0208"]) {
      const n = normalized.rows[id];
      expect(n.normalization_status, id).toBe("needs_review");
      expect(n.price_phase, id).toBe("promo");
      expect(n.amount_usd, id).toBeNull();
      expect(n.amount_max_cents, id).toBeNull();
    }
  });

  it("R3: amount_scope corrections", () => {
    const n = normalized.rows;
    for (const id of ["0003", "0006", "0018", "0021", "0030", "0034", "0045", "0052", "0119", "0203", "0226", "0244"]) {
      expect(byId.get("TW-CPI-" + id)!.price_type).toBe("NOT_APPLICABLE");
      expect(n["TW-CPI-" + id].amount_scope, id).toBe("unknown");
    }
    for (const r of snapshot.rows) if (r.price_type === "NOT_APPLICABLE") expect(n[r.record_id].amount_scope, r.record_id).toBe("unknown");
    expect(n["TW-CPI-0238"].amount_scope).toBe("all_in");
    expect(n["TW-CPI-0239"].amount_scope).toBe("all_in");
    expect(n["TW-CPI-0221"].amount_scope).toBe("membership_only");
    expect(n["TW-CPI-0244"].amount_scope).toBe("unknown");
    expect(["all_in", "unknown"]).toContain(n["TW-CPI-0242"].amount_scope);
  });

  it("R4: no physician names or refresh script in the public repo", () => {
    expect(existsSync(path.join(root, "scripts", "refresh-cash-prices-2026-12-20.py"))).toBe(false);
    for (const dir of ["scripts", "src", "data", "app"]) {
      const walk = (d: string): string[] =>
        readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
      for (const f of walk(path.join(root, dir))) {
        const text = readFileSync(f, "utf8");
        expect(text, f).not.toMatch(/Shellenberger|Serota|refresh-cash-prices-2026-12-20/);
      }
    }
  });

  it("R5: OpenAPI defines reimbursement_only and partial", () => {
    const doc = openApiDocument() as unknown as { components: { schemas: { CashPriceRow: { properties: Record<string, { description?: string }> } } } };
    const d = doc.components.schemas.CashPriceRow.properties.hsa_fsa_eligible.description ?? "";
    expect(d).toContain("reimbursement_only: the provider does not accept FSA/HSA cards");
    expect(d).toContain("partial: some charges are eligible");
  });

  it("R6: conflict=YES rows never serve an auto amount", () => {
    const conflicted = snapshot.rows.filter((r) => r.conflict === "YES");
    expect(conflicted.length).toBeGreaterThan(0);
    for (const r of conflicted) {
      const n = normalized.rows[r.record_id];
      expect(n.normalization_status, r.record_id).not.toBe("auto");
      expect(n.amount_usd, r.record_id).toBeNull();
    }
    for (const id of ["TW-CPI-0011", "TW-CPI-0012", "TW-CPI-0016"]) expect(normalized.rows[id].normalization_status).toBe("needs_review");
  });
});
