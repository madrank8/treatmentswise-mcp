import { apiDeps, handleApi, preflight } from "@/src/api";
import { openApiDocument } from "@/src/openapi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleApi(request, "openapi", 3600, async () => ({ ok: true as const, data: openApiDocument() }), apiDeps);
}

export function OPTIONS() {
  return preflight();
}
