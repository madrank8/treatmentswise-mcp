export const GLAMA_VERIFICATION = {
  $schema: "https://glama.ai/mcp/schemas/connector.json",
  claim: "glama_claim_jy1il1im_pERacgmNsjTVw4plUR3Y35f",
} as const;

export function glamaResponse(): Response {
  return new Response(JSON.stringify(GLAMA_VERIFICATION, null, 2) + "\n", {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
