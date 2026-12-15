import { parse, HTMLElement } from "node-html-parser";
import { DISCLAIMER } from "./constants";
import { collapse, datesInCheckStatement, latestDate } from "./text";
import type { FactCheck, PriceTable, ProviderReview, SourceLink } from "./types";
import { reviewPathFromUrl } from "./urls";

function fieldValue(dd: HTMLElement): {
  value: string | null;
  source_url: string | null;
  checked: string | null;
} {
  const link = dd.querySelector("a.tw-source");
  const sourceUrl = link?.getAttribute("href") ?? null;
  const linkText = link ? collapse(link.text) : "";
  const checked = /checked\s+(20\d{2}-\d{2}-\d{2})/i.exec(linkText)?.[1] ?? null;
  link?.remove();
  const value = collapse(dd.text)
    .replace(/Provider source\s*·\s*checked\s+20\d{2}-\d{2}-\d{2}/gi, "")
    .trim();
  return {
    value: value.length > 0 ? value : null,
    source_url: sourceUrl,
    checked,
  };
}

function nearestHeading(table: HTMLElement): string | null {
  let node: HTMLElement | null = table;
  while (node) {
    let previous = node.previousElementSibling;
    while (previous) {
      if (previous.tagName.toUpperCase() === "H2") return collapse(previous.text);
      previous = previous.previousElementSibling;
    }
    const parent = node.parentNode;
    if (!parent || parent.nodeType !== 1) break;
    const parentElement = parent as HTMLElement;
    if (parentElement.tagName.toUpperCase() === "ARTICLE") break;
    node = parentElement;
  }
  return null;
}

function priceTables(container: HTMLElement): PriceTable[] | null {
  const tables: PriceTable[] = [];
  for (const table of container.querySelectorAll("table")) {
    const matrix = table
      .querySelectorAll("tr")
      .map((row) =>
        row.querySelectorAll("th, td").map((cell) => collapse(cell.text)),
      )
      .filter((row) => row.some((cell) => cell.length > 0));
    if (matrix.length < 2) continue;
    const header = matrix[0].join(" ");
    const hasMoney = matrix.some((row) => row.some((cell) => /\$\s?\d/.test(cell)));
    const headerSaysPrice = /published price|plan or charge/i.test(header);
    if (!hasMoney && !headerSaysPrice) continue;
    tables.push({
      section: nearestHeading(table),
      columns: matrix[0],
      rows: matrix.slice(1),
    });
  }
  return tables.length > 0 ? tables : null;
}

function sectionText(container: HTMLElement, heading: RegExp): string | null {
  for (const h2 of container.querySelectorAll("h2")) {
    if (!heading.test(collapse(h2.text))) continue;
    const chunks: string[] = [];
    let node = h2.nextElementSibling;
    while (node && node.tagName.toUpperCase() !== "H2") {
      if (!node.querySelector("table") && node.tagName.toUpperCase() !== "FIGURE") {
        const text = collapse(node.text);
        if (text && !/^scroll horizontally/i.test(text)) chunks.push(text);
      }
      node = node.nextElementSibling;
    }
    const joined = chunks.join("\n\n").trim();
    return joined.length > 0 ? joined : null;
  }
  return null;
}

function sourcesFrom(container: HTMLElement): SourceLink[] | null {
  for (const h2 of container.querySelectorAll("h2")) {
    if (!/how this review was prepared/i.test(collapse(h2.text))) continue;
    const links: SourceLink[] = [];
    const lists: HTMLElement[] = [];
    let node = h2.nextElementSibling;
    while (node && node.tagName.toUpperCase() !== "H2") {
      if (node.tagName.toUpperCase() === "UL") lists.push(node);
      node = node.nextElementSibling;
    }
    const roots = lists.length > 0 ? lists : [];
    if (roots.length === 0) {
      node = h2.nextElementSibling;
      while (node && node.tagName.toUpperCase() !== "H2") {
        roots.push(node);
        node = node.nextElementSibling;
      }
    }
    for (const rootNode of roots) {
      for (const anchor of rootNode.querySelectorAll("a")) {
        const href = anchor.getAttribute("href");
        const title = collapse(anchor.text);
        if (!href || !title || href.startsWith("#")) continue;
        try {
          const url = new URL(href, "https://treatmentswise.com");
          if (url.protocol !== "http:" && url.protocol !== "https:") continue;
          links.push({ title, url: url.href });
        } catch {
          continue;
        }
      }
    }
    return links.length > 0 ? links : null;
  }
  return null;
}

