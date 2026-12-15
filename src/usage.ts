import { CATEGORIES } from "./categories";

/** The only fields a usage log line may contain. No IP, no query text, no user data. */
export interface UsageEvent {
  event: "mcp_tool_call";
  tool: string;
  category: string | null;
  client: string;
  outcome: "ok" | "tool_error" | "upstream_error";
}

/** Logged once per initialize request: the client app name from clientInfo, nothing else. */
export interface InitializeEvent {
  event: "mcp_initialize";
  client: string;
}

/** One REST API call that reached the function (CDN-cached hits never get here). */
export interface ApiCallEvent {
  event: "api_call";
  endpoint: string;
  category: string | null;
  client: string;
  outcome: "ok" | "client_error" | "not_found" | "upstream_error" | "rate_limited";
}

export type UsageLogger = (event: UsageEvent | InitializeEvent | ApiCallEvent) => void;

export const consoleUsageLogger: UsageLogger = (event) => {
  console.log(JSON.stringify(event));
};

const KNOWN_TOOLS = new Set([
  "list_categories",
  "search_providers",
  "get_provider_review",
  "compare_providers",
  "get_methodology",
  "get_cash_prices",
]);

/** Client names come from the caller, so keep only short, plain names. */
export function sanitizeClient(value: unknown): string {
  if (typeof value !== "string") return "unknown";
  const name = value.trim().split(/[\s/]/)[0] ?? "";
  return /^[A-Za-z0-9._-]{1,48}$/.test(name) ? name.toLowerCase() : "unknown";
}

/** clientInfo.name from initialize when the server has it, else the product token of the User-Agent. */
export function clientName(
  clientVersion: { name?: unknown } | undefined,
  headers: Record<string, string | string[] | undefined> | Headers | undefined,
): string {
  const fromInfo = sanitizeClient(clientVersion?.name);
  if (fromInfo !== "unknown") return fromInfo;
  let agent: unknown;
  if (headers instanceof Headers) agent = headers.get("user-agent");
  else if (headers) agent = headers["user-agent"];
  return sanitizeClient(Array.isArray(agent) ? agent[0] : agent);
}

const slugs = new Set(CATEGORIES.map((category) => category.slug));
const slugByName = new Map(CATEGORIES.map((category) => [category.name.toLowerCase(), category.slug]));

function slugOf(value: unknown): string | null {
  if (typeof value === "string") {
    const key = value.toLowerCase();
    return slugs.has(key) ? key : (slugByName.get(key) ?? null);
  }
  if (value && typeof value === "object" && "slug" in value) {
    return slugOf((value as { slug: unknown }).slug);
  }
  return null;
}

/** Category slug(s) taken from the result, never from what the caller typed. */
export function categoryOfResult(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const record = data as { category?: unknown; reviews?: unknown };
  if (Array.isArray(record.reviews)) {
    const found = new Set<string>();
    for (const review of record.reviews) {
      const slug = slugOf((review as { category?: unknown } | null)?.category);
      if (slug) found.add(slug);
    }
    return found.size > 0 ? [...found].sort().join(",") : null;
  }
  return slugOf(record.category);
}

export function usageEvent(input: {
  tool: string;
  category: string | null;
  client: string;
  outcome: UsageEvent["outcome"];
}): UsageEvent {
  return {
    event: "mcp_tool_call",
    tool: KNOWN_TOOLS.has(input.tool) ? input.tool : "unknown",
    category: input.category,
    client: input.client,
    outcome: input.outcome,
  };
}

type HeaderBag = Record<string, string | string[] | undefined> | Headers;

/** Finds the request headers on whatever context object the MCP SDK hands a tool callback. */
export function requestHeaders(extra: unknown): HeaderBag | undefined {
  const bag = extra as {
    requestInfo?: { headers?: HeaderBag };
    http?: { req?: { headers?: HeaderBag } };
    request?: { headers?: HeaderBag };
  } | null;
  return bag?.requestInfo?.headers ?? bag?.http?.req?.headers ?? bag?.request?.headers ?? undefined;
}
