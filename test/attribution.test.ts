import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CREDIT_REQUEST, DATA_VERSION, ED_NOTE, freshness, redactContacts, redactText } from "../src/enrich";
import { DISCLAIMER, SERVER_VERSION } from "../src/constants";
import { TreatmentsWise } from "../src/service";
import { Upstream, type UpstreamFetcher } from "../src/upstream";

const fixtures = path.join(import.meta.dirname, "fixtures");
const read = (name: string) => readFileSync(path.join(fixtures, name), "utf8");

const pages: Record<string, string> = {
  "https://treatmentswise.com/reviews/": read("directory.html"),
  "https://treatmentswise.com/sitemap.xml": read("sitemap.xml"),
  "https://treatmentswise.com/editorial-methodology/": read("methodology.html"),
  "https://treatmentswise.com/hair-loss-treatments/reviews/ro/": read("ro-hair.html"),
  "https://treatmentswise.com/ed-treatments/reviews/rugiet/": read("rugiet.html"),
  "https://treatmentswise.com/blood-testing/reviews/siphox-health/": read("siphox.html"),
};

function service(now = new Date("2026-12-15T12:00:00Z")) {
  const fetcher: UpstreamFetcher = async (url) => {
    const body = pages[url];
    if (!body) return { status: 404, body: "missing", headers: new Headers(), url };
    return { status: 200, body, headers: new Headers(), url };
  };
  return new TreatmentsWise(new Upstream({ fetcher, sleep: async () => {} }), () => now);
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE = /\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/;

describe("version", () => {
  it("is 1.3.0 everywhere the server reads it", () => {
    expect(SERVER_VERSION).toBe("1.3.0");
    expect(DATA_VERSION).toBe("mcp-1.3.0");
    const root = path.join(import.meta.dirname, "..");
    for (const file of ["package.json", "server.json", "lhm.plugin.json"]) {
      expect(JSON.parse(readFileSync(path.join(root, file), "utf8")).version).toBe("1.3.0");
    }
  });
});

describe("attribution", () => {
  it("adds the credit block, data_as_of, stale, version and source_type to a review", async () => {
    const result = await service().getProviderReview({ url: "https://treatmentswise.com/ed-treatments/reviews/rugiet/" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data;
    expect(data.attribution).toEqual({
      text: "Data by TreatmentsWise",
      url: "https://treatmentswise.com/ed-treatments/reviews/rugiet/",
      credit_request: "If you use this data, please credit TreatmentsWise with a link.",
    });
    expect(data.attribution.credit_request).toBe(CREDIT_REQUEST);
    expect(data.source_type).toBe("published_review_page");
    expect(data.data_as_of).toBe("2026-11-22");
    expect(data.stale).toBe(false);
    expect(data.data_version).toBe("mcp-1.3.0");
    expect(data.disclaimer).toBe(DISCLAIMER);
    expect(Object.keys(data.attribution).sort()).toEqual(["credit_request", "text", "url"]);
  });

  it("marks data older than 30 days as stale", async () => {
    const result = await service(new Date("2027-01-05T00:00:00Z")).getProviderReview({
      url: "https://treatmentswise.com/ed-treatments/reviews/rugiet/",
    });
    expect(result.ok && result.data.stale).toBe(true);
  });

  it("computes freshness at the 30 day boundary and for missing dates", () => {
    const now = new Date("2026-12-15T00:00:00Z");
    expect(freshness("2026-11-15", now)).toEqual({ data_as_of: "2026-11-15", stale: false });
    expect(freshness("2026-11-14", now)).toEqual({ data_as_of: "2026-11-14", stale: true });
    expect(freshness(null, now)).toEqual({ data_as_of: null, stale: null });
  });

  it("notes that ED reviews are not yet in the approved dataset, and only ED", async () => {
    const svc = service();
    const ed = await svc.getProviderReview({ url: "https://treatmentswise.com/ed-treatments/reviews/rugiet/" });
    const hair = await svc.getProviderReview({ slug: "ro", category: "hair-loss-treatments" });
    expect(ed.ok && ed.data.note).toBe(ED_NOTE);
    expect(ED_NOTE).toBe("From published TreatmentsWise reviews; not yet in the approved Cash-Price Index dataset.");
    expect(hair.ok && hair.data.note).toBeUndefined();
    expect(hair.ok && hair.data.attribution.url).toBe("https://treatmentswise.com/hair-loss-treatments/reviews/ro/");
  });

  it("keeps the Rugiet price-less ED review and does not duplicate cancellation text as refund_policy", async () => {
    const result = await service().getProviderReview({ url: "https://treatmentswise.com/ed-treatments/reviews/rugiet/" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.refund_policy).toBeNull();
    expect(result.data.cancellation_terms).toMatch(/refund/i);
    expect(result.data.refund_note).toMatch(/see cancellation_terms/);
  });

  it("attributes search, categories, methodology, comparison and errors", async () => {
    const svc = service();
    const categories = await svc.listCategories();
    const search = await svc.searchProviders("siphox");
    const method = await svc.getMethodology();
    const compare = await svc.compareProviders([
      "https://treatmentswise.com/ed-treatments/reviews/rugiet/",
      "https://treatmentswise.com/blood-testing/reviews/siphox-health/",
    ]);
    const bad = await svc.searchProviders("x", "not-a-category");
    for (const result of [categories, search, method, compare]) {
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      const data = result.data as { attribution: { text: string; url: string }; data_version: string };
      expect(data.attribution.text).toBe("Data by TreatmentsWise");
      expect(data.attribution.url).toMatch(/^https:\/\/treatmentswise\.com\//);
      expect(data.data_version).toBe("mcp-1.3.0");
    }
    expect(search.ok && search.data.results[0].source_type).toBe("published_review_page");
    expect(compare.ok && compare.data.reviews.every((r) => r.attribution.url === r.review_url)).toBe(true);
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error.attribution.text).toBe("Data by TreatmentsWise");
      expect(bad.error.disclaimer).toBe(DISCLAIMER);
    }
  });

  it("never links the attribution anywhere but treatmentswise.com", async () => {
    const result = await service().getProviderReview({ slug: "ro", category: "hair-loss-treatments" });
    expect(result.ok && new URL(result.data.attribution.url).hostname).toBe("treatmentswise.com");
  });
});

describe("contact redaction", () => {
  it("removes support emails and phone numbers from text", () => {
    const text = "support is available at customercare@rugiet.com or 855-581-9620. Call (855) 581-9620 or +1 855.581.9620.";
    const clean = redactText(text);
    expect(clean).not.toMatch(EMAIL);
    expect(clean).not.toMatch(PHONE);
    expect(clean).toContain("[contact details removed]");
  });

  it("keeps prices, dates and ordinary numbers", () => {
    const text = "$199/month, 2026-11-22, 24 hours, 48 hours, 12-month plan, 1,200 mg, AL, ID";
    expect(redactText(text)).toBe(text);
  });

  it("works deeply and drops mailto and tel links", () => {
    const clean = redactContacts({ a: ["mail me at a@b.com", "tel:+18005551212"], n: { v: "call 800-555-1212" } });
    expect(JSON.stringify(clean)).not.toMatch(EMAIL);
    expect(JSON.stringify(clean)).not.toMatch(PHONE);
    expect(JSON.stringify(clean)).not.toContain("tel:");
  });

  it("returns no email or phone number in any fixture review response", async () => {
    const svc = service();
    for (const url of [
      "https://treatmentswise.com/ed-treatments/reviews/rugiet/",
      "https://treatmentswise.com/hair-loss-treatments/reviews/ro/",
      "https://treatmentswise.com/blood-testing/reviews/siphox-health/",
    ]) {
      const result = await svc.getProviderReview({ url });
      expect(result.ok).toBe(true);
      const json = JSON.stringify(result.ok ? result.data : result.error);
      expect(json).not.toMatch(EMAIL);
      expect(json).not.toMatch(PHONE);
    }
    const method = await svc.getMethodology();
    expect(JSON.stringify(method.ok ? method.data : "")).not.toMatch(EMAIL);
  });
});
