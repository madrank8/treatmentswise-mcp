import { DISCLAIMER, ORIGIN, SERVER_VERSION } from "./constants";
import { CREDIT_REQUEST, DATA_VERSION, attributionFor } from "./enrich";

export const API_BASE = "https://mcp.treatmentswise.com/api/v1";

/** Credit note for API users. Credit is a polite request, never a condition of use. */
export function licenseNote() {
  return {
    disclaimer: DISCLAIMER,
    attribution: attributionFor(ORIGIN + "/"),
    source_type: "published_site_page",
    data_version: DATA_VERSION,
    canonical_url: ORIGIN + "/",
    review_url: null,
    credit_text: "Data by TreatmentsWise (" + ORIGIN + "/)",
    credit_request: CREDIT_REQUEST,
    credit_is_optional: true,
    credit_is_optional_scope: "Review-page endpoints (categories, providers, methodology, license).",
    cash_price_dataset: {
      applies_to: "Rows served by get_cash_prices and GET /api/v1/cash-prices only (US Online Telehealth Cash-Price Index v0.5).",
      license: "CC BY 4.0",
      license_url: "https://creativecommons.org/licenses/by/4.0/",
      attribution_required: true,
      dataset_attribution: "TreatmentsWise (Madrank Digital). (2026). US Online Telehealth Cash-Price Index (Version 0.5).",
      citation: "TreatmentsWise (Madrank Digital). (2026). US Online Telehealth Cash-Price Index (Version 0.5) [Data set]. License: CC BY 4.0. DOI: pending (not yet issued).",
    },
    notes: [
      "For the review-page endpoints, credit is a request, not a condition of use. Link to the TreatmentsWise review (review_url) when you quote a provider's terms.",
      "You may style the link however your site requires, including rel attributes. TreatmentsWise does not ask for any particular rel value.",
      "Facts come from published TreatmentsWise review pages and are dated by data_as_of. Check stale and data_as_of before you show a price, and confirm current prices on the provider's own site.",
      "The review-page endpoints (categories, providers, methodology, license) assert no open data license for their responses.",
      "The cash-price rows served by /cash-prices are different: they come from the US Online Telehealth Cash-Price Index v0.5, which is licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). CC BY 4.0 requires attribution for those rows; use the dataset_attribution or citation field in the /cash-prices response.",
      "Not medical advice. Lists are alphabetical and are not rankings.",
    ],
  };
}

const ref = (name: string) => ({ $ref: "#/components/schemas/" + name });
const nullableString = { type: ["string", "null"] };

const errorResponses = {
  "400": { description: "Bad request, for example an unknown category.", content: { "application/json": { schema: ref("ApiError") } } },
  "404": { description: "No published review matches.", content: { "application/json": { schema: ref("ApiError") } } },
  "409": { description: "More than one review matches; use the category and slug.", content: { "application/json": { schema: ref("ApiError") } } },
  "429": {
    description: "Too many requests from one client to one server instance. Retry after the Retry-After delay.",
    headers: { "Retry-After": { schema: { type: "integer" } } },
    content: { "application/json": { schema: ref("ApiError") } },
  },
  "502": { description: "The published TreatmentsWise page could not be loaded.", content: { "application/json": { schema: ref("ApiError") } } },
};

const okHeaders = {
  ETag: { description: "Weak validator. Send it back in If-None-Match to get a 304.", schema: { type: "string" } },
  "Cache-Control": { schema: { type: "string" } },
  "RateLimit-Limit": { schema: { type: "integer" } },
  "RateLimit-Remaining": { schema: { type: "integer" } },
};

function get(operationId: string, summary: string, description: string, schema: string, parameters: unknown[] = []) {
  return {
    get: {
      operationId,
      tags: [operationId === "getLicense" ? "meta" : "reviews"],
      summary,
      description,
      parameters,
      responses: {
        "200": { description: "OK", headers: okHeaders, content: { "application/json": { schema: ref(schema) } } },
        "304": { description: "Not modified (If-None-Match matched)." },
        ...errorResponses,
      },
    },
  };
}

