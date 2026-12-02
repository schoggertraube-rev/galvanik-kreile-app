import { getOrdersBaseDb } from '@/lib/server/ordersListRead';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' };
  if (new URL(request.url).searchParams.get('stufe') !== 'basis') {
    return new Response(null, { status: 400, headers });
  }
  const result = await getOrdersBaseDb();
  const status = result.ok ? 200 : result.error === 'FORBIDDEN' ? 403
    : result.error === 'UNAUTHORIZED' ? 401 : 503;
  return Response.json(result, { status, headers });
}
