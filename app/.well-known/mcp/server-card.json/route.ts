import { buildServerCard, resolveMcpUrl } from "@/src/server-card";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const origin = new URL(request.url).origin;
  const card = buildServerCard(resolveMcpUrl(origin));
  return Response.json(card, {
    headers: {
      "Cache-Control": "public, max-age=300",
    },
  });
}
