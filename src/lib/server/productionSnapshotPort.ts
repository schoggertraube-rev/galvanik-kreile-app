import 'server-only';
import {recordObservedFailure} from './actionObservation';
import {sql,type SQL} from 'drizzle-orm';
import {createHash} from 'node:crypto';
import {PRODUCTION_PRICING_RETRY_COPY} from '@/ui/situationCatalog';
import {hasAuthorizationArea} from '@/lib/auth/authorizationContract';
import type {PrivilegedTenantTransaction} from './privilegedDb';
import {readOrderCommercialQuote,type OrderCommercialQuote} from './orderQuoteReadPort';
import type {AuthorizationSnapshot} from './authorization';
import type {TodayProductionPosition,TodayProductionWeek} from '@/lib/today/todayDashboardPolicy';
import {withPrivilegedTenantTransaction,withTenantSavepoint} from './privilegedDb';
/** R2: real immutable receipt context survives rollback of the pricing savepoint.
 * The root completion composition binds it to the normal TaskWriter; missing
 * task evidence keeps the device original pending after the physical commit. */
type PricingFailureSource={phase:'basis';orderId:string;productionEventId:string;itemId:string}|{phase?:'nachtrag';orderId:string;productionEventId:string;itemId:string;pricingEventId:string;pricingOccurredAt:string};
export class ProductionPricingRetryNeeded extends Error {
 constructor(readonly source:PricingFailureSource,cause:unknown){super('PRODUCTION_PRICING_RETRY_REQUIRED',{cause});this.name='ProductionPricingRetryNeeded';recordObservedFailure('PRODUCTION_PRICING_RETRY_REQUIRED');}
}
type ProductionPositionAmount={date:string;orderId:string;itemId:string;netCents:string|null};

async function qualifyProductionPositions(auth:AuthorizationSnapshot,amounts:ProductionPositionAmount[]|null):Promise<NonNullable<TodayProductionWeek['positions']>>{
 if(!Array.isArray(amounts))return {rows:[],complete:false};
 if(!amounts.length)return {rows:[],complete:true};
 const {readTodayOrderCards}=await import('./orderCardRead');
 const cards=await readTodayOrderCards(auth,[...new Set(amounts.map(row=>row.orderId))]);
 const positions:TodayProductionPosition[]=[];
 for(const amount of amounts){
  const card=cards.get(amount.orderId);
  if(card?.code!=='OK')continue;
  const item=card.data.items.find(item=>item.id===amount.itemId);
  const netCents=amount.netCents===null?null:Number(amount.netCents);
  if(!item||(netCents!==null&&!Number.isSafeInteger(netCents)))continue;
  positions.push({date:amount.date,orderId:amount.orderId,itemId:item.id,orderNumber:card.data.orderNumber,customerName:card.data.customerName,name:item.name,netCents});
 }
 return {rows:positions,complete:positions.length===amounts.length};
}

/** U-264: all active logins see the total. Position amounts use the order and price rights. */
export async function readProductionWeek(auth:AuthorizationSnapshot,onDate?:string,includePositions=false){
 if(onDate!==undefined&&(!/^\d{4}-\d{2}-\d{2}$/.test(onDate)||!Number.isFinite(Date.parse(onDate))||new Date(onDate).toISOString().slice(0,10)!==onDate))return {code:'VALIDATION_ERROR' as const};
 const canReadDailyAmounts=hasAuthorizationArea(auth,'buchhaltung');
 const canReadPositions=canReadDailyAmounts&&hasAuthorizationArea(auth,'preise')&&hasAuthorizationArea(auth,'auftraege');
 const loadPositions=includePositions&&canReadPositions;
 try{
  const {data,amounts}=await withPrivilegedTenantTransaction(auth,async tx=>{
  const rows=await tx.execute<{week_start:string;week_end:string;net_cents:string;unpriced:number;days:{date:string;netCents:string}[]|null;positions:ProductionPositionAmount[]|null}>(sql`WITH bounds AS (
   SELECT date_trunc('week',coalesce(${onDate??null}::date,(statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date))::date AS first
  ), contributions AS (
   SELECT (snapshot.occurred_at AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Berlin')::date AS day,
    snapshot.order_id,snapshot.item_id,snapshot.direction*snapshot.net_cents AS net_cents
   FROM private.order_production_snapshots snapshot CROSS JOIN bounds
   WHERE snapshot.tenant_id=${auth.tenantId} AND snapshot.valuation='captured'
    AND (snapshot.occurred_at AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Berlin')>=bounds.first
    AND (snapshot.occurred_at AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Berlin')<bounds.first+7
  ), daily AS (
   SELECT day,coalesce(sum(net_cents),0) AS net_cents FROM contributions GROUP BY day
  ), positions AS (
   SELECT day,order_id,item_id,sum(net_cents) AS net_cents FROM contributions GROUP BY day,order_id,item_id
  )
   SELECT bounds.first::text AS week_start,(bounds.first+7)::text AS week_end,
    coalesce((SELECT sum(net_cents) FROM daily),0)::text AS net_cents,
    CASE WHEN ${canReadDailyAmounts} THEN
     coalesce((SELECT jsonb_agg(jsonb_build_object('date',day::text,'netCents',net_cents::text) ORDER BY day) FROM daily),'[]'::jsonb)
    END AS days,
    CASE WHEN ${loadPositions} THEN
     coalesce((SELECT jsonb_agg(jsonb_build_object('date',day::text,'orderId',order_id,'itemId',item_id,'netCents',net_cents::text) ORDER BY day,order_id,item_id) FROM positions),'[]'::jsonb)
    END AS positions,
    (SELECT count(*)::int FROM private.order_production_snapshots base WHERE base.tenant_id=${auth.tenantId} AND base.valuation='captured' AND base.component='base' AND base.direction=1 AND base.net_cents IS NULL
     AND NOT EXISTS(SELECT 1 FROM private.order_production_snapshots other WHERE other.item_id=base.item_id AND (other.reverses_event_id=base.event_id AND other.component='base' OR other.origin_event_id=base.event_id AND other.component='pricing'))) AS unpriced
 FROM bounds`);
  if(rows.length!==1||!Number.isSafeInteger(Number(rows[0].net_cents)))throw Error('PRODUCTION_WEEK_AMOUNT_INVALID');
  const row=rows[0];
  const data:TodayProductionWeek={weekStart:row.week_start,weekEndExclusive:row.week_end,netCents:Number(row.net_cents),currentlyUnpricedItemCount:row.unpriced};
  if(canReadPositions)data.canReadPositions=true;
  if(canReadDailyAmounts){
   if(!Array.isArray(row.days))throw Error('PRODUCTION_DAY_SOURCE_MISSING');
   const days=row.days.map(day=>({date:day.date,netCents:Number(day.netCents)}));
   if(!days.every(day=>Number.isSafeInteger(day.netCents)))throw Error('PRODUCTION_DAY_AMOUNT_INVALID');
   data.days=days;
  }
  return {data,amounts:row.positions};
  });
  if(loadPositions){
   // Release the aggregate transaction before the existing batch card reader acquires a connection.
   try{data.positions=await qualifyProductionPositions(auth,amounts);}
   catch(error){console.error('[PRODUCTION_WEEK_POSITIONS_FAILED]',error instanceof Error?error.name:'UnknownError');data.positions={rows:[],complete:false};}
  }
  return {code:'OK' as const,data};
 }catch(error){console.error('[PRODUCTION_WEEK_READ_FAILED]',error instanceof Error?error.message:'UnknownError');return {code:'UNAVAILABLE' as const};}
}

