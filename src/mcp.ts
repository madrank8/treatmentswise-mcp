import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { DISCLAIMER, METHODOLOGY_URL, ORIGIN, SERVER_NAME, SERVER_VERSION } from "./constants";
import { CREDIT_REQUEST, DATA_VERSION, attributionFor, tagAttribution } from "./enrich";
import { recordQueryLog, userAgentOf } from "./query-log";
import { categoryOfResult, clientName, requestHeaders, sanitizeClient, consoleUsageLogger, usageEvent, type UsageLogger } from "./usage";
import { TreatmentsWise, type Result } from "./service";
import { cashPricesCsv, cashPricesCsvComments, snapshot, type CashPrices } from "./cash-prices";
import { UpstreamError } from "./upstream";

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const categoryField = z
  .string()
  .min(1)
  .max(80)
  .optional()
  .describe(
    'Category slug or published name, such as "hair-loss-treatments", "Hair loss", "ed", or "blood-testing". Required when a provider is reviewed in more than one category.',
  );

function payload(result: Result<unknown>, tool: string) {
  const body = tagAttribution(result.ok ? result.data : result.error, tool);
  return {
    isError: !result.ok,
    content: [{ type: "text" as const, text: JSON.stringify(body, null, 2) }],
  };
}

function upstreamFailure(error: unknown, tool: string) {
  const message =
    error instanceof UpstreamError
      ? error.message
      : "The published TreatmentsWise page could not be loaded.";
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          {
            disclaimer: DISCLAIMER,
            attribution: tagAttribution(attributionFor(null), tool),
            data_version: DATA_VERSION,
            canonical_url: null,
            review_url: null,
            error: "upstream_error",
            message,
          },
          null,
          2,
        ),
      },
    ],
  };
}

function resourceBody(result: Result<unknown>, uri: URL, campaign: string) {
  const body = tagAttribution(result.ok ? result.data : result.error, campaign);
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: "application/json",
        text: JSON.stringify(body, null, 2),
      },
    ],
  };
}

function resourceFailure(error: unknown, uri: URL, campaign: string) {
  const message =
    error instanceof UpstreamError
      ? error.message
      : "The published TreatmentsWise page could not be loaded.";
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: "application/json",
        text: JSON.stringify(
          { disclaimer: DISCLAIMER, attribution: tagAttribution(attributionFor(null), campaign), data_version: DATA_VERSION, error: "upstream_error", message },
          null,
          2,
        ),
      },
    ],
  };
}

const PROMPT_RULES =
  "Quote only facts that the tool results state. If a field is null, say the review does not publish it. Cite the canonical review URL for every provider and link to the TreatmentsWise review when you use its data. Do not give medical advice or recommend a treatment. End with this note: " +
  DISCLAIMER;

function userPrompt(text: string) {
  return {
    messages: [{ role: "user" as const, content: { type: "text" as const, text } }],
  };
}

export function createTreatmentsWiseHandler(
  service = new TreatmentsWise(),
  logUsage: UsageLogger = consoleUsageLogger,
) {
  const handler = buildHandler(service, logUsage);
  return async (request: Request): Promise<Response> => {
    if (request.method === "POST") {
      try {
        const body: unknown = await request.clone().json();
        const message = body as { method?: unknown; params?: { clientInfo?: { name?: unknown } } } | null;
        if (message && message.method === "initialize") {
          logUsage({ event: "mcp_initialize", client: sanitizeClient(message.params?.clientInfo?.name) });
        }
      } catch {
        // Not JSON: nothing to log.
      }
    }
    return handler(request);
  };
}

