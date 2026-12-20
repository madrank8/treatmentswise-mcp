import { createHash } from "node:crypto";
import { API_BASE } from "./openapi";
import { CORS_HEADERS, apiDeps, apiError, type ApiDeps } from "./api";
import { CASH_PRICE_LICENSE_URL, COMPOUNDED_NOTICE, MAX_LIMIT, cashPricesCsv, cashPricesCsvComments, snapshot, type CashPrices } from "./cash-prices";
import { DISCLAIMER } from "./constants";
import { tagAttribution } from "./enrich";
import { clientName } from "./usage";
import { recordQueryLog, userAgentOf } from "./query-log";
import { clientKey } from "./ratelimit";

function intParam(value: string | null): number | undefined | null {
  if (value === null || value === "") return undefined;
  return /^\d{1,6}$/.test(value) ? Number(value) : null;
}

export function etagOf(body: string): string {
  return 'W/"' + createHash("sha256").update(body).digest("hex").slice(0, 32) + '"';
}

function matches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header
    .split(",")
    .map((v) => v.trim())
    .some((v) => v === "*" || v === etag || v.replace(/^W\//, "") === etag.replace(/^W\//, ""));
}

/** ASCII-only header value. */
function headerSafe(value: string): string {
  return value.replace(/[^\x20-\x7e]/g, "").replace(/"/g, "'");
}

/**
 * CSV export of the cash-price rows. Same filters as the JSON endpoint. Without limit/offset it
 * returns every matching served row. Errors are returned as the usual JSON error envelope.
 */
export async function handleCashPricesCsv(
  request: Request,
  endpoint: string,
  deps: ApiDeps = apiDeps,
): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const provider = params.get("provider") ?? undefined;
  const area = params.get("area") ?? undefined;
  const limit = intParam(params.get("limit"));
  const offset = intParam(params.get("offset"));
  const client = clientName(undefined, request.headers);
  const decision = deps.limiter.check(clientKey(request.headers));
  const rateHeaders = {
    "RateLimit-Limit": String(decision.limit),
    "RateLimit-Remaining": String(decision.remaining),
  };
  const jsonError = (status: number, body: unknown, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(tagAttribution(body, "api_" + endpoint, "api"), null, 2) + "\n", {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", ...CORS_HEADERS, ...rateHeaders, ...extra },
    });

  if (decision.limited) {
    deps.log({ event: "api_call", endpoint, category: null, client, outcome: "rate_limited" });
    return jsonError(429, apiError("rate_limited", "Too many requests from this client. Retry after the delay in the Retry-After header.").error, {
      "Retry-After": String(decision.retryAfterSeconds),
    });
  }
  if ((provider && provider.length > 80) || (area && area.length > 40) || limit === null || offset === null) {
    deps.log({ event: "api_call", endpoint, category: null, client, outcome: "client_error" });
    return jsonError(400, apiError("bad_request", "provider must be at most 80 characters, area at most 40, and limit (1 to " + MAX_LIMIT + ") and offset must be whole numbers.").error);
  }
  const paged = limit !== undefined || offset !== undefined;
  const started = Date.now();
  const result = await deps.service.getCashPrices({ provider, area, limit: paged ? limit ?? MAX_LIMIT : MAX_LIMIT, offset: paged ? offset : 0 });
  const logCsv = (resultCount: number, statusCode: number, outcome: string) => {
    recordQueryLog({
      surface: "rest_api",
      toolOrEndpoint: endpoint === "cash_prices_csv" ? "/api/v1/cash-prices.csv" : "/api/v1/cash-prices",
      clientKind: client,
      userAgent: userAgentOf(request.headers),
      area: area ?? null,
      provider: provider ?? null,
      format: "csv",
      resultCount,
      latencyMs: Date.now() - started,
      statusCode,
      outcome,
    });
  };
  if (!result.ok) {
    logCsv(0, 400, result.error.error);
    deps.log({ event: "api_call", endpoint, category: null, client, outcome: "client_error" });
    return jsonError(400, result.error);
  }
  let data: CashPrices = result.data;
  if (!paged && data.next_offset !== null) {
    // Collect every page so the export holds all matching served rows.
    const rows = [...data.rows];
    let next: number | null = data.next_offset;
    while (next !== null) {
      const more = await deps.service.getCashPrices({ provider, area, limit: MAX_LIMIT, offset: next });
      if (!more.ok) break;
      rows.push(...more.data.rows);
      next = more.data.next_offset;
    }
    data = { ...data, rows };
  }
  // Comment lines first (disclaimers, compounded notice, field notes pointer, withheld summary,
  // provider and row notes), then the CSV table. Lines starting with "#" are comments.
  const comments = cashPricesCsvComments(data, {
    fieldNotes: "see /api/v1/cash-prices (JSON) field_notes",
  });
  const csv = comments.join("\r\n") + "\r\n" + cashPricesCsv(data, snapshot.columns);
  const etag = etagOf(csv);
  const headers: Record<string, string> = {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": 'attachment; filename="treatmentswise-cash-prices-' + data.data_version + '.csv"',
    "X-Content-Type-Options": "nosniff",
    ETag: etag,
    "Cache-Control": "public, max-age=60, s-maxage=3600, stale-while-revalidate=7200",
    Link: "<" + CASH_PRICE_LICENSE_URL + '>; rel="license", <' + API_BASE + "/openapi.json>; rel=\"describedby\"",
    "X-Disclaimer": headerSafe(DISCLAIMER),
    "X-Price-Disclaimer": headerSafe(data.price_disclaimer),
    "X-Compounded-Notice": headerSafe(COMPOUNDED_NOTICE),
    "X-License": "CC BY 4.0",
    "X-Dataset-Attribution": headerSafe(data.dataset_attribution),
    "X-Dataset-Citation": headerSafe(data.citation),
    "X-Data-Version": data.data_version,
    "X-Row-Count": String(data.rows.length),
    ...CORS_HEADERS,
    "Access-Control-Expose-Headers": CORS_HEADERS["Access-Control-Expose-Headers"] + ", Link, X-License, X-Dataset-Attribution, X-Dataset-Citation, X-Data-Version, X-Row-Count, X-Disclaimer, X-Price-Disclaimer, X-Compounded-Notice, Content-Disposition",
    ...rateHeaders,
  };
  logCsv(data.total_matches, 200, "ok");
  deps.log({ event: "api_call", endpoint, category: null, client, outcome: "ok" });
  if (matches(request.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers });
  return new Response(request.method === "HEAD" ? null : csv, { status: 200, headers });
}

/** format query parameter: json (default) or csv; null when invalid. */
export function formatParam(value: string | null): "json" | "csv" | null {
  if (value === null || value === "" || value === "json") return "json";
  if (value === "csv") return "csv";
  return null;
}