/** Price evidence is read from the existing immutable business receipts, not
 * reconstructed from today's values. The historical unit feeds the same completion
 * amount calculation as online; quotes still use the canonical quote port. */
async function historicalProductionEvidence(tx:PrivilegedTenantTransaction,tenantId:string,orderId:string,itemId:string,at:string,quantity:string,quoted:boolean){
 const rows=await tx.execute<{quantity_id:string|null;price_id:string|null;quantity_matches:boolean;price_cents:string|null}>(sql`WITH quantities AS (
  SELECT event.id,event.created_at,item.value->>'quantity' AS quantity,item.value->>'unitPriceCents' AS cents
  FROM private.order_intake_receipts receipt JOIN public.events event ON event.id=receipt.event_id AND event.tenant_id=receipt.tenant_id AND event.order_id=receipt.order_id
  CROSS JOIN LATERAL jsonb_array_elements(receipt.items_snapshot) item(value)
  WHERE receipt.tenant_id=${tenantId} AND receipt.order_id=${orderId} AND event.status='success' AND event.event_type='ORDER_INTAKE_CREATED_V1' AND item.value->>'id'=${itemId}
  UNION ALL
  SELECT event.id,event.created_at,item.value->>'quantity',item.value->>'unitPriceCents' FROM public.events event CROSS JOIN LATERAL jsonb_array_elements(event.payload->'items') item(value)
  WHERE event.tenant_id=${tenantId} AND event.order_id=${orderId} AND event.status='success' AND event.event_type='ORDER_CONTENT_CHANGED_V1' AND item.value->>'id'=${itemId}
 ), prices AS (
  SELECT id,created_at,cents FROM quantities
  UNION ALL
  SELECT event.id,event.created_at,item.value->>'unitPriceCents' FROM public.events event CROSS JOIN LATERAL jsonb_array_elements(event.payload->'prices') item(value)
  WHERE event.tenant_id=${tenantId} AND event.order_id=${orderId} AND event.status='success' AND event.event_type='ORDER_INVOICE_PRICES_SET_V1' AND item.value->>'itemId'=${itemId}
 ), q AS (SELECT * FROM quantities WHERE created_at<=${at}::timestamptz AT TIME ZONE 'UTC' ORDER BY created_at DESC,id DESC LIMIT 1),
 p AS (SELECT * FROM prices WHERE created_at<=${at}::timestamptz AT TIME ZONE 'UTC' ORDER BY created_at DESC,id DESC LIMIT 1),
 award AS (SELECT event.id FROM private.quote_conversion_receipts receipt JOIN public.events event ON event.id=receipt.event_id AND event.tenant_id=receipt.tenant_id
  WHERE receipt.tenant_id=${tenantId} AND receipt.order_id=${orderId} AND event.status='success' AND event.created_at<=${at}::timestamptz AT TIME ZONE 'UTC' AND receipt.created_at<=${at}::timestamptz)
 SELECT (SELECT id FROM q) AS quantity_id,CASE WHEN ${quoted} THEN (SELECT id FROM award) ELSE (SELECT id FROM p) END AS price_id,
 coalesce((SELECT quantity::numeric=${quantity}::numeric FROM q),false) AS quantity_matches,
 (SELECT cents FROM p) AS price_cents`);
 if(rows.length!==1)throw Error('PRODUCTION_HISTORICAL_SOURCE_AMBIGUOUS');
 const row=rows[0];return row.quantity_matches&&(quoted||row.price_cents!==null)&&row.price_id&&row.quantity_id?{historicalPriceEventId:row.price_id,historicalQuantityEventId:row.quantity_id,unitPriceCents:row.price_cents}:null;
}

/** Capture the base position price at the existing completion edge. Extra work
 * belongs to its frozen receipt, never to the current hourly rate here. */
export async function appendProductionCompletion(tx:PrivilegedTenantTransaction,tenantId:string,orderId:string,eventId:string,itemIds:readonly string[]){
 for(const itemId of itemIds){
  let followup:ProductionPricingRetryNeeded|undefined;
  try{await withTenantSavepoint(tx,async nested=>{
   try{await appendProductionCompletionWork(nested,tenantId,orderId,eventId,[itemId]);}
   catch(error){if(error instanceof ProductionPricingRetryNeeded){followup=error;return;}throw error;}
  });}catch(error){throw new ProductionPricingRetryNeeded({phase:'basis',orderId,productionEventId:eventId,itemId},error);}
  if(followup)throw followup;
 }
}

