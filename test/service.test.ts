import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DISCLAIMER } from "../src/constants";
import { TreatmentsWise } from "../src/service";
import { Upstream, type UpstreamFetcher } from "../src/upstream";

const fixtures = path.join(import.meta.dirname, "fixtures");

function read(name: string): string {
  return readFileSync(path.join(fixtures, name), "utf8");
}

const pages: Record<string, string> = {
  "https://treatmentswise.com/reviews/": read("directory.html"),
  "https://treatmentswise.com/sitemap.xml": read("sitemap.xml"),
  "https://treatmentswise.com/editorial-methodology/": read("methodology.html"),
  "https://treatmentswise.com/hair-loss-treatments/reviews/ro/": read("ro-hair.html"),
  "https://treatmentswise.com/weight-loss-treatments/reviews/ro/": read("ro-wl.html"),
  "https://treatmentswise.com/ed-treatments/reviews/rugiet/": read("rugiet.html"),
  "https://treatmentswise.com/blood-testing/reviews/siphox-health/": read("siphox.html"),
  "https://treatmentswise.com/hormone-replacement-therapy/reviews/inner-balance/": read("inner.html"),
};

function service() {
  const fetcher: UpstreamFetcher = async (url) => {
    const body = pages[url];
    if (!body) {
      return { status: 404, body: "missing", headers: new Headers(), url };
    }
    return { status: 200, body, headers: new Headers(), url };
  };
  return new TreatmentsWise(new Upstream({ fetcher, sleep: async () => {} }));
}

describe("TreatmentsWise service", () => {
  it("counts reviews on each category hub", async () => {
    const result = await service().listCategories();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.disclaimer).toBe(DISCLAIMER);
    expect(result.data.canonical_url).toBe("https://treatmentswise.com/reviews/");
    const hair = result.data.categories.find((category) => category.slug === "hair-loss-treatments");
    expect(hair?.review_count).toBe(3);
    expect(hair?.hub_url).toBe("https://treatmentswise.com/hair-loss-treatments/");
    expect(result.data.categories.reduce((sum, category) => sum + category.review_count, 0)).toBe(34);
  });

  it("searches without fetching review pages and refuses an unknown category", async () => {
    const found = await service().searchProviders("siphox");
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.data.results).toHaveLength(1);
    expect(found.data.results[0].review_url).toBe(
      "https://treatmentswise.com/blood-testing/reviews/siphox-health/",
    );
    expect(found.data.results[0].sitemap_lastmod).toMatch(/^2026-/);
    const missing = await service().searchProviders("rugiet", "not-a-category");
    expect(missing.ok).toBe(false);
  });

  it("asks for a category when a slug matches several reviews", async () => {
    const result = await service().getProviderReview({ slug: "ro" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.error).toBe("ambiguous_provider");
    expect(result.error.matches?.map((match) => match.review_url).sort()).toEqual([
      "https://treatmentswise.com/ed-treatments/reviews/ro/",
      "https://treatmentswise.com/hair-loss-treatments/reviews/ro/",
      "https://treatmentswise.com/weight-loss-treatments/reviews/ro/",
    ]);
    expect(result.error.disclaimer).toBe(DISCLAIMER);
  });

  it("loads one review and compares two qualified providers from fixtures", async () => {
    const one = await service().getProviderReview({
      url: "https://treatmentswise.com/ed-treatments/reviews/rugiet/",
    });
    expect(one.ok).toBe(true);
    if (!one.ok) return;
    expect(one.data.provider_name).toBe("Rugiet");
    expect(one.data.billing_cycle).toMatch(/90-day/);
    expect(one.data.prices).toBeNull();

    const compared = await service().compareProviders([
      "hair-loss-treatments/ro",
      "blood-testing/siphox-health",
    ]);
    expect(compared.ok).toBe(true);
    if (!compared.ok) return;
    expect(compared.data.reviews.map((item) => item.review_url)).toEqual([
      "https://treatmentswise.com/hair-loss-treatments/reviews/ro/",
      "https://treatmentswise.com/blood-testing/reviews/siphox-health/",
    ]);
    expect(compared.data.reviews[0].billing_cycle).toMatch(/\$20\/month quarterly/);
    expect(compared.data.reviews[1].billing_cycle).toMatch(/\$62/);
    expect(compared.data.disclaimer).toBe(DISCLAIMER);
  });

  it("rejects review URLs on other hosts", async () => {
    const result = await service().getProviderReview({
      url: "https://example.com/ed-treatments/reviews/rugiet/",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.error).toBe("invalid_url");
  });
});

describe("Upstream", () => {
  it("retries once after HTTP 429 and then caches the successful body", async () => {
    let calls = 0;
    const upstream = new Upstream({
      sleep: async () => {},
      fetcher: async (url) => {
        calls += 1;
        if (calls === 1) {
          return {
            status: 429,
            body: "",
            headers: new Headers({ "retry-after": "0" }),
            url,
          };
        }
        return {
          status: 200,
          body: "<html>ok</html>",
          headers: new Headers(),
          url,
        };
      },
    });
    const url = "https://treatmentswise.com/reviews/";
    await expect(upstream.getText(url, 60_000)).resolves.toBe("<html>ok</html>");
    await expect(upstream.getText(url, 60_000)).resolves.toBe("<html>ok</html>");
    expect(calls).toBe(2);
  });

  it("reports a timeout instead of hanging", async () => {
    const upstream = new Upstream({
      timeoutMs: 30,
      fetcher: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        }),
    });
    await expect(upstream.getText("https://treatmentswise.com/reviews/", 1000)).rejects.toThrow(
      /did not respond/,
    );
  });
});
