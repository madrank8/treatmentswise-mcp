import { apiDeps, handleApi, preflight } from "@/src/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleApi(request, "methodology", 3600, () => apiDeps.service.getMethodology());
}

export function OPTIONS() {
  return preflight();
}
