import { apiDeps, handleApi, preflight } from "@/src/api";
import { licenseNote } from "@/src/openapi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleApi(request, "license", 3600, async () => ({ ok: true as const, data: licenseNote() }), apiDeps);
}

export function OPTIONS() {
  return preflight();
}
