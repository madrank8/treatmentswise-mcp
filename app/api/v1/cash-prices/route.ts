import { recordQueryLog, userAgentOf } from "@/src/query-log";
import { apiDeps, apiError, handleApi, preflight } from "@/src/api";
import { MAX_LIMIT } from "@/src/cash-prices";
import { formatParam, handleCashPricesCsv } from "@/src/csv-export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function intParam(value: string | null): number | undefined | null {
  if (value === null || value === "") return undefined;
  return /^\d{1,6}$/.test(value) ? Number(value) : null;
}

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const format = formatParam(params.get("format"));
  if (format === "csv") return handleCashPricesCsv(request, "cash_prices_csv");
  const provider = params.get("provider") ?? undefined;
  const area = params.get("area") ?? undefined;
  const limit = intParam(params.get("limit"));
  const offset = intParam(params.get("offset"));
  return handleApi(request, "cash_prices", 3600, async () => {
    if (format === null) {
      return apiError("bad_request", 'format must be "json" (default) or "csv".');
    }
    if ((provider && provider.length > 80) || (area && area.length > 40) || limit === null || offset === null) {
      return apiError(
        "bad_request",
        "provider must be at most 80 characters, area at most 40, and limit (1 to " + MAX_LIMIT + ") and offset must be whole numbers.",
      );
    }
    const started = Date.now();
    const priced = await apiDeps.service.getCashPrices({ provider, area, limit, offset });
    recordQueryLog({
      surface: "rest_api",
      toolOrEndpoint: "/api/v1/cash-prices",
      clientKind: null,
      userAgent: userAgentOf(request.headers),
      area: area ?? null,
      provider: provider ?? null,
      format: "json",
      resultCount: priced.ok ? priced.data.total_matches : 0,
      latencyMs: Date.now() - started,
      statusCode: priced.ok ? 200 : 400,
      outcome: priced.ok ? "ok" : priced.error.error,
    });
    return priced;
  });
}

export function OPTIONS() {
  return preflight();
}
