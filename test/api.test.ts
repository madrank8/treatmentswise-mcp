import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { apiError, handleApi, preflight, type ApiDeps } from "../src/api";
import { DISCLAIMER } from "../src/constants";
import { CREDIT_REQUEST } from "../src/enrich";
import { licenseNote, openApiDocument } from "../src/openapi";
import { RateLimiter, clientKey } from "../src/ratelimit";
import { TreatmentsWise } from "../src/service";
import { Upstream, type UpstreamFetcher } from "../src/upstream";
import { GET as licenseGet, OPTIONS as licenseOptions } from "../app/api/v1/license/route";
import { GET as openapiGet } from "../app/api/v1/openapi.json/route";
import { GET as rootGlama } from "../app/.well-known/glama.json/route";
import { GET as mcpGlama } from "../app/mcp/.well-known/glama.json/route";

const read = (name: string) => readFileSync(path.join(import.meta.dirname, "fixtures", name), "utf8");
const pages: Record<string, string> = {
  "https://treatmentswise.com/reviews/": read("directory.html"),
  "https://treatmentswise.com/sitemap.xml": read("sitemap.xml"),
  "https://treatmentswise.com/editorial-methodology/": read("methodology.html"),
  "https://treatmentswise.com/ed-treatments/reviews/rugiet/": read("rugiet.html"),
  "https://treatmentswise.com/blood-testing/reviews/siphox-health/": read("siphox.html"),
  "https://treatmentswise.com/hair-loss-treatments/reviews/ro/": read("ro-hair.html"),
  "https://treatmentswise.com/weight-loss-treatments/reviews/ro/": read("ro-wl.html"),
};
const fetcher: UpstreamFetcher = async (url) => {
  const body = pages[url];
  return body
    ? { status: 200, body, headers: new Headers(), url }
    : { status: 404, body: "missing", headers: new Headers(), url };
};

function deps(limit = 120, upstream: UpstreamFetcher = fetcher) {
  const events: unknown[] = [];
  const d: ApiDeps = {
    service: new TreatmentsWise(new Upstream({ fetcher: upstream, sleep: async () => {} }), () => new Date("2026-12-15T12:00:00Z")),
    limiter: new RateLimiter(limit),
    log: (event) => events.push(event),
  };
  return { d, events };
}

const req = (url: string, init: RequestInit = {}) => new Request("https://mcp.treatmentswise.com" + url, init);
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE = /\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/;

