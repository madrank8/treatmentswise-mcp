/**
 * Best-effort demand telemetry for tw_internal.mcp_query_logs.
 *
 * tw_internal is not exposed through the Data API, so inserts go through the
 * SECURITY DEFINER function public.log_mcp_query (service role only).
 * Missing configuration is a no-op. Failures never throw and never delay a response.
 * No IP address, authorization header, or other personal data is sent.
 */

export type QuerySurface = "mcp_tool" | "rest_api";

export interface QueryLogInput {
  surface: QuerySurface;
  toolOrEndpoint: string;
  clientKind?: string | null;
  userAgent?: string | null;
  area?: string | null;
  provider?: string | null;
  format?: string | null;
  resultCount: number;
  latencyMs?: number | null;
  statusCode?: number | null;
  outcome?: string | null;
}

export interface QueryLogRow {
  p_surface: QuerySurface;
  p_tool_or_endpoint: string;
  p_client_kind: string | null;
  p_user_agent: string | null;
  p_category_id: string | null;
  p_provider_query: string | null;
  p_filters: Record<string, string>;
  p_result_count: number;
  p_latency_ms: number | null;
  p_status_code: number | null;
}

const AREA_TO_CATEGORY: Record<string, string> = {
  weightloss: "weight-loss",
  weightlosstreatments: "weight-loss",
  ed: "ed",
  erectiledysfunction: "ed",
  edtreatments: "ed",
  hairloss: "hair",
  hair: "hair",
  trt: "testosterone",
  testosterone: "testosterone",
  hrt: "hormone",
  hormonetherapy: "hormone",
  bloodtesting: "blood",
  blood: "blood",
  wellness: "wellness",
};

const TIMEOUT_MS = 1500;

function norm(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function clip(value: string | null | undefined, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, max);
}

export function categoryIdForArea(area: string | null | undefined): string | null {
  if (!area) return null;
  return AREA_TO_CATEGORY[norm(area)] ?? null;
}

export function buildQueryLogRow(input: QueryLogInput): QueryLogRow {
  const filters: Record<string, string> = {};
  const area = clip(input.area, 40);
  const format = clip(input.format, 16);
  const outcome = clip(input.outcome, 32);
  if (area) filters.area = area;
  if (format) filters.format = format;
  if (outcome) filters.outcome = outcome;
  const count = Number.isFinite(input.resultCount) ? Math.max(0, Math.floor(input.resultCount)) : 0;
  return {
    p_surface: input.surface,
    p_tool_or_endpoint: clip(input.toolOrEndpoint, 80) ?? "unknown",
    p_client_kind: clip(input.clientKind, 48),
    p_user_agent: clip(input.userAgent, 80),
    p_category_id: categoryIdForArea(input.area),
    p_provider_query: clip(input.provider, 80),
    p_filters: filters,
    p_result_count: count,
    p_latency_ms: input.latencyMs == null || !Number.isFinite(input.latencyMs) ? null : Math.max(0, Math.round(input.latencyMs)),
    p_status_code: input.statusCode == null || !Number.isFinite(input.statusCode) ? null : Math.round(input.statusCode),
  };
}

export function queryLogConfig(env: Record<string, string | undefined> = process.env): { url: string; key: string; token: string } | null {
  const url = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_PUBLISHABLE_KEY?.trim();
  const token = env.MCP_LOG_INGEST_TOKEN?.trim();
  if (!url || !key || !token) return null;
  return { url: url.replace(/\/$/, ""), key, token };
}

export async function insertQueryLog(
  row: QueryLogRow,
  options: { env?: Record<string, string | undefined>; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<"skipped" | "sent" | "failed"> {
  const config = queryLogConfig(options.env ?? process.env);
  if (!config) return "skipped";
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? TIMEOUT_MS);
  try {
    const response = await fetchImpl(config.url + "/rest/v1/rpc/log_mcp_query", {
      method: "POST",
      headers: {
        apikey: config.key,
        authorization: "Bearer " + config.key,
        "content-type": "application/json",
        prefer: "return=minimal",
      },
      body: JSON.stringify({ ...row, p_ingest_token: config.token }),
      signal: controller.signal,
    });
    return response.ok ? "sent" : "failed";
  } catch {
    return "failed";
  } finally {
    clearTimeout(timer);
  }
}

function schedule(task: () => Promise<unknown>): void {
  const run = () => {
    void task().catch(() => undefined);
  };
  void import("next/server")
    .then((nextServer) => {
      const after = (nextServer as { after?: (fn: () => unknown) => void }).after;
      if (typeof after === "function") after(run);
      else run();
    })
    .catch(() => run());
}

/** Never throws. Returns immediately. */
export function recordQueryLog(input: QueryLogInput): void {
  try {
    const row = buildQueryLogRow(input);
    schedule(() => insertQueryLog(row));
  } catch {
    // Telemetry must not affect the caller.
  }
}

export function userAgentOf(headers: Headers | Record<string, string | string[] | undefined> | undefined): string | null {
  if (!headers) return null;
  if (headers instanceof Headers) return headers.get("user-agent");
  const value = headers["user-agent"];
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}