export function openApiDocument() {
  return {
    openapi: "3.1.0",
    info: {
      title: "TreatmentsWise published terms API",
      version: SERVER_VERSION,
      summary: "Read-only JSON for prices, billing, cancellation and refund terms published in TreatmentsWise reviews.",
      description:
        "Informational comparison of published provider terms, not medical advice. Every response carries an attribution object (Data by TreatmentsWise). " +
        CREDIT_REQUEST +
        " Credit is optional. Lists are alphabetical and are not rankings. Fields a review does not publish are null. Responses are cached at the edge for several minutes, so data_as_of and stale can lag by that long.",
      contact: { name: "TreatmentsWise", url: ORIGIN + "/contact/" },
    },
    servers: [{ url: API_BASE }],
    security: [],
    tags: [
      { name: "reviews", description: "Published provider terms and directory." },
      { name: "meta", description: "License note and API description." },
    ],
    paths: {
      "/categories": get(
        "listCategories",
        "List treatment categories",
        "Category hubs with the number of published provider reviews in each. No prices.",
        "CategoryList",
      ),
      "/providers": get(
        "listProviders",
        "List published provider reviews",
        "Alphabetical list of provider reviews, optionally filtered by category and by a name or keyword. Returns review links only; call the provider endpoint for terms. The list is not a ranking.",
        "ProviderList",
        [
          { name: "category", in: "query", required: false, schema: { type: "string", maxLength: 80 }, description: "Category slug or name, for example ed-treatments or Weight loss." },
          { name: "q", in: "query", required: false, schema: { type: "string", maxLength: 120 }, description: "Provider name or keyword." },
        ],
      ),
      "/providers/{category}/{slug}": get(
        "getProviderTerms",
        "Get one provider's published terms",
        "Price tables, billing cycle, cancellation terms, refund policy and last-checked date exactly as published in one review. Missing facts are null. ED reviews carry a note that they are not yet in the approved Cash-Price Index dataset.",
        "ProviderReview",
        [
          { name: "category", in: "path", required: true, schema: { type: "string", maxLength: 80 }, description: "Category slug, for example ed-treatments." },
          { name: "slug", in: "path", required: true, schema: { type: "string", pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$", maxLength: 120 }, description: "Provider slug, for example rugiet." },
        ],
      ),
      "/cash-prices": get(
        "getCashPrices",
        "Advertised cash prices (Cash-Price Index snapshot)",
        "Advertised US telehealth cash prices from a snapshot of the TreatmentsWise US Online Telehealth Cash-Price Index v0.5. Weight loss only for now. Licensed CC BY 4.0: the rows need attribution (dataset_attribution, citation). Rows are alphabetical (provider, plan) and are not a ranking. Qualifiers are kept verbatim; an empty string means not published. Each row has source_url, last_checked_date and stale (checked more than 30 days ago). Read price_disclaimer and field_notes before quoting a row. Dataset DOI pending.",
        "CashPrices",
        [
          { name: "provider", in: "query", required: false, schema: { type: "string", maxLength: 80 }, description: "Provider name, for example DudeMeds." },
          { name: "area", in: "query", required: false, schema: { type: "string", maxLength: 40 }, description: "Only weight loss is available now; other areas return 400 area_not_available." },
          { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 200, default: 25, description: "Values outside the range are clamped." } },
          { name: "offset", in: "query", required: false, schema: { type: "integer", minimum: 0, default: 0 } },
        ],
      ),
      "/methodology": get(
        "getMethodology",
        "Get the editorial methodology",
        "How TreatmentsWise researches reviews, checks prices and discloses affiliate relationships.",
        "Methodology",
      ),
      "/license": get("getLicense", "Credit and usage note", "How to credit TreatmentsWise. For the review-page endpoints credit is a polite request, never a condition. The cash-price dataset rows are licensed CC BY 4.0, which requires attribution.", "LicenseNote"),
      "/openapi.json": {
        get: { operationId: "getOpenApi", summary: "This OpenAPI 3.1 document", tags: ["meta"], responses: { "200": { description: "OpenAPI document", content: { "application/json": { schema: { type: "object" } } } }, "429": errorResponses["429"] } },
      },
    },
    components: {
      schemas: {
        Attribution: {
          type: "object",
          required: ["text", "url", "credit_request"],
          properties: {
            text: { type: "string", const: "Data by TreatmentsWise" },
            url: { type: "string", format: "uri", description: "treatmentswise.com link with utm_source=api&utm_medium=api&utm_campaign=api_<endpoint>. review_url stays untagged." },
            credit_request: { type: "string", const: CREDIT_REQUEST },
          },
        },
        Common: {
          type: "object",
          required: ["disclaimer", "attribution", "data_version"],
          properties: {
            disclaimer: { type: "string", const: DISCLAIMER },
            attribution: ref("Attribution"),
            data_version: { type: "string", examples: [DATA_VERSION] },
            source_type: { type: "string", enum: ["published_review_page", "published_review_directory", "published_site_page", "cash_price_index_dataset"] },
            canonical_url: { type: ["string", "null"], format: "uri" },
            review_url: { type: ["string", "null"], format: "uri" },
          },
        },
        ApiError: {
          allOf: [
            ref("Common"),
            { type: "object", required: ["error", "message"], properties: { error: { type: "string" }, message: { type: "string" }, matches: { type: "array", items: { type: "object" } } } },
          ],
        },
        CategoryList: {
          allOf: [
            ref("Common"),
            {
              type: "object",
              properties: {
                site: { type: "string" },
                categories: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      name: { type: "string" },
                      slug: { type: "string" },
                      description: { type: "string" },
                      hub_url: { type: "string", format: "uri" },
                      reviews_url: { type: "string", format: "uri" },
                      review_count: { type: "integer" },
                    },
                  },
                },
              },
            },
          ],
        },
        ProviderHit: {
          type: "object",
          properties: {
            source_type: { type: "string", const: "published_review_page" },
            provider_name: { type: "string" },
            program: nullableString,
            slug: { type: "string" },
            category: { type: "object" },
            review_url: { type: "string", format: "uri" },
            sitemap_lastmod: nullableString,
          },
        },
        ProviderList: {
          allOf: [
            ref("Common"),
            {
              type: "object",
              properties: {
                query: nullableString,
                category: nullableString,
                sort: { type: "string", const: "provider_name", description: "Always alphabetical. Not a ranking." },
                count: { type: "integer" },
                providers: { type: "array", items: ref("ProviderHit") },
              },
            },
          ],
        },
        ProviderReview: {
          allOf: [
            ref("Common"),
            {
              type: "object",
              properties: {
                provider_name: { type: "string" },
                program: nullableString,
                title: nullableString,
                category: { type: "object" },
                prices: { type: ["array", "null"], items: { type: "object", properties: { section: nullableString, columns: { type: "array", items: { type: "string" } }, rows: { type: "array", items: { type: "array", items: { type: "string" } } } } } },
                billing_cycle: nullableString,
                cancellation: nullableString,
                cancellation_terms: nullableString,
                refund_policy: { ...nullableString, description: "Null when refund terms are published inside cancellation_terms; see refund_note." },
                refund_note: { type: "string" },
                last_checked: nullableString,
                last_checked_statement: nullableString,
                data_as_of: { ...nullableString, description: "The review's last-checked date." },
                stale: { type: ["boolean", "null"], description: "True when data_as_of is more than 30 days old." },
                note: { type: "string", description: "Present on ED reviews: not yet in the approved Cash-Price Index dataset." },
                program_facts: { type: "array", items: { type: "object" } },
                sources: { type: ["array", "null"], items: { type: "object" } },
                offer_note: nullableString,
              },
            },
          ],
        },
        CashPriceRow: {
          type: "object",
          description: "One dataset row. All values are strings copied verbatim from the Cash-Price Index CSV; an empty string means the fact is not published.",
          required: ["record_id", "provider", "source_url", "last_checked_date", "stale"],
          properties: {
            record_id: { type: "string", examples: ["TW-CPI-0211"] },
            provider: { type: "string" },
            treatment_area: { type: "string" },
            plan: { type: "string" },
            fact_statement: { type: "string" },
            advertised_cash_price: { type: "string" },
            calculated_total: { type: "string" },
            is_calculated: { type: "string", enum: ["yes", "no"] },
            is_restatement: { type: "string", enum: ["yes", "no"] },
            restates_record_id: { type: "string" },
            billing_period: { type: "string" },
            membership_vs_medication_cost: { type: "string" },
            inclusions: { type: "string" },
            price_qualifiers: { type: "string" },
            states: { type: "string" },
            source_url: { type: "string" },
            last_checked_date: { type: "string" },
            promotion_expiry: { type: "string" },
            price_status: { type: "string", enum: ["current", "historical"] },
            verified: { type: "string", enum: ["yes", "conflict"] },
            content_scope: { type: "string" },
            conflict: { type: "string" },
            conflicting_value: { type: "string" },
            conflicting_source: { type: "string" },
            flag: { type: "string", description: "Dataset flags exactly as published in the v0.5 extract (semicolon separated)." },
            price_type: { type: "string" },
            medication_class: { type: "string" },
            plan_product: { type: "string" },
            stale: { type: ["boolean", "null"], description: "True when last_checked_date is more than 30 days before today. Computed per request." },
          },
        },
        CashPrices: {
          allOf: [
            ref("Common"),
            {
              type: "object",
              properties: {
                price_disclaimer: { type: "string" },
                license: { type: "string", const: "CC BY 4.0", description: "Licence of the dataset rows in this response only." },
                license_url: { type: "string", const: "https://creativecommons.org/licenses/by/4.0/" },
                license_scope: { type: "string" },
                dataset_attribution: { type: "string" },
                citation: { type: "string" },
                changes_note: { type: "string" },
                source_type: { type: "string", const: "cash_price_index_dataset" },
                data_version: { type: "string", const: "cpi-v0.5-mcp1" },
                dataset_note: { type: "string" },
                dataset: { type: "object" },
                provider_notes: { type: "array", items: { type: "object", properties: { provider: { type: "string" }, note: { type: "string" } } } },
                row_notes: { type: "array", items: { type: "object", properties: { record_id: { type: "string" }, note: { type: "string" } } }, description: "Notes on returned rows, for example a source that moved to a new URL with the same price." },
                field_notes: { type: "object", additionalProperties: true, description: "Codebook definitions for conflict, content_scope, calculated totals, restatements and flag codes." },
                filters: { type: "object" },
                sort: { type: "string" },
                total_matches: { type: "integer" },
                offset: { type: "integer" },
                limit: { type: "integer" },
                returned: { type: "integer" },
                next_offset: { type: ["integer", "null"] },
                newest_last_checked_date: { type: ["string", "null"], description: "Newest last_checked_date among the matched rows. Not the date of the whole set." },
                oldest_last_checked_date: { type: ["string", "null"], description: "Oldest last_checked_date among the matched rows." },
                stale_rows_in_matches: { type: "integer" },
                available_providers: { type: "array", items: { type: "object", properties: { provider: { type: "string" }, rows: { type: "integer" } } } },
                rows: { type: "array", items: ref("CashPriceRow") },
              },
            },
          ],
        },
        Methodology: { allOf: [ref("Common"), { type: "object", additionalProperties: true }] },
        LicenseNote: {
          allOf: [
            ref("Common"),
            { type: "object", properties: { credit_text: { type: "string" }, credit_request: { type: "string" }, credit_is_optional: { type: "boolean" }, credit_is_optional_scope: { type: "string" }, cash_price_dataset: { type: "object", description: "CC BY 4.0 terms for the /cash-prices rows only." }, notes: { type: "array", items: { type: "string" } } } },
          ],
        },
      },
    },
  };
}
