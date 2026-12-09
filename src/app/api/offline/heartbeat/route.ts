import { sql } from 'drizzle-orm';
import { withPageReadHardDeadline } from '@/db/readBudget';

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const timeoutMs = 1_500;
const headers = { 'Cache-Control': 'no-store, max-age=0' };

/** Read-only reachability, without app data, identity or session. */
export async function GET() {
  try {
    await withPageReadHardDeadline(async () => {
      const { db } = await import('@/db');
      await db.transaction(async tx => {
        await tx.execute(sql`SELECT 1`);
      }, { accessMode: 'read only' });
    }, timeoutMs);
    return new Response(null, { status: 204, headers });
  } catch {
    return Response.json({ code: 'DATENBANK_NICHT_ERREICHBAR' }, { status: 503, headers });
  }
}
