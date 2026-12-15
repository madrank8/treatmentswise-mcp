import { parse, HTMLElement } from "node-html-parser";
import { DISCLAIMER, METHODOLOGY_URL, ORIGIN } from "./constants";
import { collapse } from "./text";
import type { Attribution } from "./enrich";

export interface MethodologySection {
  id: string | null;
  heading: string;
  text: string;
}

export interface MethodologyPage {
  disclaimer: string;
  attribution?: Attribution;
  source_type?: string;
  data_version?: string;
  canonical_url: string;
  review_url: null;
  title: string;
  last_updated: string | null;
  last_updated_label: string | null;
  summary: string | null;
  advertising_disclosure: string | null;
  sections: MethodologySection[];
  links: Record<string, string>;
}

function sectionBody(h2: HTMLElement): string {
  const chunks: string[] = [];
  let node = h2.nextElementSibling;
  while (node && node.tagName.toUpperCase() !== "H2") {
    if (node.tagName.toUpperCase() !== "NAV") {
      const text = collapse(node.structuredText || node.text);
      if (text) chunks.push(text);
    }
    node = node.nextElementSibling;
  }
  return chunks.join("\n\n").trim();
}

const LINKS: Record<string, string> = {
  home: `${ORIGIN}/`,
  reviews: `${ORIGIN}/reviews/`,
  editorial_methodology: METHODOLOGY_URL,
  how_provider_facts_are_researched: `${METHODOLOGY_URL}#provider-facts`,
  how_pricing_is_checked: `${METHODOLOGY_URL}#pricing`,
  affiliate_disclosure: `${METHODOLOGY_URL}#affiliates`,
  how_reviews_are_updated: `${METHODOLOGY_URL}#updates`,
  what_we_do_not_claim: `${METHODOLOGY_URL}#limits`,
  contact: `${ORIGIN}/contact/`,
  terms: `${ORIGIN}/terms/`,
  privacy: `${ORIGIN}/privacy-policy/`,
};

/** Published editorial methodology. Section text is copied from the page. */
export function parseMethodology(html: string): MethodologyPage {
  const root = parse(html);
  const main = root.querySelector("main") ?? root;
  // The methodology page repeats `.policy-txt`: an intro block, then one block per section.
  const policy = main.querySelector(".policy-txt") ?? main;
  const title = collapse(main.querySelector("h1")?.text ?? "") || "Editorial Methodology";
  const time = policy.querySelector("time");
  const lastUpdated = time?.getAttribute("datetime") ?? null;
  const lastUpdatedLabel = time
    ? `Last updated: ${collapse(time.text)}`
    : null;

  const intro: string[] = [];
  for (const child of policy.childNodes) {
    if (child.nodeType !== 1) continue;
    const element = child as HTMLElement;
    if (element.tagName.toUpperCase() === "H2") break;
    if (element.tagName.toUpperCase() === "NAV") continue;
    if (element.getAttribute("class")?.includes("disclosure")) continue;
    const text = collapse(element.text);
    if (!text || /written by treatmentswise/i.test(text) || /last updated/i.test(text)) {
      continue;
    }
    intro.push(text);
  }

  const disclosure = policy.querySelector(".disclosure");
  const sections: MethodologySection[] = [];
  for (const h2 of main.querySelectorAll("h2")) {
    const id = h2.getAttribute("id");
    if (id?.startsWith("tw-footer") || id?.startsWith("tw-privacy")) break;
    const text = sectionBody(h2);
    sections.push({
      id: id ?? null,
      heading: collapse(h2.text),
      text,
    });
  }

  return {
    disclaimer: DISCLAIMER,
    canonical_url: METHODOLOGY_URL,
    review_url: null,
    title,
    last_updated: lastUpdated,
    last_updated_label: lastUpdatedLabel,
    summary: intro.length > 0 ? intro.join("\n\n") : null,
    advertising_disclosure: disclosure ? collapse(disclosure.text) : null,
    sections: sections.filter((section) => section.text.length > 0),
    links: LINKS,
  };
}