describe("REST API wrapper", () => {
  it("returns categories with attribution, CORS, ETag and Cache-Control", async () => {
    const { d } = deps();
    const res = await handleApi(req("/api/v1/categories"), "categories", 600, () => d.service.listCategories(), d);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods")).toContain("GET");
    expect(res.headers.get("cache-control")).toMatch(/s-maxage=600/);
    expect(res.headers.get("etag")).toMatch(/^W\/"[0-9a-f]{32}"$/);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = await res.json();
    expect(body.attribution.text).toBe("Data by TreatmentsWise");
    expect(body.attribution.credit_request).toBe(CREDIT_REQUEST);
    const url = new URL(body.attribution.url);
    expect(url.hostname).toBe("treatmentswise.com");
    expect(url.searchParams.get("utm_source")).toBe("api");
    expect(url.searchParams.get("utm_campaign")).toBe("api_categories");
    expect(body.disclaimer).toBe(DISCLAIMER);
    expect(body.canonical_url).toBe("https://treatmentswise.com/reviews/");
    expect(body.categories.reduce((n: number, c: { review_count: number }) => n + c.review_count, 0)).toBe(34);
  });

  it("answers If-None-Match with 304 and supports HEAD", async () => {
    const { d } = deps();
    const first = await handleApi(req("/api/v1/categories"), "categories", 600, () => d.service.listCategories(), d);
    const etag = first.headers.get("etag") as string;
    const second = await handleApi(
      req("/api/v1/categories", { headers: { "If-None-Match": etag } }),
      "categories",
      600,
      () => d.service.listCategories(),
      d,
    );
    expect(second.status).toBe(304);
    expect(second.headers.get("etag")).toBe(etag);
    const head = await handleApi(req("/api/v1/categories", { method: "HEAD" }), "categories", 600, () => d.service.listCategories(), d);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  it("lists providers alphabetically with category and name filters, and never ranks", async () => {
    const { d } = deps();
    const all = await (await handleApi(req("/api/v1/providers"), "providers", 600, () => d.service.listProviders(undefined, undefined), d)).json();
    expect(all.count).toBe(34);
    expect(all.sort).toBe("provider_name");
    const names: string[] = all.providers.map((p: { provider_name: string }) => p.provider_name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    const ed = await (await handleApi(req("/x"), "providers", 600, () => d.service.listProviders(undefined, "ed-treatments"), d)).json();
    expect(ed.count).toBe(6);
    expect(ed.category).toBe("ED treatments");
    const one = await (await handleApi(req("/x"), "providers", 600, () => d.service.listProviders("siphox", undefined), d)).json();
    expect(one.providers.map((p: { slug: string }) => p.slug)).toEqual(["siphox-health"]);
    expect(JSON.stringify(all).toLowerCase()).not.toMatch(/cheapest|best price|top rated|\brank/);
    const bad = await handleApi(req("/x"), "providers", 600, () => d.service.listProviders(undefined, "nope"), d);
    expect(bad.status).toBe(400);
  });

  it("returns one review with freshness, the ED note, an untagged review_url and no contact details", async () => {
    const { d } = deps();
    const res = await handleApi(req("/x"), "provider_terms", 900, () => d.service.getProviderReview({ slug: "rugiet", category: "ed-treatments" }), d);
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = JSON.parse(text);
    expect(body.review_url).toBe("https://treatmentswise.com/ed-treatments/reviews/rugiet/");
    expect(body.canonical_url).toBe("https://treatmentswise.com/ed-treatments/reviews/rugiet/");
    expect(new URL(body.attribution.url).searchParams.get("utm_campaign")).toBe("api_provider_terms");
    expect(body.data_as_of).toBe("2026-11-22");
    expect(body.stale).toBe(false);
    expect(body.note).toBe("From published TreatmentsWise reviews; not yet in the approved Cash-Price Index dataset.");
    expect(body.refund_policy).toBeNull();
    expect(text).not.toMatch(EMAIL);
    expect(text).not.toMatch(PHONE);
    const hair = await (await handleApi(req("/x"), "provider_terms", 900, () => d.service.getProviderReview({ slug: "ro", category: "hair-loss-treatments" }), d)).json();
    expect(hair.note).toBeUndefined();
  });

  it("maps errors to 404, 409 and 502 with an attribution block", async () => {
    const { d, events } = deps();
    const missing = await handleApi(req("/x"), "provider_terms", 900, () => d.service.getProviderReview({ slug: "nobody", category: "ed-treatments" }), d);
    expect(missing.status).toBe(404);
    expect((await missing.json()).attribution.text).toBe("Data by TreatmentsWise");
    expect(missing.headers.get("cache-control")).toBe("no-store");
    const ambiguous = await handleApi(req("/x"), "provider_terms", 900, () => d.service.getProviderReview({ slug: "ro" }), d);
    expect(ambiguous.status).toBe(409);
    const broken = deps(120, async () => {
      throw new Error("boom");
    });
    const down = await handleApi(req("/x"), "categories", 600, () => broken.d.service.listCategories(), broken.d);
    expect(down.status).toBe(502);
    expect((await down.json()).error).toBe("upstream_error");
    expect(events.map((e) => (e as { outcome: string }).outcome)).toEqual(["not_found", "client_error"]);
    expect((broken.events[0] as { outcome: string }).outcome).toBe("upstream_error");
  });

  it("logs only endpoint, category, client and outcome, never query text or addresses", async () => {
    const { d, events } = deps();
    await handleApi(
      req("/api/v1/providers?q=secret-probe-5521", { headers: { "user-agent": "MyApp/3.1", "x-forwarded-for": "198.51.100.23" } }),
      "providers",
      600,
      () => d.service.listProviders("secret-probe-5521", "ed-treatments"),
      d,
    );
    expect(events).toEqual([{ event: "api_call", endpoint: "providers", category: "ed-treatments", client: "myapp", outcome: "ok" }]);
    const logged = JSON.stringify(events);
    expect(logged).not.toContain("secret-probe-5521");
    expect(logged).not.toContain("198.51.100.23");
  });

  it("rate limits one client per instance with 429, Retry-After and a logged outcome", async () => {
    const { d, events } = deps(3);
    const call = () =>
      handleApi(req("/x", { headers: { "x-forwarded-for": "203.0.113.9" } }), "categories", 600, () => d.service.listCategories(), d);
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await call()).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    const limited = await call();
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(limited.headers.get("ratelimit-remaining")).toBe("0");
    expect((await limited.json()).error).toBe("rate_limited");
    expect(events.filter((e) => (e as { outcome: string }).outcome === "rate_limited").length).toBe(3);
    expect(JSON.stringify(events)).not.toContain("203.0.113.9");
    const other = await handleApi(req("/x", { headers: { "x-forwarded-for": "203.0.113.10" } }), "categories", 600, () => d.service.listCategories(), d);
    expect(other.status).toBe(200);
  });

  it("resets the rate window and hashes the client key", () => {
    let t = 0;
    const limiter = new RateLimiter(2, 1000, () => t);
    expect(limiter.check("k").limited).toBe(false);
    expect(limiter.check("k").limited).toBe(false);
    expect(limiter.check("k").limited).toBe(true);
    t = 1500;
    expect(limiter.check("k").limited).toBe(false);
    const key = clientKey(new Headers({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" }));
    expect(key).toMatch(/^[0-9a-f]{16}$/);
    expect(key).not.toContain("1.2.3.4");
  });

  it("answers CORS preflight", async () => {
    const res = preflight();
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(licenseOptions().status).toBe(204);
  });

  it("builds a consistent error object", () => {
    const e = apiError("bad_request", "x");
    expect(e.ok).toBe(false);
    expect(e.error.attribution.text).toBe("Data by TreatmentsWise");
  });
});

describe("license note and OpenAPI", () => {
  it("serves a credit note consistent with the attribution object and states credit is optional", async () => {
    const res = await licenseGet(req("/api/v1/license"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.attribution.text).toBe("Data by TreatmentsWise");
    expect(body.credit_text).toBe("Data by TreatmentsWise (https://treatmentswise.com/)");
    expect(body.credit_request).toBe(body.attribution.credit_request);
    expect(body.credit_is_optional).toBe(true);
    expect(licenseNote().notes.join(" ")).toMatch(/not a condition of use/);
    expect(licenseNote().notes.join(" ")).toMatch(/review-page endpoints .*assert no open data license/);
    expect(body.credit_is_optional_scope).toMatch(/Review-page endpoints/);
    expect(body.cash_price_dataset).toMatchObject({
      license: "CC BY 4.0",
      license_url: "https://creativecommons.org/licenses/by/4.0/",
      attribution_required: true,
      dataset_attribution: "TreatmentsWise (Madrank Digital). (2026). US Online Telehealth Cash-Price Index (Version 0.5).",
    });
    expect(body.cash_price_dataset.applies_to).toMatch(/cash-prices only/);
  });

  it("serves a valid-looking OpenAPI 3.1 document covering every endpoint, with resolvable refs", async () => {
    const res = await openapiGet(req("/api/v1/openapi.json"));
    expect(res.status).toBe(200);
    const doc = await res.json();
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths).sort()).toEqual(
      ["/cash-prices", "/cash-prices.csv", "/categories", "/license", "/methodology", "/openapi.json", "/providers", "/providers/{category}/{slug}"].sort(),
    );
    const text = JSON.stringify(openApiDocument());
    for (const match of text.matchAll(/#\/components\/schemas\/(\w+)/g)) {
      expect(doc.components.schemas[match[1]]).toBeDefined();
    }
    expect(text.toLowerCase()).not.toMatch(/cheapest|best price|top rated/);
    expect(doc.paths["/providers/{category}/{slug}"].get.parameters.map((p: { name: string }) => p.name)).toEqual(["category", "slug"]);
  });

  it("still serves both Glama routes", () => {
    expect(rootGlama().status).toBe(200);
    expect(mcpGlama().status).toBe(200);
  });
});