type Gutanteil = { gut: string; gesamt: string };

function produktionsNetto(positionsnetto: SQL, anteil?: Gutanteil) {
 return anteil ? sql`round((${positionsnetto}) * ${anteil.gut}::numeric / ${anteil.gesamt}::numeric)::bigint`
   : sql`round(${positionsnetto})::bigint`;
}

async function appendProductionCompletionWork(tx:PrivilegedTenantTransaction,tenantId:string,orderId:string,eventId:string,itemIds:readonly string[]){
 if(!itemIds.length)return;
 const [occurrence]=await tx.execute<{
  offline:boolean;at:string;type:string;itemId:string|null;version:number;
  gut:string|null;gesamt:string|null;
 }>(sql`SELECT event.payload ? 'offlineOriginal' AS offline,
   to_char(private.order_production_time_v1(event),'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at,
   event.event_type AS type,event.item_id AS "itemId",event.aggregate_version AS version,
   event.payload->'meldung'->>'gut' AS gut,event.payload->>'gesamtStueckzahl' AS gesamt
   FROM public.events event WHERE event.tenant_id=${tenantId} AND event.order_id=${orderId} AND event.id=${eventId}`);
 if(!occurrence)throw Error('PRODUCTION_EVENT_SOURCE_MISSING');
 let anteil:Gutanteil|undefined;
 if(occurrence.type==='ORDER_ITEM_QUANTITY_REPORTED_V1'){
  const {gut,gesamt}=occurrence;
  if(!gut||!gesamt||!Number.isSafeInteger(Number(gut))||!Number.isSafeInteger(Number(gesamt))
    ||Number(gut)<1||Number(gut)>Number(gesamt)||itemIds.length!==1||itemIds[0]!==occurrence.itemId){
   throw Error('PRODUCTION_QUANTITY_SOURCE_INVALID');
  }
  anteil={gut,gesamt};
 }
 const origins=await tx.execute<{source:string|null;nacharbeit_zu:string|null;has_quote:boolean}>(sql`SELECT source,nacharbeit_zu,EXISTS(SELECT 1 FROM private.quote_conversion_receipts receipt WHERE receipt.tenant_id=orders.tenant_id AND receipt.order_id=orders.id) AS has_quote FROM public.orders WHERE tenant_id=${tenantId} AND id=${orderId}`);
 if(origins.length!==1)throw Error('PRODUCTION_ORDER_SOURCE_MISSING');
 const origin=origins[0],rework=origin.source==='REKLAMATION_NACHARBEIT';
 if(rework&&!origin.nacharbeit_zu)throw Error('PRODUCTION_REWORK_SOURCE_MISSING');
 const quote=!rework&&origin.has_quote?await readOrderCommercialQuote(tx,tenantId,orderId):null;
 const rows=await tx.execute<{id:string;quantity:string;unit:string|null;unit_cents:string|null;active:boolean}>(sql`SELECT item.id,item.quantity::text,item.unit,round(item.preis_netto*100)::text AS unit_cents,
 (EXISTS(SELECT 1 FROM private.order_production_snapshots positive WHERE positive.tenant_id=item.tenant_id AND positive.valuation='captured' AND positive.item_id=item.id AND positive.direction=1 AND positive.component='base' AND (positive.event_id=${eventId} OR NOT ${Boolean(anteil)} AND (SELECT created_at FROM public.events WHERE id=positive.event_id)<=(SELECT created_at FROM public.events WHERE id=${eventId}) AND NOT EXISTS(SELECT 1 FROM private.order_production_snapshots negative WHERE negative.reverses_event_id=positive.event_id AND negative.item_id=positive.item_id AND negative.component='base' AND (SELECT created_at FROM public.events WHERE id=negative.event_id)<=(SELECT created_at FROM public.events WHERE id=${eventId}))))
 OR (${occurrence.type==='ORDER_FROZEN_V1'} AND EXISTS (
   SELECT 1 FROM public.events teilmeldung WHERE teilmeldung.tenant_id=item.tenant_id AND teilmeldung.order_id=item.order_id
     AND teilmeldung.item_id=item.id AND teilmeldung.event_type='ORDER_ITEM_QUANTITY_REPORTED_V1'
     AND teilmeldung.status='success' AND teilmeldung.aggregate_version<=${occurrence.version}
 ))) AS active
 FROM public.items item WHERE item.tenant_id=${tenantId} AND item.order_id=${orderId} AND item.id=ANY(ARRAY[${sql.join(itemIds.map(id=>sql`${id}`),sql`, `)}]::text[]) ORDER BY item.id`);
 if(rows.length!==new Set(itemIds).size)throw Error('PRODUCTION_ITEM_SOURCE_MISSING');
 for(const item of rows){
  // Der Gesamtabschluss übernimmt für belegte Teilmengen die schon gebuchten Gutstücke.
  if(item.active)continue;
  const priced=quote?.positions.find(position=>position.itemId===item.id);
  const historical=occurrence.offline&&!rework?await historicalProductionEvidence(tx,tenantId,orderId,item.id,occurrence.at,item.quantity,Boolean(priced)):null;
  const positionsnetto=priced ? sql`${priced.lineTotalCents}::numeric*${item.quantity}::numeric/${priced.quantity}::numeric`
    : sql`${occurrence.offline?historical?.unitPriceCents??null:item.unit_cents}::numeric*${item.quantity}::numeric`;
  const net=occurrence.offline&&!rework&&!historical ? sql`NULL::bigint`
    : rework ? sql`0::bigint` : produktionsNetto(positionsnetto,anteil);
  const snapshotMenge=anteil?.gut??item.quantity;
  const snapshotEinheit=anteil?'stueck':item.unit;
  const source={...(historical?{historicalPriceEventId:historical.historicalPriceEventId,historicalQuantityEventId:historical.historicalQuantityEventId}:{}),...(occurrence.offline&&!rework&&!historical?{offlineUnvalued:true}:{}),...(rework?{kind:'rework',complaintId:origin.nacharbeit_zu}:priced&&quote?{kind:'quote',quoteId:quote.quoteId,edition:quote.edition,position:priced.position}:{kind:'item',itemId:item.id})};
  const saved=await tx.execute<{event_id:string;item_id:string}>(sql`INSERT INTO private.order_production_snapshots(event_id,tenant_id,order_id,item_id,occurred_at,direction,quantity,unit,net_cents,rework,valuation,price_source)
   SELECT event.id,event.tenant_id,event.order_id,${item.id},private.order_production_time_v1(event),1,${snapshotMenge}::numeric,${snapshotEinheit},${net}::bigint,${rework},'captured',${JSON.stringify(source)}::jsonb FROM public.events event WHERE event.tenant_id=${tenantId} AND event.order_id=${orderId} AND event.id=${eventId} RETURNING event_id,item_id`);
  if(saved.length!==1||saved[0].event_id!==eventId||saved[0].item_id!==item.id)throw Error('PRODUCTION_COMPLETION_NOT_SAVED');
  if(occurrence.offline&&!rework)await withTenantSavepoint(tx,nested=>appendHistoricalOfflinePricing(nested,tenantId,orderId,eventId,item.id,item.quantity,snapshotEinheit,occurrence.at,quote,anteil));
 }
}

