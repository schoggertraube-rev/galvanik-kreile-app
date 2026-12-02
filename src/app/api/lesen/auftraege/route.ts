import { getOrdersBaseDb, getOrdersDb } from "@/lib/server/ordersListRead";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const basis = new URL(request.url).searchParams.get("stufe") === "basis";
  const result = await (basis ? getOrdersBaseDb() : getOrdersDb());
  const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
  const status = result.ok ? 200 : result.error === "FORBIDDEN" ? 403
    : result.error === "UNAUTHORIZED" ? 401 : 503;
  return Response.json(result, { status, headers });
}