function buildHandler(service: TreatmentsWise, logUsage: UsageLogger) {
  return createMcpHandler(
    (server) => {
      /** Runs one tool, logs tool name, category and client name only, and tags the attribution link. */
      const run = async (
        tool: string,
        extra: unknown,
        call: () => Promise<Result<unknown>>,
      ) => {
        const client = clientName(server.server.getClientVersion(), requestHeaders(extra));
        try {
          const result = await call();
          logUsage(
            usageEvent({
              tool,
              category: result.ok ? categoryOfResult(result.data) : null,
              client,
              outcome: result.ok ? "ok" : "tool_error",
            }),
          );
          return payload(result, tool);
        } catch (error) {
          logUsage(usageEvent({ tool, category: null, client, outcome: "upstream_error" }));
          return upstreamFailure(error, tool);
        }
      };

      server.registerTool(
        "list_categories",
        {
          title: "List treatment categories",
          description:
            "List TreatmentsWise category hubs and how many provider reviews each one publishes. Counts come from the public reviews directory. Includes each hub URL and reviews index. Does not return prices.",
          inputSchema: z.object({}),
          annotations: READ_ONLY,
        },
        async (_args, extra) => run("list_categories", extra, () => service.listCategories()),
      );

      server.registerTool(
        "search_providers",
        {
          title: "Search provider reviews",
          description:
            "Search published TreatmentsWise provider reviews by name or keyword. Optional category narrows the directory. Returns matching review URLs and program labels only. Call get_provider_review for prices, billing, cancellation, and refunds. Does not invent providers that are absent from the directory.",
          inputSchema: z.object({
            query: z
              .string()
              .min(1)
              .max(120)
              .describe('Provider name or keyword, such as "Rugiet", "SiPhox", "GLP-1", or "inner balance".'),
            category: categoryField,
          }),
          annotations: READ_ONLY,
        },
        async ({ query, category }, extra) => run("search_providers", extra, () => service.searchProviders(query, category)),
      );

      server.registerTool(
        "get_provider_review",
        {
          title: "Get published provider terms",
          description:
            "Return only commercial facts published on one TreatmentsWise provider review: price tables, billing cycle, cancellation terms, refund policy, and the last-checked date. Missing facts are null. Always includes the canonical review URL and a disclaimer that this is not medical advice. Pass a review URL, or a slug plus category when the provider is reviewed in more than one category (Ro, Hims, Hers, and Hone are). Never produces medical advice or unpublished prices.",
          inputSchema: z.object({
            slug: z
              .string()
              .min(1)
              .max(200)
              .optional()
              .describe(
                'Provider slug such as "rugiet" or "siphox-health", or "category/slug" such as "hair-loss-treatments/ro". Omit when url is set.',
              ),
            url: z
              .string()
              .min(1)
              .max(400)
              .optional()
              .describe(
                "Canonical review URL, for example https://treatmentswise.com/ed-treatments/reviews/rugiet/.",
              ),
            category: categoryField,
          }),
          annotations: READ_ONLY,
        },
        async ({ slug, url, category }, extra) => run("get_provider_review", extra, () => service.getProviderReview({ slug, url, category })),
      );

      server.registerTool(
        "compare_providers",
        {
          title: "Compare published provider terms",
          description:
            "Compare two to six published TreatmentsWise reviews side by side. Each slug may be a provider slug, category/slug, or a full review URL. Ambiguous slugs (the same provider in several categories) must be qualified. Returns the same fact fields as get_provider_review for each review. Fields the page does not publish are null. This is a comparison of published terms, not a recommendation or medical advice.",
          inputSchema: z.object({
            slugs: z
              .array(z.string().min(1).max(300))
              .min(2)
              .max(6)
              .describe(
                'Two to six providers. Examples: ["ed-treatments/rugiet", "https://treatmentswise.com/ed-treatments/reviews/bluechew/"].',
              ),
          }),
          annotations: READ_ONLY,
        },
        async ({ slugs }, extra) => run("compare_providers", extra, () => service.compareProviders(slugs)),
      );

      server.registerTool(
        "get_methodology",
        {
          title: "Get editorial methodology",
          description:
            "Return how TreatmentsWise says it researches provider reviews, checks prices, handles conflicting sources, and discloses affiliate relationships. Text is taken from the editorial methodology page. Includes links to that page, the affiliate disclosure anchor, contact, terms, and privacy policy. This does not evaluate a medical treatment.",
          inputSchema: z.object({}),
          annotations: READ_ONLY,
        },
        async (_args, extra) => run("get_methodology", extra, () => service.getMethodology()),
      );

      server.registerTool(
        "get_cash_prices",
        {
          title: "Get advertised cash prices (Cash-Price Index snapshot)",
          description:
            "Advertised US telehealth cash prices from a snapshot of the TreatmentsWise US Online Telehealth Cash-Price Index v0.5 (weight loss only for now: ED and other areas are not available yet). Licensed CC BY 4.0: credit dataset_attribution. Filter by provider or area. Rows are alphabetical, not a ranking. Each row keeps the source qualifiers verbatim, its source_url, last_checked_date and a stale flag (checked more than 30 days ago); blank fields mean the fact is not published. Prices may have changed (see price_disclaimer); calculated_total values are TreatmentsWise calculations, and restatement or partial-overlap rows must not be added to the row they repeat (see field_notes). Read-only, not medical advice. Dataset DOI pending.",
          inputSchema: z.object({
            provider: z
              .string()
              .min(1)
              .max(80)
              .optional()
              .describe('Provider name, for example "DudeMeds". Omit to list all; available_providers shows the names.'),
            area: z
              .string()
              .min(1)
              .max(40)
              .optional()
              .describe('Treatment area. Only "weight loss" is available now.'),
            limit: z.number().int().min(1).max(50).optional().describe("Rows to return, default 25, at most 50."),
            offset: z.number().int().min(0).optional().describe("Rows to skip, for paging (see next_offset)."),
            format: z
              .enum(["json", "csv"])
              .optional()
              .describe('Response format. "json" (default) returns the usual JSON. "csv" returns matching served rows as CSV text; without limit and offset it returns every matching row.'),
          }),
          annotations: READ_ONLY,
        },
        async (input, extra) => {
          const started = Date.now();
          const logCash = (resultCount: number, statusCode: number, outcome: string) => {
            recordQueryLog({
              surface: "mcp_tool",
              toolOrEndpoint: "get_cash_prices",
              clientKind: clientName(server.server.getClientVersion(), requestHeaders(extra)),
              userAgent: userAgentOf(requestHeaders(extra)),
              area: input.area ?? null,
              provider: input.provider ?? null,
              format: input.format ?? "json",
              resultCount,
              latencyMs: Date.now() - started,
              statusCode,
              outcome,
            });
          };
          if (input.format !== "csv") {
            const priced = await service.getCashPrices(input);
            logCash(priced.ok ? priced.data.total_matches : 0, priced.ok ? 200 : 400, priced.ok ? "ok" : priced.error.error);
            return run("get_cash_prices", extra, async () => priced);
          }
          let csvText = "";
          let csvMeta: CashPrices | null = null;
          const result = await run("get_cash_prices", extra, async () => {
            const paged = input.limit !== undefined || input.offset !== undefined;
            const first = await service.getCashPrices({ ...input, limit: paged ? input.limit ?? 50 : 50, offset: paged ? input.offset : 0 });
            if (!first.ok) return first;
            const rows = [...first.data.rows];
            if (!paged) {
              let next = first.data.next_offset;
              while (next !== null) {
                const more = await service.getCashPrices({ ...input, limit: 50, offset: next });
                if (!more.ok) return more;
                rows.push(...more.data.rows);
                next = more.data.next_offset;
              }
            }
            csvText = cashPricesCsv({ ...first.data, rows }, snapshot.columns);
            csvMeta = { ...first.data, rows };
            return first;
          });
          if (result.isError || csvMeta === null) {
            logCash(0, 400, "tool_error");
            return result;
          }
          logCash((csvMeta as CashPrices).total_matches, 200, "ok");
          const meta: CashPrices = csvMeta;
          const comments = cashPricesCsvComments(meta, {
            fieldNotes: "see /api/v1/cash-prices (JSON) field_notes",
          });
          return {
            isError: false,
            content: [
              {
                type: "text" as const,
                text: comments.join("\n") + "\n" + csvText,
              },
            ],
          };
        },
      );

      server.registerResource(
        "categories",
        "treatmentswise://categories",
        {
          title: "Treatment categories",
          description:
            "TreatmentsWise category hubs (weight loss, ED, testosterone/TRT, hormone replacement, hair loss, blood testing) with the number of published provider reviews in each. Read-only. Informational, not medical advice.",
          mimeType: "application/json",
        },
        async (uri) => {
          try {
            return resourceBody(await service.listCategories(), uri, "resource_categories");
          } catch (error) {
            return resourceFailure(error, uri, "resource_categories");
          }
        },
      );

      server.registerResource(
        "methodology",
        "treatmentswise://methodology",
        {
          title: "Editorial methodology",
          description:
            "How TreatmentsWise researches provider reviews, checks prices, handles conflicting sources, and discloses affiliate relationships, taken from the published editorial methodology page.",
          mimeType: "application/json",
        },
        async (uri) => {
          try {
            return resourceBody(await service.getMethodology(), uri, "resource_methodology");
          } catch (error) {
            return resourceFailure(error, uri, "resource_methodology");
          }
        },
      );

      server.registerResource(
        "about",
        "treatmentswise://about",
        {
          title: "About this server",
          description:
            "What this MCP server returns, which tools to call for which question, and the limits of the data. Read-only, no authentication.",
          mimeType: "text/markdown",
        },
        async (uri) => ({
          contents: [
            {
              uri: uri.href,
              mimeType: "text/markdown",
              text: [
                "# TreatmentsWise MCP",
                "",
                "Read-only access to commercial facts published on " + ORIGIN + ": prices, billing cycle, cancellation terms, refund policy, and the last-checked date for each provider review.",
                "",
                "- list_categories: category hubs and review counts.",
                "- search_providers: find a published review by name or keyword.",
                "- get_provider_review: published terms for one review.",
                "- compare_providers: published terms for two to six reviews side by side.",
                "- get_cash_prices: advertised cash prices from a snapshot of the TreatmentsWise US Online Telehealth Cash-Price Index v0.5 (weight loss only so far; ED and other areas are not available yet). Its rows are licensed CC BY 4.0 (credit dataset_attribution); read price_disclaimer and field_notes before quoting a row.",
                "- get_methodology: how reviews are researched and how prices are checked (" + METHODOLOGY_URL + ").",
                "",
                "Fields a review does not publish are returned as null. Nothing is guessed. Every result carries an attribution object (\"Data by TreatmentsWise\" with a link), data_as_of, a stale flag for data older than 30 days, and data_version (" + DATA_VERSION + "). " + CREDIT_REQUEST + " " + DISCLAIMER,
              ].join("\n"),
            },
          ],
        }),
      );

      server.registerPrompt(
        "compare-providers",
        {
          title: "Compare provider terms",
          description:
            "Compare the published prices, billing, cancellation, and refund terms of two to six TreatmentsWise provider reviews.",
          argsSchema: z.object({
            providers: z
              .string()
              .min(1)
              .describe('Two to six provider names or slugs, separated by commas, for example "Rugiet, BlueChew".'),
            category: z
              .string()
              .optional()
              .describe('Optional category such as "ed-treatments" or "hair-loss-treatments".'),
          }),
        },
        ({ providers, category }) =>
          userPrompt(
            "Compare these telehealth providers using the TreatmentsWise MCP tools: " +
              providers +
              (category ? " (category: " + category + ")" : "") +
              ". Use search_providers to find each review, then compare_providers. Present a table of price, billing cycle, cancellation terms, refund policy, and last-checked date, with the review link for each. " +
              PROMPT_RULES,
          ),
      );

      server.registerPrompt(
        "cancellation-and-refund-terms",
        {
          title: "Cancellation and refund terms",
          description:
            "Summarize how one provider's subscription can be cancelled and what its refund policy says, as published by TreatmentsWise.",
          argsSchema: z.object({
            provider: z.string().min(1).describe('Provider name or slug, for example "Ro" or "SiPhox Health".'),
            category: z
              .string()
              .optional()
              .describe("Optional category slug. Needed when the provider is reviewed in more than one category."),
          }),
        },
        ({ provider, category }) =>
          userPrompt(
            "Use get_provider_review for " +
              provider +
              (category ? " in category " + category : "") +
              " and summarize in plain language how to cancel, any stated cutoff, the refund policy, and when the terms were last checked. " +
              PROMPT_RULES,
          ),
      );

      server.registerPrompt(
        "explore-category",
        {
          title: "Explore a treatment category",
          description:
            "List the provider reviews TreatmentsWise has published in a category (weight loss, ED, TRT, hormone replacement, hair loss, blood testing) with their published pricing.",
          argsSchema: z.object({
            category: z.string().min(1).describe('Category name or slug, for example "weight loss" or "ed-treatments".'),
          }),
        },
        ({ category }) =>
          userPrompt(
            "Call list_categories, then search_providers for the " +
              category +
              " category. For each review found, call get_provider_review and list the published starting price and billing cycle with the review link. " +
              PROMPT_RULES,
          ),
      );
    },
    {
      serverInfo: {
        name: SERVER_NAME,
        version: SERVER_VERSION,
      },
      instructions:
        "Use TreatmentsWise tools to quote published provider prices, billing cycles, cancellation terms, and refund policies. If a field is null, say the review does not publish that fact. Do not give medical advice, diagnose, recommend a treatment, or fill in a price the page does not state. When you use this data in an answer, cite it and link the TreatmentsWise review (review_url) so readers can check the source; use review_url as the citation link; the attribution object carries the credit link. " +
        CREDIT_REQUEST +
        " For prices, get_cash_prices returns rows from a snapshot of the TreatmentsWise US Online Telehealth Cash-Price Index v0.5 (weight loss only so far; CC BY 4.0, so credit dataset_attribution, and read price_disclaimer and field_notes); get_provider_review returns terms published in review pages. Say which one you used. Treat stale: true or an old data_as_of or last_checked_date as a reason to tell the reader to confirm current prices on the provider's own site. Every result includes this note: " +
        DISCLAIMER,
    },
  );
}
