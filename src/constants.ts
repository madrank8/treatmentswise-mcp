/** Exact note attached to every tool response. */
export const DISCLAIMER =
  "Informational comparison of published provider terms, not medical advice.";

export const ORIGIN = "https://treatmentswise.com";

export const SERVER_NAME = "treatmentswise";
export const SERVER_VERSION = "1.2.0";
export const REGISTRY_NAME = "com.treatmentswise/mcp";

/** Registry description. The MCP Registry rejects descriptions longer than 100 characters. */
export const SERVER_DESCRIPTION =
  "Read-only prices, billing, cancellation, and refund facts from TreatmentsWise reviews.";

/**
 * Registry and manifest files keep this URL until the Vercel (or proxied) URL is known.
 * The live server card replaces it with the deployment origin.
 */
export const PLACEHOLDER_MCP_URL =
  "https://placeholder.invalid/REPLACE_WITH_DEPLOYED_MCP_URL";

export const ICON_URL = "https://mcp.treatmentswise.com/icon.png";

export const FAVICON_URL =
  "https://treatmentswise.com/cdn-assets/treatmentswise/favicon.svg";

export const USER_AGENT =
  "TreatmentsWiseMCP/1.0 (+https://treatmentswise.com; read-only)";

export const REVIEWS_INDEX = `${ORIGIN}/reviews/`;
export const SITEMAP_URL = `${ORIGIN}/sitemap.xml`;
export const METHODOLOGY_URL = `${ORIGIN}/editorial-methodology/`;

export const DIRECTORY_TTL_MS = 30 * 60 * 1000;
export const SITEMAP_TTL_MS = 30 * 60 * 1000;
export const REVIEW_TTL_MS = 6 * 60 * 60 * 1000;
export const METHODOLOGY_TTL_MS = 12 * 60 * 60 * 1000;

export const UPSTREAM_TIMEOUT_MS = 8_000;
export const UPSTREAM_CONCURRENCY = 3;

/**
 * DRAFT for Levi's approval. Shown on the landing page in this preview branch only.
 * Do not release to production until Levi has approved the exact wording.
 */
export const PRIVACY_NOTE_DRAFT =
  "Usage note: this server logs only the tool called, the category and the client app name, never queries, IP addresses or personal data; our host, Vercel, keeps its own standard request logs.";
