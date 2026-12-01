import { getCustomersDb } from "@/lib/server/customersListRead";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  const result = await getCustomersDb();
  const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
  if (result.ok) return Response.json(result, { headers });
  const status = result.error === "FORBIDDEN" ? 403
    : result.error === "UNAUTHORIZED" && result.serverReadAt ? 401 : 503;
  return Response.json(result, { status, headers });
}
