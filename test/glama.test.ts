import { describe, expect, it } from "vitest";
import { GET as rootGlama } from "../app/.well-known/glama.json/route";
import { GET as mcpGlama } from "../app/mcp/.well-known/glama.json/route";
import { GLAMA_VERIFICATION } from "../src/glama";

describe("Glama ownership routes", () => {
  it.each([
    ["/.well-known/glama.json", rootGlama],
    ["/mcp/.well-known/glama.json", mcpGlama],
  ])("serves the claim at %s with status 200 and JSON", async (_path, handler) => {
    const response = handler();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = await response.json();
    expect(body).toEqual(GLAMA_VERIFICATION);
    expect(body.claim).toMatch(/^glama_claim_/);
    expect(body.$schema).toBe("https://glama.ai/mcp/schemas/connector.json");
  });
});
