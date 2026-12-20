import { describe, expect, it, vi } from "vitest";
import { buildQueryLogRow, insertQueryLog, queryLogConfig, recordQueryLog } from "../src/query-log";

describe("query log", () => {
  it("builds the rpc payload and maps an unavailable area to a demand miss", () => {
    const row = buildQueryLogRow({
      surface: "mcp_tool",
      toolOrEndpoint: "get_cash_prices",
      clientKind: "cursor",
      userAgent: "cursor/1.0",
      area: "ED",
      provider: "Hims",
      format: "json",
      resultCount: 0,
      latencyMs: 12.4,
      statusCode: 400,
      outcome: "area_not_available",
    });
    expect(row).toEqual({
      p_surface: "mcp_tool",
      p_tool_or_endpoint: "get_cash_prices",
      p_client_kind: "cursor",
      p_user_agent: "cursor/1.0",
      p_category_id: "ed",
      p_provider_query: "Hims",
      p_filters: { area: "ED", format: "json", outcome: "area_not_available" },
      p_result_count: 0,
      p_latency_ms: 12,
      p_status_code: 400,
    });
    expect(JSON.stringify(row)).not.toMatch(/ip|authorization|cookie/i);
  });

  it("maps weight loss to the weight-loss category", () => {
    expect(buildQueryLogRow({
      surface: "rest_api",
      toolOrEndpoint: "/api/v1/cash-prices",
      area: "weight loss",
      resultCount: 213,
    }).p_category_id).toBe("weight-loss");
  });

  it("does nothing when any of the three settings is missing", async () => {
    expect(queryLogConfig({})).toBeNull();
    const full = {
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "publishable",
      MCP_LOG_INGEST_TOKEN: "ingest-token",
    };
    for (const missing of ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "MCP_LOG_INGEST_TOKEN"] as const) {
      const env = { ...full, [missing]: "" };
      expect(queryLogConfig(env), missing).toBeNull();
      const fetchImpl = vi.fn();
      await expect(insertQueryLog(buildQueryLogRow({
        surface: "rest_api",
        toolOrEndpoint: "/api/v1/cash-prices",
        resultCount: 1,
      }), { env, fetchImpl: fetchImpl as unknown as typeof fetch })).resolves.toBe("skipped");
      expect(fetchImpl).not.toHaveBeenCalled();
    }
    const fetchImpl = vi.fn();
    await expect(insertQueryLog(buildQueryLogRow({
      surface: "rest_api",
      toolOrEndpoint: "/api/v1/cash-prices",
      resultCount: 1,
    }), { env: {}, fetchImpl: fetchImpl as unknown as typeof fetch })).resolves.toBe("skipped");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts to the public rpc and swallows network failures", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    const row = buildQueryLogRow({ surface: "rest_api", toolOrEndpoint: "/api/v1/cash-prices.csv", resultCount: 0, area: "ED" });
    await expect(insertQueryLog(row, {
      env: { SUPABASE_URL: "https://example.supabase.co/", SUPABASE_PUBLISHABLE_KEY: "publishable", MCP_LOG_INGEST_TOKEN: "ingest-token" },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })).resolves.toBe("sent");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example.supabase.co/rest/v1/rpc/log_mcp_query");
    const body = JSON.parse(String(init.body));
    expect(body.p_result_count).toBe(0);
    expect(body.p_ingest_token).toBe("ingest-token");
    const headers = init.headers as Record<string, string>;
    expect(headers.apikey).toBe("publishable");
    expect(headers.authorization).toBe("Bearer publishable");

    const failing = vi.fn(async () => { throw new Error("network"); });
    await expect(insertQueryLog(row, {
      env: { SUPABASE_URL: "https://example.supabase.co", SUPABASE_PUBLISHABLE_KEY: "publishable", MCP_LOG_INGEST_TOKEN: "ingest-token" },
      fetchImpl: failing as unknown as typeof fetch,
    })).resolves.toBe("failed");
  });

  it("recordQueryLog returns immediately and never throws", () => {
    expect(() => recordQueryLog({
      surface: "mcp_tool",
      toolOrEndpoint: "get_cash_prices",
      resultCount: 0,
      area: "ED",
    })).not.toThrow();
  });
});
