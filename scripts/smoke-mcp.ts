/**
 * End-to-end check: production server, MCP tools/list, and live review facts.
 * Requires `npm run build` first. Prints a transcript to stdout.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const port = Number(process.env.SMOKE_PORT ?? 3456);
const base = `http://127.0.0.1:${port}`;
const endpoint = `${base}/mcp`;

function startServer(): ChildProcess {
  return spawn(
    "npx",
    ["next", "start", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: new URL("..", import.meta.url),
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    },
  );
}

async function waitForServer(child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 60_000;
  let log = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    log += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    log += chunk.toString();
  });
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`next start exited ${child.exitCode}\n${log}`);
    }
    try {
      const response = await fetch(base);
      if (response.ok) return;
    } catch {
      // The server is still booting.
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`Timed out waiting for ${base}\n${log}`);
}

function textOf(result: { content?: Array<{ type: string; text?: string }> }): unknown {
  const text = result.content?.find((item) => item.type === "text")?.text ?? "";
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function main() {
  const child = startServer();
  const transcript: unknown[] = [];
  try {
    await waitForServer(child);
    const home = await fetch(base);
    const homeHtml = await home.text();
    if (!homeHtml.includes("https://treatmentswise.com/")) {
      throw new Error("Home page is missing the TreatmentsWise link.");
    }

    const cardResponse = await fetch(`${base}/.well-known/mcp/server-card.json`);
    const card = await cardResponse.json();
    transcript.push({ step: "server-card", status: cardResponse.status, card });
    const remote = String(card.remotes?.[0]?.url ?? "");
    const remoteUrl = new URL(remote);
    if (
      remote.includes("placeholder.invalid") ||
      !remoteUrl.pathname.endsWith("/mcp") ||
      !["127.0.0.1", "localhost"].includes(remoteUrl.hostname)
    ) {
      throw new Error(`Server card remote was ${remote}, expected a local /mcp URL.`);
    }

    const client = new Client({ name: "treatmentswise-smoke", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(endpoint));
    await client.connect(transport);
    const listed = await client.listTools();
    transcript.push({
      step: "tools/list",
      tools: listed.tools.map((tool) => ({
        name: tool.name,
        readOnlyHint: tool.annotations?.readOnlyHint,
        description: tool.description,
      })),
    });
    const names = listed.tools.map((tool) => tool.name).sort();
    const expected = [
      "compare_providers",
      "get_cash_prices",
      "get_methodology",
      "get_provider_review",
      "list_categories",
      "search_providers",
    ];
    if (JSON.stringify(names) !== JSON.stringify(expected)) {
      throw new Error(`Unexpected tools: ${names.join(", ")}`);
    }
    for (const tool of listed.tools) {
      if (tool.annotations?.readOnlyHint !== true) {
        throw new Error(`${tool.name} is missing readOnlyHint: true`);
      }
    }

    const reviews = [
      { url: "https://treatmentswise.com/hair-loss-treatments/reviews/ro/" },
      { slug: "rugiet", category: "ed-treatments" },
      { slug: "siphox-health", category: "blood-testing" },
    ];
    for (const arguments_ of reviews) {
      const result = await client.callTool({ name: "get_provider_review", arguments: arguments_ });
      const body = textOf(result);
      transcript.push({ step: "get_provider_review", arguments: arguments_, isError: result.isError, body });
      if (result.isError) {
        throw new Error(`get_provider_review failed for ${JSON.stringify(arguments_)}`);
      }
      const record = body as {
        review_url?: string;
        billing_cycle?: string | null;
        last_checked?: string | null;
        disclaimer?: string;
        provider_name?: string;
      };
      if (!record.review_url?.startsWith("https://treatmentswise.com/")) {
        throw new Error("Missing canonical review URL");
      }
      if (!record.billing_cycle) throw new Error(`No billing cycle for ${record.review_url}`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(record.last_checked ?? "")) {
        throw new Error(`No last-checked date for ${record.review_url}`);
      }
      if (record.disclaimer !== "Informational comparison of published provider terms, not medical advice.") {
        throw new Error("Disclaimer missing");
      }
    }

    const prices = await client.callTool({
      name: "get_cash_prices",
      arguments: { provider: "DudeMeds", limit: 3 },
    });
    const priceBody = textOf(prices) as {
      source_type?: string;
      license?: string;
      price_disclaimer?: string;
      field_notes?: unknown;
      data_version?: string;
      returned?: number;
      attribution?: { text?: string; credit_request?: string };
      rows?: Array<{ source_url?: string; stale?: boolean | null; record_id?: string }>;
    };
    transcript.push({ step: "get_cash_prices", isError: prices.isError, body: priceBody });
    if (
      prices.isError ||
      priceBody.source_type !== "cash_price_index_dataset" ||
      priceBody.data_version !== "cpi-v0.5-mcp1" ||
      priceBody.license !== "CC BY 4.0" ||
      !priceBody.price_disclaimer ||
      !priceBody.field_notes ||
      priceBody.attribution?.text !== "Data by TreatmentsWise" ||
      priceBody.attribution?.credit_request !== "Attribution required under CC BY 4.0: use dataset_attribution or citation." ||
      priceBody.returned !== 3 ||
      !priceBody.rows?.every((row) => row.source_url && typeof row.stale === "boolean")
    ) {
      throw new Error("get_cash_prices returned an unexpected shape");
    }
    const withheld = [
      "TW-CPI-0186", "TW-CPI-0200", "TW-CPI-0201", "TW-CPI-0202", "TW-CPI-0204", "TW-CPI-0205",
      "TW-CPI-0206", "TW-CPI-0083", "TW-CPI-0084", "TW-CPI-0085", "TW-CPI-0086", "TW-CPI-0032",
      "TW-CPI-0065", "TW-CPI-0066", "TW-CPI-0067", "TW-CPI-0068", "TW-CPI-0062", "TW-CPI-0063",
      "TW-CPI-0064", "TW-CPI-0036", "TW-CPI-0009", "TW-CPI-0044", "TW-CPI-0017", "TW-CPI-0049",
      "TW-CPI-0005", "TW-CPI-0060", "TW-CPI-0078", "TW-CPI-0103",
    ];
    const served: string[] = [];
    for (let offset = 0; offset < 400; offset += 50) {
      const page = await client.callTool({ name: "get_cash_prices", arguments: { limit: 50, offset } });
      const rows = (textOf(page) as { rows?: Array<{ record_id?: string }> }).rows ?? [];
      served.push(...rows.map((row) => row.record_id ?? ""));
      if (rows.length < 50) break;
    }
    if (served.length !== 213 || new Set(served).size !== 213) {
      throw new Error("Expected 213 distinct cash-price rows, got " + served.length);
    }
    if (served.some((id) => withheld.includes(id))) {
      throw new Error("A retired or held row is being served");
    }

    await client.close();
    console.log(JSON.stringify(transcript, null, 2));
  } finally {
    try {
      if (child.pid) process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
    child.stdout?.destroy();
    child.stderr?.destroy();
    child.unref();
  }
  process.exit(0);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