/** PL12:01: supplement only from real recorded prices, in those actual
 * receipts' weeks; never manufacture a pricing event at reconciliation time. */
async function appendHistoricalOfflinePricing(tx:PrivilegedTenantTransaction,tenantId:string,orderId:string,baseEventId:string,itemId:string,quantity:string,unit:string|null,at:string,quote:OrderCommercialQuote|null,anteil?:Gutanteil){
 const priced=quote?.positions.find(position=>position.itemId===itemId);
 const rows=await tx.execute<{id:string;cents:string|null;occurredAt:string}>(sql`WITH prices AS (
  SELECT event.id,event.created_at,item.value->>'unitPriceCents' AS cents FROM private.order_intake_receipts receipt JOIN public.events event ON event.id=receipt.event_id AND event.tenant_id=receipt.tenant_id AND event.order_id=receipt.order_id CROSS JOIN LATERAL jsonb_array_elements(receipt.items_snapshot) item(value)
  WHERE NOT ${Boolean(priced)} AND receipt.tenant_id=${tenantId} AND receipt.order_id=${orderId} AND item.value->>'id'=${itemId} AND event.status='success' AND event.event_type='ORDER_INTAKE_CREATED_V1'
  UNION ALL
  SELECT event.id,event.created_at,item.value->>'unitPriceCents' FROM public.events event CROSS JOIN LATERAL jsonb_array_elements(event.payload->'items') item(value)
  WHERE NOT ${Boolean(priced)} AND event.tenant_id=${tenantId} AND event.order_id=${orderId} AND event.status='success' AND event.event_type='ORDER_CONTENT_CHANGED_V1' AND item.value->>'id'=${itemId}
  UNION ALL
  SELECT event.id,event.created_at,item.value->>'unitPriceCents' FROM public.events event CROSS JOIN LATERAL jsonb_array_elements(event.payload->'prices') item(value)
  WHERE NOT ${Boolean(priced)} AND event.tenant_id=${tenantId} AND event.order_id=${orderId} AND event.status='success' AND event.event_type='ORDER_INVOICE_PRICES_SET_V1' AND item.value->>'itemId'=${itemId}
  UNION ALL
  SELECT event.id,event.created_at,NULL::text FROM private.quote_conversion_receipts receipt JOIN public.events event ON event.id=receipt.event_id AND event.tenant_id=receipt.tenant_id
  WHERE ${Boolean(priced)} AND receipt.tenant_id=${tenantId} AND receipt.order_id=${orderId} AND event.status='success' AND event.event_type='QUOTE_AWARDED_V1'
 ) SELECT price.id,price.cents,to_char(price.created_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "occurredAt" FROM prices price JOIN public.events booked ON booked.tenant_id=${tenantId} AND booked.order_id=${orderId} AND booked.id=${baseEventId}
 WHERE price.created_at>${at}::timestamptz AT TIME ZONE 'UTC' AND price.created_at<=booked.created_at
 AND NOT EXISTS(SELECT 1 FROM private.order_production_snapshots existing WHERE existing.tenant_id=${tenantId} AND existing.origin_event_id=${baseEventId} AND existing.item_id=${itemId} AND existing.event_id=price.id AND existing.component='pricing') ORDER BY price.created_at,price.id`);
 for(const row of rows){
  try{
  if(!priced&&row.cents===null)throw Error('OFFLINE_SUPPLEMENT_PRICE_UNVALUED');
  const positionsnetto=priced ? sql`${priced.lineTotalCents}::numeric*${quantity}::numeric/${priced.quantity}::numeric`
    : sql`${row.cents}::numeric*${quantity}::numeric`;
  const amount=produktionsNetto(positionsnetto,anteil);
  const [change]=await tx.execute<{delta:string}>(sql`SELECT ((${amount})-coalesce((SELECT net_cents FROM private.order_production_snapshots WHERE tenant_id=${tenantId} AND event_id=${baseEventId} AND item_id=${itemId} AND component='base' AND direction=1),0)-coalesce((SELECT sum(net_cents) FROM private.order_production_snapshots WHERE tenant_id=${tenantId} AND origin_event_id=${baseEventId} AND item_id=${itemId} AND component='pricing' AND direction=1),0))::text AS delta`);
  if(!change||!Number.isSafeInteger(Number(change.delta)))throw Error('OFFLINE_SUPPLEMENT_DELTA_INVALID');
  const saved=await tx.execute<{event_id:string}>(sql`INSERT INTO private.order_production_snapshots(event_id,tenant_id,order_id,item_id,occurred_at,direction,quantity,unit,net_cents,rework,valuation,price_source,component,origin_event_id)
   SELECT event.id,${tenantId},${orderId},${itemId},event.created_at,1,${anteil?.gut??quantity}::numeric,${unit},${change.delta}::bigint,false,'captured',jsonb_build_object('kind','offline_price_receipt','pricingEventId',event.id),'pricing',${baseEventId}
   FROM public.events event WHERE event.tenant_id=${tenantId} AND event.id=${row.id} RETURNING event_id`);
  if(saved.length!==1||saved[0].event_id!==row.id)throw Error('OFFLINE_SUPPLEMENT_NOT_SAVED');
  }catch(error){throw new ProductionPricingRetryNeeded({phase:'nachtrag',orderId,productionEventId:baseEventId,itemId,pricingEventId:row.id,pricingOccurredAt:row.occurredAt},error);}

 }
}

