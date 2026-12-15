import { apiDeps, handleApi, preflight } from "@/src/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleApi(request, "categories", 600, () => apiDeps.service.listCategories());
}

export function OPTIONS() {
  return preflight();
}
