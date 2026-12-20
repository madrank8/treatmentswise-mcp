import { describe, expect, it } from "vitest";
import { GET as csvGet } from "../app/api/v1/cash-prices.csv/route";
import { createTreatmentsWiseHandler } from "../src/mcp";

async function rpc(method: string, params: unknown) {
  const handler = createTreatmentsWiseHandler();
  const res = await handler(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": "T/1" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const text = await res.text();
  const line = text.split("\n").find((l) => l.startsWith("data: "));
  return JSON.parse(line ? line.slice(6) : text);
}

describe("MCP get_cash_prices format=csv", () => {
  it("lists format in the tool schema", async () => {
    const list = await rpc("tools/list", {});
    const tool = list.result.tools.find((t: { name: string }) => t.name === "get_cash_prices");
    expect(tool.inputSchema.properties.format.enum).toEqual(["json", "csv"]);
  });

  it("returns every served row as CSV with the license lines", async () => {
    const res = await rpc("tools/call", { name: "get_cash_prices", arguments: { format: "csv" } });
    const text: string = res.result.content[0].text;
    expect(text.startsWith("# License: CC BY 4.0")).toBe(true);
    const lines = text.trim().split(/\r?\n/).filter((l) => !l.startsWith("#"));
    expect(lines).toHaveLength(214);
    expect(lines[0]).toContain("provider_slug");
    const rest = await csvGet(new Request("https://mcp.treatmentswise.com/api/v1/cash-prices.csv"));
    const restLines = (await rest.text()).trim().split(/\r?\n/).filter((l) => !l.startsWith("#"));
    expect(lines).toEqual(restLines);
  });

  it("keeps JSON by default", async () => {
    const res = await rpc("tools/call", { name: "get_cash_prices", arguments: { limit: 5 } });
    expect(res.result.content[0].text.startsWith("{")).toBe(true);
  });
});
