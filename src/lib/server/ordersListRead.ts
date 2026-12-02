import 'server-only';
import { unstable_noStore as noStore } from 'next/cache';
import { withPageReadPhase } from '@/db/readBudget';
import { readCacheLoginScope } from '@/lib/server/authBootstrap';
import type { ActionResult } from '@/lib/server/authHelper';
import { resolveAuthorization, type AuthorizationSnapshot } from '@/lib/server/authorization';
import { readBetriebsruheInTransaction } from '@/modules/fundament/server-public';
import type { OperationalOrder } from '@/lib/types/operationalOrder';

export type OrderResponse = OperationalOrder & { cardReadErrorCode?: string | null };
export type OrdersListRead = ActionResult<OrderResponse[]> & { serverReadAt?: string; cacheLoginScope?: string };

export async function resolveOperationalReadAuthorization(): Promise<ActionResult<AuthorizationSnapshot>> {
  let authorization;
  try {
    authorization = await resolveAuthorization();
  } catch {
    return {
      ok: false,
      error: "DB_ERROR",
      message: "Auftragsdaten sind derzeit nicht verfügbar.",
    };
  }

  if (!authorization.ok) {
    if (authorization.reason === "AUTHORIZATION_UNAVAILABLE") {
      return {
        ok: false,
        error: "DB_ERROR",
        message: "Auftragsdaten sind derzeit nicht verfügbar.",
      };
    }
    return {
      ok: false,
      error: "UNAUTHORIZED",
      message: "Sitzung oder Berechtigung ist nicht verfügbar.",
    };
  }

  if (!authorization.data.permissions.includes("perm_view_leitstand")) {
    return {
      ok: false,
      error: "FORBIDDEN",
      message: "Auftragsansicht ist nicht erlaubt.",
    };
  }

  return { ok: true, data: authorization.data };
}

export async function getOrdersBaseDb(): Promise<OrdersListRead> {
  noStore();
  const authorization = await resolveOperationalReadAuthorization();
  if (!authorization.ok) {
    return authorization.error === 'FORBIDDEN' || authorization.error === 'UNAUTHORIZED'
      ? { ...authorization, serverReadAt: new Date().toISOString(), cacheLoginScope: await readCacheLoginScope() }
      : authorization;
  }
  try {
    const { getOperationalOrders } = await import('@/lib/server/operationalOrders');
    const data = await withPageReadPhase('orders.list.base', () =>
      getOperationalOrders(authorization.data, { purpose: 'today' }, readBetriebsruheInTransaction));
    return { ok: true, data, serverReadAt: new Date().toISOString() };
  } catch (error: unknown) {
    console.error('[ORDER_BASE_READ_ERROR]', { name: error instanceof Error ? error.name : 'UnknownError', code: 'ORDER_BASE_READ_FAILED' });
    return { ok: false, error: 'DB_ERROR', message: 'Auftragsdaten konnten nicht sicher geladen werden.' };
  }
}