export type ProductionPricingFailure=ProductionPricingRetryNeeded['source'];
function pricingRetryKey(tenant:string,source:ProductionPricingFailure){const b=createHash('sha256').update(JSON.stringify(['production-pricing-retry',tenant,source.productionEventId,source.itemId,source.phase==='basis'?'basis':source.pricingEventId])).digest().subarray(0,16);b[6]=(b[6]&15)|80;b[8]=(b[8]&63)|128;const h=b.toString('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;}
/** The marker is provenance in the existing event store, not a second task. */
export async function recordProductionPricingRetry(tx:PrivilegedTenantTransaction,auth:AuthorizationSnapshot,source:ProductionPricingFailure){
 const id=pricingRetryKey(auth.tenantId,source);
 const existing=await tx.execute<{id:string}>(sql`SELECT id FROM public.events WHERE tenant_id=${auth.tenantId} AND id=${id}`);
 if(!existing.length){
  const inserted=await tx.execute<{id:string}>(sql`INSERT INTO public.events(id,tenant_id,order_id,item_id,event_type,description,payload,status,user_id,client_event_id,event_schema_version)
   VALUES(${id},${auth.tenantId},${source.orderId},${source.itemId},'ORDER_PRODUCTION_PRICING_RETRY_REQUIRED_V1','ORDER_PRODUCTION_PRICING_RETRY_REQUIRED_V1',${JSON.stringify(source)}::jsonb,'success',${auth.userId}::uuid,${id}::uuid,1) RETURNING id`);
  if(inserted.length!==1)throw Error('PRODUCTION_PRICING_MARKER_NOT_SAVED');
 }
 const proof=await readProductionPricingRetrySource(tx,auth,id);
 if(!proof||proof.actorId!==auth.userId||JSON.stringify(proof.phase==='basis'?{phase:'basis',productionEventId:proof.productionEventId,itemId:proof.itemId}:proof.phase==='nachtrag'||proof.phase===undefined?{pricingEventId:proof.pricingEventId,pricingOccurredAt:proof.pricingOccurredAt}:null)!==JSON.stringify(source.phase==='basis'?{phase:'basis',productionEventId:source.productionEventId,itemId:source.itemId}:{pricingEventId:source.pricingEventId,pricingOccurredAt:source.pricingOccurredAt}))throw Error('PRODUCTION_PRICING_MARKER_SOURCE_INVALID');
 return id;
}
export async function readProductionPricingRetrySource(tx:PrivilegedTenantTransaction,auth:Pick<AuthorizationSnapshot,'tenantId'>,id:string){
 const markers=await tx.execute<{id:string;actorId:string;orderId:string;itemId:string;payload:ProductionPricingFailure}>(sql`SELECT id,user_id::text AS "actorId",order_id AS "orderId",item_id AS "itemId",payload FROM public.events WHERE tenant_id=${auth.tenantId} AND id=${id} AND event_type='ORDER_PRODUCTION_PRICING_RETRY_REQUIRED_V1' AND status='success' AND event_schema_version=1`);
 if(!markers.length)return null;
 const m=markers[0];if(markers.length!==1||pricingRetryKey(auth.tenantId,m.payload)!==id||m.orderId!==m.payload.orderId||m.itemId!==m.payload.itemId)throw Error('PRODUCTION_PRICING_MARKER_CHANGED');
 if(m.payload.phase==='basis'){
  const rows=await tx.execute<{part:string;pending:boolean;proof:boolean}>(sql`SELECT item.name AS part,
   NOT EXISTS(SELECT 1 FROM private.order_production_snapshots base WHERE base.tenant_id=original.tenant_id AND base.event_id=original.id AND base.item_id=item.id AND base.component='base' AND base.direction=1 AND base.valuation='captured') AS pending,
   original.user_id::text=${m.actorId} AND original.status='success' AND original.event_schema_version=1 AND original.event_type='ORDER_ITEM_FINISHED_CHANGED_V1' AND original.payload->>'finished'='true' AND original.item_id=item.id
   AND original.client_event_id IS NOT NULL AND jsonb_typeof(original.payload->'requestHash')='string' AND (NOT original.payload ? 'offlineOriginal' OR private.valid_offline_original_event_v1(original.payload->'offlineOriginal',original.user_id,original.client_event_id)) AS proof
   FROM public.events original JOIN public.items item ON item.tenant_id=original.tenant_id AND item.order_id=original.order_id AND item.id=${m.itemId}
   WHERE original.tenant_id=${auth.tenantId} AND original.order_id=${m.orderId} AND original.id=${m.payload.productionEventId}`);
  if(rows.length!==1||rows[0].proof!==true||!rows[0].part)throw Error('PRODUCTION_PRICING_BASE_RECEIPT_INVALID');
  return {...m.payload,markerId:id,actorId:m.actorId,pending:rows[0].pending,title:PRODUCTION_PRICING_RETRY_COPY.baseTitle(rows[0].part),description:PRODUCTION_PRICING_RETRY_COPY.baseDescription(rows[0].part)};
 }
 const rows=await tx.execute<{part:string;day:string;pending:boolean;proof:boolean}>(sql`SELECT item.name AS part,to_char(price.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Berlin','DD.MM.YYYY') AS day,
 NOT EXISTS(SELECT 1 FROM private.order_production_snapshots posted WHERE posted.tenant_id=base.tenant_id AND posted.origin_event_id=base.event_id AND posted.item_id=base.item_id AND posted.component='pricing' AND posted.direction=1 AND posted.event_id=price.id)
 AND NOT EXISTS(SELECT 1 FROM private.order_production_snapshots settled JOIN public.events later ON later.tenant_id=settled.tenant_id AND later.id=settled.event_id
 WHERE settled.tenant_id=base.tenant_id AND settled.origin_event_id=base.event_id AND settled.item_id=base.item_id AND settled.component='pricing' AND settled.direction=1 AND settled.net_cents IS NOT NULL AND later.created_at>price.created_at)
 AND NOT EXISTS(SELECT 1 FROM private.order_production_snapshots reversed WHERE reversed.tenant_id=base.tenant_id AND reversed.reverses_event_id=base.event_id AND reversed.item_id=base.item_id AND reversed.component='base') AS pending,
 original.user_id::text=${m.actorId} AND original.status='success' AND original.event_type='ORDER_ITEM_FINISHED_CHANGED_V1' AND original.payload->>'finished'='true'
 AND private.valid_offline_original_event_v1(original.payload->'offlineOriginal',original.user_id,original.client_event_id)
 AND to_char(price.created_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')=${m.payload.pricingOccurredAt}
 AND (private.offline_production_supplement_v1(price,jsonb_populate_record(NULL::private.order_production_snapshots,to_jsonb(base)||jsonb_build_object('component','pricing','origin_event_id',base.event_id,'direction',1)))
 OR EXISTS(SELECT 1 FROM private.order_production_snapshots reversed WHERE reversed.tenant_id=base.tenant_id AND reversed.reverses_event_id=base.event_id AND reversed.item_id=base.item_id AND reversed.component='base')) AS proof
 FROM private.order_production_snapshots base JOIN public.events original ON original.tenant_id=base.tenant_id AND original.id=base.event_id AND original.order_id=base.order_id
 JOIN public.events price ON price.tenant_id=base.tenant_id AND price.id=${m.payload.pricingEventId}
 JOIN public.items item ON item.tenant_id=base.tenant_id AND item.order_id=base.order_id AND item.id=base.item_id
 WHERE base.tenant_id=${auth.tenantId} AND base.order_id=${m.orderId} AND base.item_id=${m.itemId} AND base.event_id=${m.payload.productionEventId} AND base.component='base' AND base.direction=1 AND base.valuation='captured'`);
 if(rows.length!==1||rows[0].proof!==true||!rows[0].part||!rows[0].day)throw Error('PRODUCTION_PRICING_RECEIPT_INVALID');
 return {...m.payload,markerId:id,actorId:m.actorId,pending:rows[0].pending,title:PRODUCTION_PRICING_RETRY_COPY.title(rows[0].part,rows[0].day),description:PRODUCTION_PRICING_RETRY_COPY.description(rows[0].part,rows[0].day)};
}
/** Existing event reader supplies source keys; the TaskWriter owns only tasks. */
export async function readProductionPricingRetryKeys(tx:PrivilegedTenantTransaction,auth:AuthorizationSnapshot,eventId:string){
 const rows=await tx.execute<{id:string}>(sql`SELECT id FROM public.events WHERE tenant_id=${auth.tenantId} AND event_type='ORDER_PRODUCTION_PRICING_RETRY_REQUIRED_V1' AND payload->>'productionEventId'=${eventId}`);
 return rows.map(row=>row.id);
}
/** Uses the original base quantity and original time, never today's completion. */
export async function repairProductionCompletionPricing(tx:PrivilegedTenantTransaction,auth:AuthorizationSnapshot,orderId:string,eventId:string){
 const missing=await tx.execute<{id:string}>(sql`SELECT id FROM public.events WHERE tenant_id=${auth.tenantId} AND order_id=${orderId} AND event_type='ORDER_PRODUCTION_PRICING_RETRY_REQUIRED_V1' AND payload->>'productionEventId'=${eventId} AND payload->>'phase'='basis'`);
 for(const marker of missing){const source=await readProductionPricingRetrySource(tx,auth,marker.id);if(source?.phase==='basis'&&source.pending)await appendProductionCompletion(tx,auth.tenantId,orderId,eventId,[source.itemId]);}

 await tx.execute(sql`SELECT id FROM public.orders WHERE tenant_id=${auth.tenantId} AND id=${orderId} FOR UPDATE NOWAIT`);
 const bases=await tx.execute<{itemId:string;quantity:string;unit:string|null;at:string;hasQuote:boolean}>(sql`SELECT base.item_id AS "itemId",base.quantity::text,base.unit,to_char(base.occurred_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at,
 EXISTS(SELECT 1 FROM private.quote_conversion_receipts receipt WHERE receipt.tenant_id=base.tenant_id AND receipt.order_id=base.order_id) AS "hasQuote"
 FROM private.order_production_snapshots base JOIN public.events original ON original.tenant_id=base.tenant_id AND original.id=base.event_id AND original.order_id=base.order_id
 WHERE base.tenant_id=${auth.tenantId} AND base.order_id=${orderId} AND base.event_id=${eventId} AND base.component='base' AND base.direction=1 AND NOT base.rework AND base.valuation='captured'
 AND original.event_type='ORDER_ITEM_FINISHED_CHANGED_V1' AND original.payload->>'finished'='true' AND private.valid_offline_original_event_v1(original.payload->'offlineOriginal',original.user_id,original.client_event_id)
 AND NOT EXISTS(SELECT 1 FROM private.order_production_snapshots reversed WHERE reversed.tenant_id=base.tenant_id AND reversed.item_id=base.item_id AND reversed.reverses_event_id=base.event_id AND reversed.component='base')`);
 for(const base of bases){const quote=base.hasQuote?await readOrderCommercialQuote(tx,auth.tenantId,orderId):null;await withTenantSavepoint(tx,nested=>appendHistoricalOfflinePricing(nested,auth.tenantId,orderId,eventId,base.itemId,base.quantity,base.unit,base.at,quote));}
}
/** Called only after the normal TaskWriter has checked completion authority. */
export async function repairProductionPricingTask(tx:PrivilegedTenantTransaction,auth:AuthorizationSnapshot,task:{client_key:string;bezug_typ:string;bezug_id:string|null;erstellt_von:string}){
 const source=await readProductionPricingRetrySource(tx,auth,task.client_key);if(!source)return;
 if(task.bezug_typ!=='auftrag'||task.bezug_id!==source.orderId||task.erstellt_von!==source.actorId)throw Error('PRODUCTION_PRICING_TASK_SOURCE_CHANGED');
 if(source.pending){if(source.phase==='basis')await appendProductionCompletion(tx,auth.tenantId,source.orderId,source.productionEventId,[source.itemId]);else await repairProductionCompletionPricing(tx,auth,source.orderId,source.productionEventId);}
 const proof=await readProductionPricingRetrySource(tx,auth,source.markerId);if(!proof||proof.pending)throw Error('PRODUCTION_PRICING_REPAIR_NOT_PROVEN');
}

/** A later price is a new fact at the pricing event, never an update/backdate. */
export async function appendProductionPricing(tx:PrivilegedTenantTransaction,tenantId:string,orderId:string,eventId:string){
 const origins=await tx.execute<{has_quote:boolean}>(sql`SELECT EXISTS(SELECT 1 FROM private.quote_conversion_receipts receipt WHERE receipt.tenant_id=orders.tenant_id AND receipt.order_id=orders.id) AS has_quote FROM public.orders WHERE tenant_id=${tenantId} AND id=${orderId}`);
 if(origins.length!==1)throw Error('PRODUCTION_PRICING_ORDER_MISSING');
 const quote=origins[0].has_quote?await readOrderCommercialQuote(tx,tenantId,orderId):null;
 const rows=await tx.execute<{
  event_id:string;item_id:string;quantity:string;abrechnungsmenge:string;gesamt:string|null;
  unit_cents:string|null;previous_net:string|null;
 }>(sql`SELECT base.event_id,base.item_id,base.quantity::text,
 CASE WHEN original.event_type='ORDER_ITEM_QUANTITY_REPORTED_V1' THEN item.quantity ELSE base.quantity END::text AS abrechnungsmenge,
 CASE WHEN original.event_type='ORDER_ITEM_QUANTITY_REPORTED_V1' THEN original.payload->>'gesamtStueckzahl' END AS gesamt,
 CASE WHEN base.net_cents IS NULL AND pricing.total IS NULL THEN NULL ELSE coalesce(base.net_cents,0)+coalesce(pricing.total,0) END::text AS previous_net,
 round(item.preis_netto*100)::bigint::text AS unit_cents
 FROM private.order_production_snapshots base JOIN public.items item ON item.tenant_id=base.tenant_id AND item.order_id=base.order_id AND item.id=base.item_id
 JOIN public.events original ON original.id=base.event_id AND original.tenant_id=base.tenant_id
 LEFT JOIN LATERAL (SELECT sum(p.net_cents)::bigint AS total FROM private.order_production_snapshots p
  WHERE p.tenant_id=base.tenant_id AND p.item_id=base.item_id AND p.origin_event_id=base.event_id AND p.component='pricing' AND p.direction=1) pricing ON true
 WHERE base.tenant_id=${tenantId} AND base.valuation='captured' AND base.order_id=${orderId} AND base.component='base' AND base.direction=1 AND NOT base.rework
 AND NOT EXISTS(SELECT 1 FROM private.order_production_snapshots other WHERE other.tenant_id=base.tenant_id AND other.item_id=base.item_id AND other.reverses_event_id=base.event_id AND other.component='base')
 AND NOT EXISTS(SELECT 1 FROM private.order_production_snapshots existing
  WHERE existing.tenant_id=base.tenant_id AND existing.event_id=${eventId} AND existing.item_id=base.item_id
    AND existing.origin_event_id=base.event_id AND existing.direction=1 AND existing.component='pricing')
 ORDER BY base.item_id,base.event_id`);
 for(const row of rows){
  const priced=quote?.positions.find(position=>position.itemId===row.item_id);
  if(!priced&&row.unit_cents===null)continue;
  const positionsnetto=priced
    ? sql`${priced.lineTotalCents}::numeric*${row.abrechnungsmenge}::numeric/${priced.quantity}::numeric`
    : sql`${row.unit_cents}::numeric*${row.abrechnungsmenge}::numeric`;
  const amount=produktionsNetto(positionsnetto,row.gesamt===null?undefined:{gut:row.quantity,gesamt:row.gesamt});
  const [change]=await tx.execute<{delta:string}>(sql`SELECT ((${amount})-coalesce(${row.previous_net}::bigint,0))::text AS delta`);
  if(!change||!Number.isSafeInteger(Number(change.delta)))throw Error('PRODUCTION_PRICING_DELTA_INVALID');
  if(row.previous_net!==null&&Number(change.delta)===0)continue;
  const saved=await tx.execute<{event_id:string}>(sql`INSERT INTO private.order_production_snapshots(event_id,tenant_id,order_id,item_id,occurred_at,direction,quantity,unit,net_cents,rework,valuation,price_source,component,origin_event_id)
   SELECT event.id,base.tenant_id,base.order_id,base.item_id,event.created_at,1,base.quantity,base.unit,${change.delta}::bigint,base.rework,'captured',${JSON.stringify(priced&&quote?{kind:'quote',quoteId:quote.quoteId,edition:quote.edition}:{kind:'item',pricingEventId:eventId})}::jsonb,'pricing',base.event_id
   FROM private.order_production_snapshots base JOIN public.events event ON event.tenant_id=base.tenant_id AND event.order_id=base.order_id AND event.id=${eventId}
   WHERE base.tenant_id=${tenantId} AND base.event_id=${row.event_id} AND base.item_id=${row.item_id} AND base.component='base' RETURNING event_id`);
  if(saved.length!==1||saved[0].event_id!==eventId)throw Error('PRODUCTION_PRICING_NOT_SAVED');
 }
}

/** The amount is read ONLY from the line written by this actual freeze. */
export async function appendFrozenProductionExtraWork(tx:PrivilegedTenantTransaction,tenantId:string,orderId:string,eventId:string){
 const rows=await tx.execute<{item_id:string;origin_event_id:string;net_cents:string}>(sql`SELECT line.item_id,base.event_id AS origin_event_id,(CASE WHEN base.rework THEN 0 ELSE sum(line.amount_cents) END)::text AS net_cents
 FROM private.order_frozen_extra_work_lines line JOIN private.order_freezes frozen ON frozen.id=line.freeze_id AND frozen.tenant_id=line.tenant_id
 JOIN private.order_production_snapshots base ON base.tenant_id=line.tenant_id AND base.order_id=line.order_id AND base.item_id=line.item_id AND base.direction=1 AND base.component='base'
 WHERE base.valuation='captured' AND frozen.event_id=${eventId} AND line.tenant_id=${tenantId} AND line.order_id=${orderId}
 AND (SELECT created_at FROM public.events WHERE id=base.event_id)<=(SELECT created_at FROM public.events WHERE id=${eventId})
 AND NOT EXISTS(SELECT 1 FROM private.order_production_snapshots existing WHERE existing.event_id=${eventId} AND existing.item_id=base.item_id AND existing.component='extra')
 AND NOT EXISTS(SELECT 1 FROM private.order_production_snapshots negative WHERE negative.reverses_event_id=base.event_id AND negative.item_id=base.item_id AND negative.component='base' AND (SELECT created_at FROM public.events WHERE id=negative.event_id)<=(SELECT created_at FROM public.events WHERE id=${eventId})) GROUP BY line.item_id,base.event_id,base.rework`);
 for(const row of rows){
  const saved=await tx.execute<{event_id:string}>(sql`INSERT INTO private.order_production_snapshots(event_id,tenant_id,order_id,item_id,occurred_at,direction,quantity,unit,net_cents,rework,valuation,price_source,component,origin_event_id)
   SELECT event.id,base.tenant_id,base.order_id,base.item_id,event.created_at,1,base.quantity,base.unit,${row.net_cents}::bigint,base.rework,'captured',jsonb_build_object('kind','frozen_extra','freezeEventId',event.id),'extra',base.event_id
   FROM private.order_production_snapshots base JOIN public.events event ON event.tenant_id=base.tenant_id AND event.order_id=base.order_id AND event.id=${eventId}
   WHERE base.event_id=${row.origin_event_id} AND base.item_id=${row.item_id} AND base.component='base' AND base.tenant_id=${tenantId} RETURNING event_id`);
  if(saved.length!==1||saved[0].event_id!==eventId)throw Error('PRODUCTION_EXTRA_NOT_SAVED');
 }
}

/** Reverse stored completion facts in the existing command transaction.
 * This never recalculates a historical quantity or amount from today's items.
 * Only captured facts participate; pre-adoption events are never reconstructed. */
export async function appendProductionReversals(
 tx:PrivilegedTenantTransaction,tenantId:string,eventId:string,itemIds:readonly string[],ursprung?:string,
){
 if(!itemIds.length)return;
 const originals=await tx.execute<{event_id:string;item_id:string;component:string;origin_event_id:string|null}>(sql`SELECT positive.event_id,positive.item_id,positive.component,positive.origin_event_id FROM private.order_production_snapshots positive
  WHERE positive.tenant_id=${tenantId} AND positive.valuation='captured' AND positive.direction=1 AND (SELECT created_at FROM public.events WHERE id=positive.event_id)<=(SELECT created_at FROM public.events WHERE id=${eventId}) AND positive.item_id=ANY(ARRAY[${sql.join(itemIds.map(id=>sql`${id}`),sql`, `)}]::text[])
   AND ${ursprung
    ? sql`(positive.component='base' AND positive.event_id=${ursprung}
        OR positive.component='pricing' AND positive.origin_event_id=${ursprung})`
    : sql`NOT EXISTS(SELECT 1 FROM public.events beleg
        WHERE beleg.tenant_id=positive.tenant_id AND beleg.id=coalesce(positive.origin_event_id,positive.event_id)
          AND beleg.event_type='ORDER_ITEM_QUANTITY_REPORTED_V1')`}
   AND NOT EXISTS(SELECT 1 FROM private.order_production_snapshots negative
     WHERE negative.tenant_id=positive.tenant_id AND negative.reverses_event_id=positive.event_id
       AND negative.item_id=positive.item_id AND negative.component=positive.component
       AND negative.origin_event_id IS NOT DISTINCT FROM positive.origin_event_id)
   ORDER BY positive.item_id,positive.component,positive.event_id,positive.origin_event_id FOR SHARE OF positive`);
 if(ursprung&&!originals.some(original=>original.component==='base'&&original.event_id===ursprung)){
  throw Error('PRODUCTION_QUANTITY_REVERSAL_SOURCE_MISSING');
 }
 for(const original of originals){
  const saved=await tx.execute<{event_id:string;item_id:string}>(sql`INSERT INTO private.order_production_snapshots(event_id,tenant_id,order_id,item_id,occurred_at,direction,quantity,unit,net_cents,rework,valuation,price_source,reverses_event_id,component,origin_event_id)
   SELECT event.id,positive.tenant_id,positive.order_id,positive.item_id,event.created_at,-1,positive.quantity,positive.unit,positive.net_cents,positive.rework,positive.valuation,positive.price_source,positive.event_id,positive.component,positive.origin_event_id
   FROM private.order_production_snapshots positive JOIN public.events event ON event.tenant_id=positive.tenant_id AND event.order_id=positive.order_id AND event.id=${eventId}
   WHERE positive.tenant_id=${tenantId} AND positive.event_id=${original.event_id} AND positive.item_id=${original.item_id}
     AND positive.component=${original.component} AND positive.direction=1
     AND positive.origin_event_id IS NOT DISTINCT FROM ${original.origin_event_id}::text RETURNING event_id,item_id`);
  if(saved.length!==1||saved[0].event_id!==eventId||saved[0].item_id!==original.item_id)throw Error('PRODUCTION_REVERSAL_NOT_SAVED');
 }
}
