import { handleCashPricesCsv } from "@/src/csv-export";
import { preflight } from "@/src/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleCashPricesCsv(request, "cash_prices_csv");
}

export function OPTIONS() {
  return preflight();
}
