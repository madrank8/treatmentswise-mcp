import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SERVER_DESCRIPTION } from "../src/constants";
import { buildServerCard } from "../src/server-card";

const root = path.join(import.meta.dirname, "..");

describe("registry manifests", () => {
  it("matches the official server.json constraints and points the remote URL at production", () => {
    const server = JSON.parse(readFileSync(path.join(root, "server.json"), "utf8"));
    expect(server.name).toBe("com.treatmentswise/mcp");
    expect(server.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    expect(server.description).toBe(SERVER_DESCRIPTION);
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.websiteUrl).toBe("https://treatmentswise.com");
    expect(server.remotes).toEqual([
      {
        type: "streamable-http",
        url: "https://mcp.treatmentswise.com/mcp",
      },
    ]);
    expect(server.repository).toEqual({
      url: "https://github.com/madrank8/treatmentswise-mcp",
      source: "github",
    });
  });

  it("publishes a LobeHub manifest with the health-wellness category and the six tools", () => {
    const plugin = JSON.parse(readFileSync(path.join(root, "lhm.plugin.json"), "utf8"));
    expect(plugin.identifier).toBe("treatmentswise");
    expect(plugin.name).toBe("TreatmentsWise");
    expect(plugin.version).toBe("1.2.0");
    expect(plugin.icon).toBe("https://mcp.treatmentswise.com/icon.png");
    expect(plugin.prompts.map((prompt: { name: string }) => prompt.name)).toEqual([
      "compare-providers",
      "cancellation-and-refund-terms",
      "explore-category",
    ]);
    expect(plugin.resources.map((resource: { uri: string }) => resource.uri)).toEqual([
      "treatmentswise://categories",
      "treatmentswise://methodology",
      "treatmentswise://about",
    ]);
    expect(plugin.category).toBe("health-wellness");
    expect(plugin.homepage).toBe("https://treatmentswise.com");
    expect(plugin.tags.length).toBeGreaterThan(0);
    expect(plugin.description.length).toBeGreaterThan(40);
    expect(plugin.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "list_categories",
      "search_providers",
      "get_provider_review",
      "compare_providers",
      "get_methodology",
      "get_cash_prices",
    ]);
    expect(plugin.cloudEndpoint).toBe("https://mcp.treatmentswise.com/mcp");
  });

  it("builds a Smithery server card for a known deployment origin", () => {
    const card = buildServerCard("https://mcp.treatmentswise.com/mcp");
    expect(card.websiteUrl).toBe("https://treatmentswise.com");
    expect(card.remotes[0]).toEqual({
      type: "streamable-http",
      url: "https://mcp.treatmentswise.com/mcp",
    });
  });
});
