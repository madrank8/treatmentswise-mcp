import { describe, expect, it } from "vitest";
import { DISCLAIMER } from "../src/constants";
import { tagAttribution, attributionFor } from "../src/enrich";
import { categoryOfResult, clientName, requestHeaders, sanitizeClient, usageEvent } from "../src/usage";
import { createTreatmentsWiseHandler } from "../src/mcp";
import { TreatmentsWise } from "../src/service";
import { Upstream, type UpstreamFetcher } from "../src/upstream";
import { readFileSync } from "node:fs";
import path from "node:path";

const read = (name: string) => readFileSync(path.join(import.meta.dirname, "fixtures", name), "utf8");
const pages: Record<string, string> = {
  "https://treatmentswise.com/reviews/": read("directory.html"),
  "https://treatmentswise.com/sitemap.xml": read("sitemap.xml"),
  "https://treatmentswise.com/editorial-methodology/": read("methodology.html"),
  "https://treatmentswise.com/ed-treatments/reviews/rugiet/": read("rugiet.html"),
};
const fetcher: UpstreamFetcher = async (url) => {
  const body = pages[url];
  return body
    ? { status: 200, body, headers: new Headers(), url }
    : { status: 404, body: "missing", headers: new Headers(), url };
};

describe("utm tagging", () => {
  it("tags only attribution.url and leaves review_url and canonical_url clean", () => {
    const tagged = tagAttribution(
      {
        review_url: "https://treatmentswise.com/ed-treatments/reviews/rugiet/",
        canonical_url: "https://treatmentswise.com/ed-treatments/reviews/rugiet/",
        attribution: attributionFor("https://treatmentswise.com/ed-treatments/reviews/rugiet/"),
        reviews: [{ review_url: "https://treatmentswise.com/x/", attribution: attributionFor("https://treatmentswise.com/x/") }],
      },
      "get_provider_review",
    );
    const url = new URL(tagged.attribution.url);
    expect(url.origin + url.pathname).toBe("https://treatmentswise.com/ed-treatments/reviews/rugiet/");
    expect(url.searchParams.get("utm_source")).toBe("mcp");
    expect(url.searchParams.get("utm_medium")).toBe("mcp");
    expect(url.searchParams.get("utm_campaign")).toBe("get_provider_review");
    expect(tagged.review_url).toBe("https://treatmentswise.com/ed-treatments/reviews/rugiet/");
    expect(tagged.canonical_url).toBe("https://treatmentswise.com/ed-treatments/reviews/rugiet/");
    expect(tagged.attribution.text).toBe("Data by TreatmentsWise");
    expect(new URL(tagged.reviews[0].attribution.url).searchParams.get("utm_campaign")).toBe("get_provider_review");
    expect(tagged.reviews[0].review_url).toBe("https://treatmentswise.com/x/");
  });
});

describe("usage log fields", () => {
  it("keeps client names short and plain, otherwise unknown", () => {
    expect(sanitizeClient("Claude-Desktop/1.2")).toBe("claude-desktop");
    expect(sanitizeClient("evil\nname {x}")).toBe("evil");
    expect(sanitizeClient("<script>")).toBe("unknown");
    expect(sanitizeClient(42)).toBe("unknown");
    expect(sanitizeClient("a".repeat(80))).toBe("unknown");
  });

  it("prefers clientInfo and falls back to the user-agent product", () => {
    expect(clientName({ name: "cursor-vscode" }, { "user-agent": "node" })).toBe("cursor-vscode");
    expect(clientName(undefined, { "user-agent": "claude-code/2.0 (cli)" })).toBe("claude-code");
    expect(clientName(undefined, new Headers({ "user-agent": "Mozilla/5.0 (X11)" }))).toBe("mozilla");
    expect(clientName(undefined, undefined)).toBe("unknown");
    expect(requestHeaders({ requestInfo: { headers: { a: "b" } } })).toEqual({ a: "b" });
  });

  it("takes the category from the result, never from the caller's text", () => {
    expect(categoryOfResult({ category: { slug: "ed-treatments" } })).toBe("ed-treatments");
    expect(categoryOfResult({ category: "Weight loss" })).toBe("weight-loss-treatments");
    expect(categoryOfResult({ category: "anything the user typed" })).toBeNull();
    expect(categoryOfResult({ reviews: [{ category: { slug: "ed-treatments" } }, { category: { slug: "blood-testing" } }] })).toBe(
      "blood-testing,ed-treatments",
    );
  });

  it("builds events with only event, tool, category, client and outcome", () => {
    const event = usageEvent({ tool: "get_provider_review", category: "ed-treatments", client: "cursor", outcome: "ok" });
    expect(Object.keys(event).sort()).toEqual(["category", "client", "event", "outcome", "tool"]);
    expect(usageEvent({ tool: "made up\ntool", category: null, client: "x", outcome: "ok" }).tool).toBe("unknown");
  });
});

describe("handler end to end", () => {
  async function rpc(handler: (request: Request) => Promise<Response>, method: string, params: unknown, id: number, headers: Record<string, string> = {}) {
    const response = await handler(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      }),
    );
    const text = await response.text();
    const line = text.split("\n").find((l) => l.startsWith("data: "));
    return JSON.parse(line ? line.slice(6) : text);
  }

  it("logs tool, category and client only, and tags the attribution link but not the review link", async () => {
    const events: unknown[] = [];
    const service = new TreatmentsWise(new Upstream({ fetcher, sleep: async () => {} }), () => new Date("2026-12-15T12:00:00Z"));
    const handler = createTreatmentsWiseHandler(service, (event) => events.push(event)) as (r: Request) => Promise<Response>;
    const secretQuery = "my-secret-query-text-123";
    const result = await rpc(
      handler,
      "tools/call",
      { name: "get_provider_review", arguments: { url: "https://treatmentswise.com/ed-treatments/reviews/rugiet/" } },
      2,
      { "user-agent": "TestClient/9.9", "x-forwarded-for": "203.0.113.7" },
    );
    const body = JSON.parse(result.result.content[0].text);
    expect(body.disclaimer).toBe(DISCLAIMER);
    expect(body.review_url).toBe("https://treatmentswise.com/ed-treatments/reviews/rugiet/");
    expect(body.canonical_url).toBe("https://treatmentswise.com/ed-treatments/reviews/rugiet/");
    const attribution = new URL(body.attribution.url);
    expect(attribution.pathname).toBe("/ed-treatments/reviews/rugiet/");
    expect(attribution.searchParams.get("utm_campaign")).toBe("get_provider_review");
    expect(attribution.searchParams.get("utm_source")).toBe("mcp");

    await rpc(handler, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Cursor-VSCode", version: "9" } }, 1);
    await rpc(handler, "tools/call", { name: "search_providers", arguments: { query: secretQuery } }, 3, { "user-agent": "TestClient/9.9" });
    expect(events).toEqual([
      { event: "mcp_tool_call", tool: "get_provider_review", category: "ed-treatments", client: "testclient", outcome: "ok" },
      { event: "mcp_initialize", client: "cursor-vscode" },
      { event: "mcp_tool_call", tool: "search_providers", category: null, client: "testclient", outcome: "ok" },
    ]);
    const logged = JSON.stringify(events);
    expect(logged).not.toContain(secretQuery);
    expect(logged).not.toContain("203.0.113.7");
    expect(logged).not.toContain("rugiet");
  });
});
