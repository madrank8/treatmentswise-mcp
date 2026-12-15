import { DISCLAIMER, PRIVACY_NOTE_DRAFT } from "@/src/constants";

const hubs = [
  ["Weight loss", "https://treatmentswise.com/weight-loss-treatments/"],
  ["ED treatments", "https://treatmentswise.com/ed-treatments/"],
  ["Testosterone / TRT", "https://treatmentswise.com/testosterone-replacement-therapy/"],
  ["Hormone therapy", "https://treatmentswise.com/hormone-replacement-therapy/"],
  ["Hair loss", "https://treatmentswise.com/hair-loss-treatments/"],
  ["Blood testing", "https://treatmentswise.com/blood-testing/"],
  ["Advanced wellness", "https://treatmentswise.com/advanced-wellness/"],
] as const;

export default function HomePage() {
  return (
    <main>
      <header>
        <p>Remote MCP server</p>
        <h1>TreatmentsWise provider terms</h1>
      </header>
      <p>
        This server answers questions about prices, billing cycles, cancellation
        terms, and refund policies that{" "}
        <a href="https://treatmentswise.com/">TreatmentsWise</a> has published in
        its provider reviews. It reads those public pages and returns the facts
        they state. It does not give medical advice, and it leaves unpublished
        details empty.
      </p>
      <p>
        Connect an MCP client to the Streamable HTTP endpoint. No API key is
        required.
      </p>
      <p className="endpoint">/mcp</p>
      <h2>What you can ask</h2>
      <ul>
        <li>Which treatment categories have reviews, and how many</li>
        <li>Which providers match a name, such as Rugiet or SiPhox Health</li>
        <li>The published price, billing, cancellation, and refund facts for one review</li>
        <li>A side-by-side comparison of those facts</li>
        <li>
          How TreatmentsWise researches reviews, from the{" "}
          <a href="https://treatmentswise.com/editorial-methodology/">
            editorial methodology
          </a>{" "}
          and its{" "}
          <a href="https://treatmentswise.com/editorial-methodology/#affiliates">
            advertising disclosure
          </a>
        </li>
      </ul>
      <div className="panel">
        <p>{DISCLAIMER}</p>
        <p>
          Start with the{" "}
          <a href="https://treatmentswise.com/reviews/">provider review directory</a>,
          or open a category hub on TreatmentsWise:
        </p>
        <ul>
          {hubs.map(([label, href]) => (
            <li key={href}>
              <a href={href}>{label}</a>
            </li>
          ))}
        </ul>
      </div>
      <p>
        A machine-readable description of this server is at{" "}
        <a href="/.well-known/mcp/server-card.json">/.well-known/mcp/server-card.json</a>.
      </p>
      <p>
        Prefer plain JSON? The same data is available over read-only GET endpoints, described at{" "}
        <a href="/api/v1/openapi.json">/api/v1/openapi.json</a>.
      </p>
      <p className="privacy-note">{PRIVACY_NOTE_DRAFT}</p>
      <footer>
        <p>
          Reviews live on TreatmentsWise, including{" "}
          <a href="https://treatmentswise.com/hair-loss-treatments/reviews/ro/">Ro hair loss</a>,{" "}
          <a href="https://treatmentswise.com/ed-treatments/reviews/rugiet/">Rugiet</a>,{" "}
          <a href="https://treatmentswise.com/hormone-replacement-therapy/reviews/inner-balance/">
            Inner Balance
          </a>
          , and{" "}
          <a href="https://treatmentswise.com/blood-testing/reviews/siphox-health/">
            SiPhox Health
          </a>
          .
        </p>
      </footer>
    </main>
  );
}
