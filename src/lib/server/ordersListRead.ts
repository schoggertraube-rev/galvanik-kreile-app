import 'server-only';
import { unstable_noStore as noStore } from 'next/cache';
import { withPageReadPhase } from '@/db/readBudget';
import { readCacheLoginScope } from '@/lib/server/authBootstrap';
import type { ActionResult } from '@/lib/server/authHelper';
import { resolveAuthorization, type AuthorizationSnapshot } from '@/lib/server/authorization';
import type { TerminEinstellungenLeser } from '@/lib/server/orderStationRead';
import type { OperationalOrder } from '@/lib/types/operationalOrder';

export type OrderResponse = OperationalOrder & { cardReadErrorCode?: string | null };
type DispatchRow = Omit<NonNullable<OperationalOrder['finishedDispatch']>, 'state' | 'rank'> & {
  orderId: string;
  unavailable?: boolean;
};
type ReadFinishedDispatch = (auth: AuthorizationSnapshot, orders: OperationalOrder[]) =>
  Promise<{ code: 'OK'; rows: DispatchRow[] } | { code: 'FORBIDDEN' | 'UNAVAILABLE' }>;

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

export async function getOrdersDb(readBetriebsruheInTransaction: TerminEinstellungenLeser, readFinishedDispatch: ReadFinishedDispatch): Promise<ActionResult<OrderResponse[]> & {serverReadAt?:string;cacheLoginScope?:string}> {
  noStore();
  const authorization = await resolveOperationalReadAuthorization();
  if (!authorization.ok) return authorization.error==='FORBIDDEN'||authorization.error==='UNAUTHORIZED'?{...authorization,serverReadAt:new Date().toISOString(),cacheLoginScope:await readCacheLoginScope()}:authorization;

  try {
    const { getOperationalOrders } = await import("@/lib/server/operationalOrders");
    const [{ readTodayOrderCards }, orders] = await Promise.all([
      import("@/lib/server/orderCardRead"),
      withPageReadPhase('orders.list.source',()=>getOperationalOrders(authorization.data,undefined,readBetriebsruheInTransaction)),
    ]);
    const cardReads = await withPageReadPhase('orders.list.cards',()=>readTodayOrderCards(authorization.data,orders.map(order=>order.id)));
    const finished = orders.some(order => order.station === 'fertig')
      ? await withPageReadPhase('orders.list.dispatch', () => readFinishedDispatch(authorization.data, orders))
      : { code: 'OK' as const, rows: [] };
    const projections=new Map(finished.code==='OK'?finished.rows.map((row,rank)=>[row.orderId,{state:row.unavailable?'unavailable' as const:'available' as const,rank,...row}]):[]);
    const data: OrderResponse[] = orders.map((order) => {
      const cardRead = cardReads.get(order.id);
      return {
        ...order,
        ...(order.station==='fertig'?{finishedDispatch:projections.get(order.id)??{state:'unavailable' as const}}:{}),
        cardReadErrorCode: cardRead?.code === "OK"
          ? null
          : cardRead?.code === "UNAVAILABLE"
            ? cardRead.errorCode ?? "ORDER_CARD_READ_FAILED"
            : `ORDER_CARD_${cardRead?.code ?? "READ_FAILED"}`,
      };
    });
    return { ok: true, data,serverReadAt:new Date().toISOString(),cacheLoginScope:await readCacheLoginScope() };
  } catch (error: unknown) {
    console.error("[ORDER_READ_ERROR]", {name:error instanceof Error?error.name:'UnknownError',code:'ORDER_READ_FAILED'});
    return {
      ok: false,
      error: "DB_ERROR",
      message: "Auftragsdaten konnten nicht sicher geladen werden.",
    };
  }

}

/** The first list paint uses the same tenant-bound source as the full card read. */
export async function getOrdersBaseDb(readBetriebsruheInTransaction: TerminEinstellungenLeser): Promise<ActionResult<OrderResponse[]> & {serverReadAt?:string;cacheLoginScope?:string}> {
  noStore();
  const authorization=await resolveOperationalReadAuthorization();
  if(!authorization.ok)return authorization.error==='FORBIDDEN'||authorization.error==='UNAUTHORIZED'?{...authorization,serverReadAt:new Date().toISOString(),cacheLoginScope:await readCacheLoginScope()}:authorization;
  try{
   const {getOperationalOrders}=await import('@/lib/server/operationalOrders');
   const data=await withPageReadPhase('orders.list.base',()=>getOperationalOrders(authorization.data,{purpose:'today'},readBetriebsruheInTransaction));
   return {ok:true,data,serverReadAt:new Date().toISOString()};
  }catch(error:unknown){
   console.error('[ORDER_BASE_READ_ERROR]',{name:error instanceof Error?error.name:'UnknownError',code:'ORDER_BASE_READ_FAILED'});
   return {ok:false,error:'DB_ERROR',message:'Auftragsdaten konnten nicht sicher geladen werden.'};
  }
}
