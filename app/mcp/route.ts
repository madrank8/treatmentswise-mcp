import { createTreatmentsWiseHandler } from "@/src/mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const handler = createTreatmentsWiseHandler();

export { handler as GET, handler as POST, handler as DELETE };
