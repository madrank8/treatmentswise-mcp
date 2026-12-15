import { apiDeps, apiError, handleApi, preflight } from "@/src/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = params.get("q") ?? undefined;
  const category = params.get("category") ?? undefined;
  return handleApi(request, "providers", 600, async () => {
    if ((q && q.length > 120) || (category && category.length > 80)) {
      return apiError("bad_request", "q must be at most 120 characters and category at most 80.");
    }
    return apiDeps.service.listProviders(q, category);
  });
}

export function OPTIONS() {
  return preflight();
}
