import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DISCLAIMER } from "../src/constants";
import { parseDirectory } from "../src/parse-directory";
import { parseMethodology } from "../src/parse-methodology";
import { parseReviewHtml } from "../src/parse-review";
import { parseSitemapLastmods } from "../src/parse-sitemap";

const fixtures = path.join(import.meta.dirname, "fixtures");

function fixture(name: string): string {
  return readFileSync(path.join(fixtures, name), "utf8");
}

function review(name: string, url: string) {
  const parsed = parseReviewHtml(fixture(name), url);
  expect(parsed).not.toBeNull();
  return parsed!;
}

describe("parseReviewHtml", () => {
  it("reads Ro hair-loss prices, billing, cancellation, refunds, and the latest check date", () => {
    const parsed = review(
      "ro-hair.html",
      "https://treatmentswise.com/hair-loss-treatments/reviews/ro/",
    );
    expect(parsed.disclaimer).toBe(DISCLAIMER);
    expect(parsed.review_url).toBe(
      "https://treatmentswise.com/hair-loss-treatments/reviews/ro/",
    );
    expect(parsed.provider_name).toBe("Ro");
    expect(parsed.category.name).toBe("Hair loss");
    expect(parsed.billing_cycle).toMatch(/\$20\/month quarterly/);
    expect(parsed.cancellation).toMatch(/auto-refills/i);
    expect(parsed.cancellation_terms).toMatch(/care@ro\.co/);
    expect(parsed.refund_policy).toMatch(/cannot be canceled or returned/i);
    expect(parsed.last_checked).toBe("2026-11-22");
    expect(parsed.last_checked_statement).toMatch(/Sources checked November 12, 2026/);
    expect(parsed.last_checked_statement).toMatch(/November 22, 2026/);
    const finasteride = parsed.prices
      ?.flatMap((table) => table.rows)
      .find((row) => row[0] === "Finasteride");
    expect(finasteride?.[1]).toMatch(/\$20\/month quarterly/);
    expect(JSON.stringify(parsed)).not.toMatch(/Clinical differences/);
    expect(parsed.billing_cycle).not.toMatch(/Provider source/i);
    expect(parsed.sources?.map((source) => source.title)).toEqual([
      "Ro hair-loss prices and shipment terms",
      "Ro order cancellation guidance",
      "Ro purchase and subscription terms",
    ]);
  });

  it("leaves Rugiet prices null when the review does not publish a numerical quote", () => {
    const parsed = review(
      "rugiet.html",
      "https://treatmentswise.com/ed-treatments/reviews/rugiet/",
    );
    expect(parsed.provider_name).toBe("Rugiet");
    expect(parsed.prices).toBeNull();
    expect(parsed.billing_cycle).toMatch(/30- or 90-day/);
    expect(parsed.billing_cycle).toMatch(/no complete current numerical quote/i);
    expect(parsed.cancellation).toMatch(/24 hours/);
    // The page has one combined cancellation-and-refund section, so it is published once, under cancellation_terms.
    expect(parsed.cancellation_terms).toMatch(/refund/i);
    expect(parsed.refund_policy).toBeNull();
    expect(parsed.last_checked).toBe("2026-11-22");
    expect(parsed.review_url).toBe("https://treatmentswise.com/ed-treatments/reviews/rugiet/");
  });

  it("reads Inner Balance's published monthly price and refund section", () => {
    const parsed = review(
      "inner.html",
      "https://treatmentswise.com/hormone-replacement-therapy/reviews/inner-balance/",
    );
    expect(parsed.provider_name).toBe("Inner Balance");
    expect(parsed.billing_cycle).toMatch(/\$199\/month/);
    expect(parsed.prices?.[0].rows.some((row) => row.join(" ").includes("$199/month"))).toBe(
      true,
    );
    expect(parsed.cancellation).toMatch(/secure chat/i);
    expect(parsed.refund_policy).toMatch(/refund/i);
    expect(parsed.last_checked).toBe("2026-11-18");
  });

  it("reads SiPhox Health's introductory price and cancellation contact", () => {
    const parsed = review(
      "siphox.html",
      "https://treatmentswise.com/blood-testing/reviews/siphox-health/",
    );
    expect(parsed.provider_name).toBe("SiPhox Health");
    expect(parsed.billing_cycle).toMatch(/\$62/);
    expect(parsed.cancellation).toMatch(/support@siphoxhealth\.com/);
    expect(parsed.refund_policy).toMatch(/nonrefundable|refund/i);
    expect(parsed.last_checked).toBe("2026-11-19");
    expect(parsed.prices?.[0].columns).toContain("Published price");
  });

  it("keeps Ro weight-loss membership and medication tables, including the later source date", () => {
    const parsed = review(
      "ro-wl.html",
      "https://treatmentswise.com/weight-loss-treatments/reviews/ro/",
    );
    expect(parsed.billing_cycle).toMatch(/\$39/);
    expect(parsed.billing_cycle).toMatch(/\$149/);
    expect(parsed.cancellation).toMatch(/48 hours/);
    expect(parsed.refund_policy).toBeTruthy();
    const flat = parsed.prices?.flatMap((table) => table.rows.map((row) => row.join(" "))).join("\n");
    expect(flat).toMatch(/\$39/);
    expect(flat).toMatch(/\$188/);
    expect(parsed.last_checked).toBe("2026-11-20");
    expect(JSON.stringify(parsed)).not.toMatch(/Our assessment/);
  });

  it("rejects pages that are not a TreatmentsWise review URL", () => {
    expect(parseReviewHtml(fixture("ro-hair.html"), "https://example.com/hair-loss-treatments/reviews/ro/")).toBeNull();
  });
});

describe("directory and sitemap", () => {
  it("lists the published directory cards and joins sitemap dates", () => {
    const entries = parseDirectory(fixture("directory.html"));
    expect(entries).toHaveLength(34);
    const roHair = entries.find(
      (entry) => entry.review_url === "https://treatmentswise.com/hair-loss-treatments/reviews/ro/",
    );
    expect(roHair?.provider_name).toBe("Ro");
    expect(roHair?.category.name).toBe("Hair loss");
    expect(roHair?.program).toMatch(/Hair-loss/i);
    const lastmods = parseSitemapLastmods(fixture("sitemap.xml"));
    expect(lastmods.get(roHair!.review_url)).toMatch(/^2026-11-22/);
    expect(lastmods.size).toBe(entries.length);
  });
});

describe("parseMethodology", () => {
  it("keeps the published research process and affiliate disclosure", () => {
    const page = parseMethodology(fixture("methodology.html"));
    expect(page.disclaimer).toBe(DISCLAIMER);
    expect(page.canonical_url).toBe("https://treatmentswise.com/editorial-methodology/");
    expect(page.review_url).toBeNull();
    expect(page.last_updated).toBe("2026-10-01");
    expect(page.advertising_disclosure).toMatch(/no commission/i);
    expect(page.summary).toMatch(/not medical advice/i);
    const pricing = page.sections.find((section) => section.id === "pricing");
    expect(pricing?.text).toMatch(/Prices are taken from the provider/);
    const affiliates = page.sections.find((section) => section.id === "affiliates");
    expect(affiliates?.text.length).toBeGreaterThan(40);
    expect(page.links.affiliate_disclosure).toBe(
      "https://treatmentswise.com/editorial-methodology/#affiliates",
    );
    expect(page.sections.some((section) => section.id?.startsWith("tw-footer"))).toBe(false);
  });
});
