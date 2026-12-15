import { apiDeps, apiError, handleApi, preflight } from "@/src/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function GET(
  request: Request,
  context: { params: Promise<{ category: string; slug: string }> },
) {
  const { category, slug } = await context.params;
  return handleApi(request, "provider_terms", 900, async () => {
    if (!SLUG.test(slug) || slug.length > 120 || category.length > 80) {
      return apiError("bad_request", "Use a category slug and a provider slug, for example ed-treatments/rugiet.");
    }
    return apiDeps.service.getProviderReview({ slug, category });
  });
}

export function OPTIONS() {
  return preflight();
}
