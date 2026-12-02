import 'server-only';
import { unstable_noStore as noStore } from 'next/cache';
import { withPageReadPhase } from '@/db/readBudget';
import { readCacheLoginScope } from '@/lib/server/authBootstrap';
import type { ActionResult } from '@/lib/server/authHelper';
import { resolveAuthorization, type AuthorizationSnapshot } from '@/lib/server/authorization';
import { readBetriebsruheInTransaction, readShippingSettings } from '@/modules/fundament/server-public';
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

async function readFinishedDispatch(auth: AuthorizationSnapshot, orders: OperationalOrder[]) {
  const settings=await readShippingSettings({tenantId:auth.tenantId,actorId:auth.userId,canRead:true});
  if(settings.code==='UNAVAILABLE')return {code:'UNAVAILABLE' as const};
  const {readFinishedDispatchQueue}=await import('@/modules/orders/server-public');
  const {readCustomerProfiles}=await import('@/modules/customers/server-public');
  const {withPrivilegedTenantTransaction}=await import('@/lib/server/privilegedDb');
  const customerIds=[...new Set(orders.filter(order=>order.station==='fertig').map(order=>order.customerId))];
  let profiles:Awaited<ReturnType<typeof readCustomerProfiles>>|null=null;
  try{profiles=await withPrivilegedTenantTransaction(auth,tx=>readCustomerProfiles(tx,auth.tenantId,customerIds));}
  catch(error){console.error('[DISPATCH_CUSTOMER_MAIL_READ_FAILED]',error instanceof Error?error.name:'UnknownError');}
  return readFinishedDispatchQueue(auth,orders,settings.code==='OK'?settings.settings.dispatchPolicy??null:null,{
   readHasMail:async id=>{const customer=profiles?.get(id);if(!customer)throw Error('DISPATCH_CUSTOMER_NOT_FOUND');return !!customer.email?.trim();},
   readBilledWork:async(tx,tenantId,orderIds)=>{
    const {leseBerechneteMehrarbeitInTransaction}=await import('@/lib/server/commands/immutableInvoiceCommand');
    const {readInvoiceVat}=await import('@/modules/accounting/server-public');
    return leseBerechneteMehrarbeitInTransaction(tx,tenantId,orderIds,readInvoiceVat);
   },
  });
}

export async function getOrdersDb(): Promise<OrdersListRead> {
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
export async function getOrdersBaseDb(): Promise<OrdersListRead> {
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
