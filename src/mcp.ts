import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { DISCLAIMER, SERVER_NAME, SERVER_VERSION } from "./constants";
import { TreatmentsWise, type Result } from "./service";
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

function payload(result: Result<unknown>) {
  const body = result.ok ? result.data : result.error;
  return {
    isError: !result.ok,
    content: [{ type: "text" as const, text: JSON.stringify(body, null, 2) }],
  };
}

function upstreamFailure(error: unknown) {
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

export function createTreatmentsWiseHandler(service = new TreatmentsWise()) {
  return createMcpHandler(
    (server) => {
      server.registerTool(
        "list_categories",
        {
          title: "List treatment categories",
          description:
            "List TreatmentsWise category hubs and how many provider reviews each one publishes. Counts come from the public reviews directory. Includes each hub URL and reviews index. Does not return prices.",
          inputSchema: z.object({}),
          annotations: READ_ONLY,
        },
        async () => {
          try {
            return payload(await service.listCategories());
          } catch (error) {
            return upstreamFailure(error);
          }
        },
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
        async ({ query, category }) => {
          try {
            return payload(await service.searchProviders(query, category));
          } catch (error) {
            return upstreamFailure(error);
          }
        },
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
        async ({ slug, url, category }) => {
          try {
            return payload(await service.getProviderReview({ slug, url, category }));
          } catch (error) {
            return upstreamFailure(error);
          }
        },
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
        async ({ slugs }) => {
          try {
            return payload(await service.compareProviders(slugs));
          } catch (error) {
            return upstreamFailure(error);
          }
        },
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
        async () => {
          try {
            return payload(await service.getMethodology());
          } catch (error) {
            return upstreamFailure(error);
          }
        },
      );
    },
    {
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      instructions:
        "Use TreatmentsWise tools to quote published provider prices, billing cycles, cancellation terms, and refund policies. If a field is null, say the review does not publish that fact. Do not give medical advice, diagnose, recommend a treatment, or fill in a price the page does not state. Cite the canonical review URL from the tool result. Every result includes this note: " +
        DISCLAIMER,
    },
  );
}
