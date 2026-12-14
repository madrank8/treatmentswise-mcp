import {
  FAVICON_URL,
  ICON_URL,
  PLACEHOLDER_MCP_URL,
  REGISTRY_NAME,
  SERVER_DESCRIPTION,
  SERVER_VERSION,
} from "./constants";

export interface ServerCard {
  $schema: string;
  name: string;
  title: string;
  description: string;
  version: string;
  websiteUrl: string;
  repository: { url: string; source: string };
  icons: Array<{ src: string; mimeType: string; sizes: string[] }>;
  remotes: Array<{ type: "streamable-http"; url: string }>;
}

export function buildServerCard(mcpUrl: string = PLACEHOLDER_MCP_URL): ServerCard {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
    name: REGISTRY_NAME,
    title: "TreatmentsWise",
    description: SERVER_DESCRIPTION,
    version: SERVER_VERSION,
    websiteUrl: "https://treatmentswise.com",
    repository: {
      url: "https://github.com/madrank8/treatmentswise-mcp",
      source: "github",
    },
    icons: [
      {
        src: ICON_URL,
        mimeType: "image/png",
        sizes: ["512x512"],
      },
      {
        src: FAVICON_URL,
        mimeType: "image/svg+xml",
        sizes: ["any"],
      },
    ],
    remotes: [{ type: "streamable-http", url: mcpUrl }],
  };
}

/** Public MCP endpoint. MCP_PUBLIC_URL overrides the request host after a custom domain or proxy. */
export function resolveMcpUrl(requestOrigin: string): string {
  const configured = process.env.MCP_PUBLIC_URL?.trim();
  const base = (configured || requestOrigin).replace(/\/$/, "");
  return base.endsWith("/mcp") ? base : `${base}/mcp`;
}
