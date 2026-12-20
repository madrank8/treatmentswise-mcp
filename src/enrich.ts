import { ORIGIN, SERVER_VERSION } from "./constants";
import type { ProviderReview } from "./types";

export const DATA_VERSION = `mcp-${SERVER_VERSION}`;
export const STALE_AFTER_DAYS = 30;

export const SOURCE_TYPE_REVIEW = "published_review_page";
export const SOURCE_TYPE_DIRECTORY = "published_review_directory";
export const SOURCE_TYPE_SITE_PAGE = "published_site_page";

export const ED_NOTE =
  "From published TreatmentsWise reviews; not yet in the approved Cash-Price Index dataset.";

export const REFUND_IN_CANCELLATION_NOTE =
  "Refund terms are published together with the cancellation terms; see cancellation_terms.";

export const CREDIT_REQUEST = "If you use this data, please credit TreatmentsWise with a link.";

export interface Attribution {
  text: "Data by TreatmentsWise";
  url: string;
  credit_request: string;
}

/** Plain brand attribution. The link target is the review (or the site home), never a keyword page. */
export function attributionFor(url?: string | null): Attribution {
  return {
    text: "Data by TreatmentsWise",
    url: url && /^https:\/\/(www\.)?treatmentswise\.com\//i.test(url) ? url : `${ORIGIN}/`,
    credit_request: CREDIT_REQUEST,
  };
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_DIGITS = /(?<![\w$.\d])(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?![\w\d])/g;
const PHONE_VANITY = /(?<![\w$.\d])(?:\+?1[\s.-]?)?8(?:00|33|44|55|66|77|88)[\s.-][A-Z0-9]{3}[\s.-][A-Z0-9]{4}(?![\w\d])/gi;
const REMOVED = "[contact details removed]";

export function redactText(value: string): string {
  return value
    .replace(EMAIL, REMOVED)
    .replace(PHONE_DIGITS, REMOVED)
    .replace(PHONE_VANITY, REMOVED)
    .replace(/(?:\[contact details removed\]\s*(?:,|or|and|\/|;)?\s*){2,}/gi, `${REMOVED} `)
    .replace(/\s+([.,;])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function isContactUrl(value: string): boolean {
  return /^(mailto|tel|sms):/i.test(value.trim());
}

/** Deep copy of any JSON value with support emails and phone numbers removed. */
export function redactContacts<T>(value: T): T {
  if (typeof value === "string") {
    return (isContactUrl(value) ? REMOVED : redactText(value)) as T;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => !(typeof item === "string" && isContactUrl(item)))
      .map((item) => redactContacts(item)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactContacts(item);
    }
    return out as T;
  }
  return value;
}

export function freshness(
  lastChecked: string | null,
  now: Date = new Date(),
): { data_as_of: string | null; stale: boolean | null } {
  if (!lastChecked || !/^\d{4}-\d{2}-\d{2}$/.test(lastChecked)) {
    return { data_as_of: null, stale: null };
  }
  const checked = Date.parse(`${lastChecked}T00:00:00Z`);
  if (Number.isNaN(checked)) return { data_as_of: null, stale: null };
  const ageDays = (now.getTime() - checked) / 86_400_000;
  return { data_as_of: lastChecked, stale: ageDays > STALE_AFTER_DAYS };
}

export type EnrichedReview = ProviderReview & {
  attribution: Attribution;
  source_type: typeof SOURCE_TYPE_REVIEW;
  data_as_of: string | null;
  stale: boolean | null;
  data_version: string;
  provider_slug: string | null;
  note?: string;
  refund_note?: string;
};

export function enrichReview(review: ProviderReview, now: Date = new Date()): EnrichedReview {
  const clean = redactContacts(review);
  const duplicate =
    clean.refund_policy !== null &&
    clean.cancellation_terms !== null &&
    clean.refund_policy === clean.cancellation_terms;
  const dedupedRefund =
    duplicate ||
    (clean.refund_policy === null &&
      clean.cancellation_terms !== null &&
      /refund/i.test(clean.cancellation_terms));
  return {
    ...clean,
    refund_policy: dedupedRefund ? null : clean.refund_policy,
    attribution: attributionFor(clean.review_url),
    source_type: SOURCE_TYPE_REVIEW,
    ...freshness(clean.last_checked, now),
    data_version: DATA_VERSION,
    provider_slug: null,
    ...(clean.category.slug === "ed-treatments" ? { note: ED_NOTE } : {}),
    ...(dedupedRefund ? { refund_note: REFUND_IN_CANCELLATION_NOTE } : {}),
  };
}

export const UTM_SOURCE = "mcp";
export const UTM_MEDIUM = "mcp";

/**
 * Adds utm_source/utm_medium/utm_campaign to attribution.url only, so TreatmentsWise analytics can
 * see MCP referrals by tool. review_url and canonical_url are never changed.
 */
export function tagAttribution<T>(value: T, campaign: string, channel: string = UTM_MEDIUM): T {
  if (Array.isArray(value)) return value.map((item) => tagAttribution(item, campaign, channel)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (
        key === "attribution" &&
        item &&
        typeof item === "object" &&
        typeof (item as { url?: unknown }).url === "string"
      ) {
        const attribution = item as Attribution;
        try {
          const url = new URL(attribution.url);
          url.searchParams.set("utm_source", channel);
          url.searchParams.set("utm_medium", channel);
          url.searchParams.set("utm_campaign", campaign);
          out[key] = { ...attribution, url: url.href };
        } catch {
          out[key] = attribution;
        }
      } else {
        out[key] = tagAttribution(item, campaign, channel);
      }
    }
    return out as T;
  }
  return value;
}
