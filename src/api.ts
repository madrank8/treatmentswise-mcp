import { createHash } from "node:crypto";
import { DISCLAIMER } from "./constants";
import { DATA_VERSION, attributionFor, tagAttribution } from "./enrich";
import { RateLimiter, clientKey } from "./ratelimit";
import { TreatmentsWise, type Result } from "./service";
import type { ToolError } from "./types";
import { UpstreamError } from "./upstream";
import {
  categoryOfResult,
  clientName,
  consoleUsageLogger,
  type ApiCallEvent,
  type UsageLogger,
} from "./usage";

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, If-None-Match",
  "Access-Control-Expose-Headers": "ETag, Retry-After, RateLimit-Limit, RateLimit-Remaining",
  "Access-Control-Max-Age": "86400",
};

export interface ApiDeps {
  service: TreatmentsWise;
  limiter: RateLimiter;
  log: UsageLogger;
}

export const apiDeps: ApiDeps = {
  service: new TreatmentsWise(),
  limiter: new RateLimiter(),
  log: consoleUsageLogger,
};

export function apiError(
  error: string,
  message: string,
  url: string | null = null,
): { ok: false; error: ToolError } {
  return {
    ok: false,
    error: {
      disclaimer: DISCLAIMER,
      attribution: attributionFor(url),
      data_version: DATA_VERSION,
      canonical_url: url,
      review_url: null,
      error,
      message,
    },
  };
}

const STATUS_BY_ERROR: Record<string, number> = {
  not_found: 404,
  ambiguous_provider: 409,
  unknown_category: 400,
  invalid_url: 400,
  invalid_slug: 400,
  missing_input: 400,
  bad_request: 400,
  unreadable_review: 502,
  upstream_error: 502,
};

function outcomeFor(status: number): ApiCallEvent["outcome"] {
  if (status === 404) return "not_found";
  if (status >= 500) return "upstream_error";
  return "client_error";
}

export function preflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

function etagOf(body: string): string {
  return 'W/"' + createHash("sha256").update(body).digest("hex").slice(0, 32) + '"';
}

function matches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header
    .split(",")
    .map((value) => value.trim())
    .some((value) => value === "*" || value === etag || value.replace(/^W\//, "") === etag.replace(/^W\//, ""));
}

/**
 * One wrapper for every endpoint: rate limit, run the service call, tag the attribution link,
 * add CORS, ETag and Cache-Control, and write one privacy-safe usage line.
 */
export async function handleApi(
  request: Request,
  endpoint: string,
  sMaxAgeSeconds: number,
  run: () => Promise<Result<unknown>>,
  deps: ApiDeps = apiDeps,
): Promise<Response> {
  const client = clientName(undefined, request.headers);
  const decision = deps.limiter.check(clientKey(request.headers));
  const rateHeaders: Record<string, string> = {
    "RateLimit-Limit": String(decision.limit),
    "RateLimit-Remaining": String(decision.remaining),
  };
  const json = (status: number, body: unknown, extra: Record<string, string>): Response => {
    const tagged = tagAttribution(body, "api_" + endpoint, "api");
    return new Response(JSON.stringify(tagged, null, 2) + "\n", {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        ...CORS_HEADERS,
        ...rateHeaders,
        ...extra,
      },
    });
  };

  if (decision.limited) {
    deps.log({ event: "api_call", endpoint, category: null, client, outcome: "rate_limited" });
    const failed = apiError("rate_limited", "Too many requests from this client. Retry after the delay in the Retry-After header.");
    return json(429, failed.error, {
      "Retry-After": String(decision.retryAfterSeconds),
      "Cache-Control": "no-store",
    });
  }

  let result: Result<unknown>;
  try {
    result = await run();
  } catch (error) {
    const message =
      error instanceof UpstreamError ? error.message : "The published TreatmentsWise page could not be loaded.";
    const failed = apiError("upstream_error", message);
    deps.log({ event: "api_call", endpoint, category: null, client, outcome: "upstream_error" });
    return json(502, failed.error, { "Cache-Control": "no-store" });
  }

  if (!result.ok) {
    const status = STATUS_BY_ERROR[result.error.error] ?? 400;
    deps.log({ event: "api_call", endpoint, category: null, client, outcome: outcomeFor(status) });
    return json(status, result.error, { "Cache-Control": "no-store" });
  }

  deps.log({ event: "api_call", endpoint, category: categoryOfResult(result.data), client, outcome: "ok" });
  const tagged = tagAttribution(result.data, "api_" + endpoint, "api");
  const text = JSON.stringify(tagged, null, 2) + "\n";
  const etag = etagOf(text);
  const cache =
    "public, max-age=60, s-maxage=" + sMaxAgeSeconds + ", stale-while-revalidate=" + sMaxAgeSeconds * 2;
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    ETag: etag,
    "Cache-Control": cache,
    ...CORS_HEADERS,
    ...rateHeaders,
  };
  if (matches(request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === "HEAD" ? null : text, { status: 200, headers });
}