function splitPlan(plan: string | null): {
  provider_name: string | null;
  program: string | null;
} {
  if (!plan) return { provider_name: null, program: null };
  const parts = plan.split(/\s+[—–]\s+/);
  if (parts.length < 2) return { provider_name: plan, program: plan };
  return {
    provider_name: parts[0],
    program: parts.slice(1).join(" — "),
  };
}

/**
 * Read only the published review article. Assessment prose is left out so the
 * tool returns commercial terms the page states, with anything unstated as null.
 */
export function parseReviewHtml(html: string, pageUrl: string): ProviderReview | null {
  const path = reviewPathFromUrl(pageUrl);
  if (!path) return null;
  const root = parse(html);
  const article = root.querySelector("article");
  if (!article) return null;
  const container = article.querySelector(".col-12") ?? article;
  const title = collapse(article.querySelector("h1")?.text ?? "") || null;
  const canonical =
    root.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? path.review_url;
  const reviewUrl = reviewPathFromUrl(canonical)?.review_url ?? path.review_url;

  const facts = article.querySelector("section.tw-program-facts");
  const plan = collapse(facts?.querySelector(".tw-program-plan")?.text ?? "") || null;
  const names = splitPlan(plan);
  const offer = facts?.querySelector(".tw-offer");
  let offerNote: string | null = null;
  const programFacts: FactCheck[] = [];
  const checkDates: string[] = [];

  if (offer) {
    const parsed = fieldValue(offer as HTMLElement);
    offerNote = parsed.value;
    if (parsed.checked) checkDates.push(parsed.checked);
    programFacts.push({
      label: "Offer",
      value: parsed.value,
      source_url: parsed.source_url,
      checked: parsed.checked,
    });
  }

  if (facts) {
    for (const dt of facts.querySelectorAll("dt")) {
      const dd = dt.nextElementSibling;
      if (!dd || dd.tagName.toUpperCase() !== "DD") continue;
      const label = collapse(dt.text);
      const parsed = fieldValue(dd);
      if (parsed.checked) checkDates.push(parsed.checked);
      programFacts.push({
        label,
        value: parsed.value,
        source_url: parsed.source_url,
        checked: parsed.checked,
      });
    }
  }

  const factValue = (label: RegExp): string | null =>
    programFacts.find((fact) => label.test(fact.label))?.value ?? null;

  const statements = container.querySelectorAll("p").map((node) => collapse(node.text));
  const lastCheckedStatement =
    statements.find((text) => /sources checked/i.test(text)) ?? null;
  for (const text of statements) {
    checkDates.push(...datesInCheckStatement(text));
  }
  for (const fact of programFacts) {
    if (fact.checked) checkDates.push(fact.checked);
  }

  const cancellationSection = sectionText(container, /cancel/i);
  const refundSectionRaw = sectionText(container, /refund/i);
  // A combined "cancellation and refunds" section matches both headings; do not publish it twice.
  const refundSection = refundSectionRaw !== null && refundSectionRaw === cancellationSection ? null : refundSectionRaw;

  return {
    disclaimer: DISCLAIMER,
    canonical_url: reviewUrl,
    review_url: reviewUrl,
    provider_name: names.provider_name ?? path.slug,
    program: plan,
    title,
    category: {
      slug: path.category.slug,
      name: path.category.name,
      hub_url: path.category.hub_url,
      reviews_url: path.category.reviews_url,
    },
    prices: priceTables(container),
    billing_cycle: factValue(/^billing$/i),
    cancellation: factValue(/^cancellation$/i),
    cancellation_terms: cancellationSection,
    refund_policy: refundSection,
    last_checked: latestDate(checkDates),
    last_checked_statement: lastCheckedStatement,
    offer_note: offerNote,
    program_facts: programFacts,
    sources: sourcesFrom(container),
    sitemap_lastmod: null,
  };
}
