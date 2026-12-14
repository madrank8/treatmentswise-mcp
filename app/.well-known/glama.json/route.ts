import { glamaResponse } from "@/src/glama";

export const dynamic = "force-static";

export function GET() {
  return glamaResponse();
}
