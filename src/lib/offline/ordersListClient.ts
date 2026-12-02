import type { OrdersListRead } from '@/lib/server/ordersListRead';

export async function fetchOrdersBaseList(signal: AbortSignal): Promise<OrdersListRead> {
  const response = await fetch('/api/lesen/auftraege?stufe=basis', { credentials: 'same-origin', signal });
  if (!response.ok && response.status !== 401 && response.status !== 403) {
    throw Object.assign(new Error('ORDER_LIST_READ_FAILED'), { status: response.status });
  }
  const result = await response.json();
  if (response.status === 401 && result.error === 'UNAUTHORIZED' && result.ok === undefined) {
    return { ok: false, error: 'UNAUTHORIZED', message: 'AUTH_ERROR: Nicht angemeldet' };
  }
  return result;
}
