import {createHash} from 'node:crypto';
import type {TodayReadSettings,PageReadSettings} from '@/modules/fundament/public';
import {projectTodayOrderSources} from './todayOrderRead';
import {withPageReadPhase,logPageReadPhase,configurePageReadBudget} from '@/db/readBudget';
import {readUnsentInvoiceMailGroups} from './communicationDocumentPort';
import {V45_TEXT,SHIPPING_FEE_COPY,SITUATION_COPY,PAGE_READ_COPY,SURFACE_ASSIGNMENT_COPY,TODAY_MODEL_COPY,TODAY_ORDER_TERM_COPY} from '@/ui/situationCatalog';
import {suggestOrderPositionSurface,orderPositionSurfaceLabel} from '@/lib/orderPositionContract';
import {listOpenQuotesAction,readQuoteAction} from '@/app/actions/quotes.actions';
import {v45QuoteFacts} from '@/lib/server/v45QuoteRead';
import type {U2Read} from '@/lib/domain/u2ReadContract';
import "server-only";
import {classifyOverdue} from "./paymentContract";
import {readOrderResponsibilityForToday} from "@/lib/server/orderTaskAssignmentRead";

import { sql } from "drizzle-orm";
import {canTransportInvoiceDocument,hasAuthorizationArea} from "@/lib/auth/authorizationContract";
import {hasAnyAuthorizationArea,type AuthorizationSnapshot} from "@/lib/server/authorization";
import {authorizationReadContext,type AuthorizedReadContext} from "@/lib/server/authorizationReadContext";
import { getOperationalOrders, type OperationalOrder } from "@/lib/server/operationalOrders";
import type { TerminEinstellungenLeser } from "@/lib/server/orderStationRead";
import {TAG_QUELLEN,TODAY_PROJECTOR_VERSION,todaySourceNeedsRebuild} from './todayProjectionSchedule';
import type {HeuteZeile} from '@/lib/today/todaySourceRegistry';
import type {EingangTagFakten} from '@/modules/eingang/public';
import {eingangCopy,WARE_OHNE_BEZUG_COPY} from '@/ui/eingangCopy';
import {getTodayOrderReadAction,readPageReadSettingsAction} from '@/app/actions/orders.actions';
import {getIntakeTaskAction,getIntakeMessagesAction} from "@/app/actions/eingang.actions";
import { withTenantSavepoint, type PrivilegedTenantTransaction, withPrivilegedTenantTransaction } from "@/lib/server/privilegedDb";
import {complaintAttention,type ComplaintReadResult} from '@/modules/complaints/public';
import { projectIntakeTaskSchedule,projectQuoteSchedule,projectTodayInvoiceMoney,isOverdueInvoiceForToday,type TodayOrderScheduleRow,projectOrderSchedule,readTodayCalendar,projectTodayChallenges,sortTodayByResponsibility,classifyMoneyForToday, defaultTodayLayout, deriveOrderGuidance, deriveTodayReminder, filterTodayLayout, isBundleStationForToday, parseTodayLayout, type TodayLayoutField, type TodayLayoutItem, type TodayOrderGuidance, type TodayReminderMode } from "@/lib/today/todayDashboardPolicy";

export type TodayField = "action" | "today" | "assign" | "money" | "bundle";
export type TodayVisibleField = Exclude<TodayField, "action">;
export type { TodayLayoutItem } from "@/lib/today/todayDashboardPolicy";
export type TodayItem = {
  key: string;
  field: TodayField;
  kind: "order" | "mail" | "invoice" | "bundle" | "complaint" | "task";
  title: string;
  meta: string;
  urgency: "conflict" | "decision" | "warning";
  orderId?: string;
  orderVersion?: number;
  surfaceAssignments?:Array<{itemId:string;rawValue:string;proposals:Array<{key:string;label:string}>}>;
  invoiceId?: string;
  invoiceMail?:{customerId:string;documentId:string;expectedInvoiceIds:string[];number:string;count:number;customerName:string;companyName?:string;singleInvoice:true};
  graphMessageId?: string;
  target?:{screen:'reklamation'|'mail'|'aufgabe'|'kv';arg:string};
  bundleSurface?: string;
  dueDate?: string;
  snoozedUntil?: string;
  assignedToName?: string;
  assignmentVersion?: number;
  primaryActionLabel?: ReturnType<typeof V45_TEXT.out$action$unsent> | typeof SITUATION_COPY.quote.openOrder | typeof SURFACE_ASSIGNMENT_COPY.open | typeof TODAY_MODEL_COPY.reload | TodayOrderGuidance["primaryActionLabel"] | "Erinnern" | "Zahlung bestätigen" | "Bündel öffnen" | "Ergebnis festlegen" | "Gutschrift erteilen" | "Kunde informieren" | "Öffnen" | "Kunde erinnern";
};

export type TodayCollectionNotice = {
  id: string;
  customerName: string;
  month: string;
  orderCount: number;
};

export type TodayQuoteActionRow={quoteId:string;version:number;read:U2Read;facts:Readonly<Record<string,unknown>>;validUntil:string|null;followupAt:string|null};
type TagQuellenLesestand={code:'OK';zeilen:HeuteZeile[]}|{code:'SOURCE_INCOMPLETE'};
type TodayTagQuellen={aufgaben:TagQuellenLesestand;taktAusfall:TagQuellenLesestand;eingang?:TagQuellenLesestand};
type TodayTagQuellePort={
 live:(auth:AuthorizationSnapshot,jetzt:Date)=>Promise<TagQuellenLesestand>;
 ausModell:(auth:AuthorizationSnapshot,value:unknown)=>TagQuellenLesestand;
};
type TodayTagQuellenPorts={aufgaben:TodayTagQuellePort;taktAusfall:TodayTagQuellePort};
export type TodayInvoiceSheetRow={
  id:string;
  number:string;
  customerName:string;
  amountCents:number;
  dueDate:string;
  overdue:boolean|null;
  paymentMode:'vorkasse'|'abholung'|'rechnung'|null;
  openOriginal:boolean;
  customerId?:string;
  order?:{id:string;number:string};
};
export type TodayDashboard = {
  personalCompletions?:Array<{id:string;note:string}>;
  ordersWithoutWorkTime?:number;
  hauptaktion?:U2Read['hauptaktion'];
  hauptaktionsQuelle?:{key:string;id:string;version:number}|null;
  messageActions?:{code:'OK'|'SOURCE_INCOMPLETE';rows:Array<{messageId:string;version:number;read:U2Read;subject?:string}>;missingMessageIds:string[]};
  taskSchedule?:ReturnType<typeof projectIntakeTaskSchedule>;
  tagQuellen?:TodayTagQuellen;
  quoteSchedule?:ReturnType<typeof projectQuoteSchedule>;
  quoteActions?:{code:'OK'|'SOURCE_INCOMPLETE';rows:TodayQuoteActionRow[];missingQuoteIds:string[]};
  calendar?:ReturnType<typeof readTodayCalendar>;
  orderSchedule?:ReturnType<typeof projectOrderSchedule>;
  datenluecken?:readonly string[];
  challenges?:{code:'OK'|'SOURCE_INCOMPLETE';groups:ReturnType<typeof projectTodayChallenges>['groups'];missing:readonly string[]};
  orderActions?:{code:'OK'|'SOURCE_INCOMPLETE';rows:TodayOrderScheduleRow[];missingOrderIds:string[]};
  moneySources?:{invoices:{code:'OK';count:number}|{code:'SOURCE_INCOMPLETE'};prepayments:{code:'OK';count:number}|{code:'SOURCE_INCOMPLETE'};collections:{code:'OK';count:number}|{code:'SOURCE_INCOMPLETE'}};
  invoiceMoney?:ReturnType<typeof projectTodayInvoiceMoney>;
  invoiceSheet?:{rows:TodayInvoiceSheetRow[];incomplete:boolean};
  moneyMetric?:{code:'OK';count:number;sources:Array<{id:string;version:number}>}|{code:'SOURCE_INCOMPLETE'};
  assignmentMetric?:{code:'OK';count:number;sources:Array<{id:string;version:number}>}|{code:'SOURCE_INCOMPLETE'};
  items: TodayItem[];
  /**
   * Open collections are deliberately not actions until AP-ABS-b provides the
   * invoice-draft contract.  The optional property keeps older read-only
   * render fixtures compatible while the server reader always supplies it.
   */
  collectionNotices?: TodayCollectionNotice[];
  visibleFields: TodayVisibleField[];
  layout: TodayLayoutItem[];
  defaultLayout: TodayLayoutItem[];
  allowedFields: readonly TodayVisibleField[];
  anordnenErlaubt?: boolean;
  delegationTargets: Array<{ userId: string; displayName: string }>;
  outlookMessage: string | null;
};

type PreferenceRow = { visible_fields: string[]; layout: unknown | null };
type ReminderRow = { item_key: string; reminder_until: Date | string };
type InvoiceRow = { overdue:boolean;overdue_as_of:string;payment_version:number;id: string; invoice_number: string; order_id: string | null; customer_id?:string; customer_name: string; customer_country: string | null; original_present?:boolean|null; due_date: Date | string | null; open_amount_cents: number | string; payment_mode: string; payment_status: string; station: string | null };
type PrepaymentRow = { order_id: string; order_number: string; customer_name: string; customer_country: string | null; due_date: Date | string | null; invoice_id: string | null; open_amount_cents: number | string | null; payment_status: string | null; station: string; goods_out_event_count: number | string };
type UserRow = { id: string; full_name: string };
type AssignmentRow = { integrity_ok:boolean;order_id: string; assigned_to_name: string; current_order_version: number };
type CollectionRow = { id: string; customer_name: string; monat: Date | string; order_count: number | string };

const DEFAULT_FIELDS: TodayVisibleField[] = ["today", "assign", "money", "bundle"];
const STAGE2_TODAY_FEATURES = new Set<"bundle">();
function allowedTodayFields(auth: AuthorizationSnapshot): Set<TodayLayoutField> {
  const allowed = new Set<TodayLayoutField>(["action"]);
  if (hasAuthorizationArea(auth, "auftraege")) {
    allowed.add("today");
    if (STAGE2_TODAY_FEATURES.has("bundle")) allowed.add("bundle");
  }
  if (hasAuthorizationArea(auth, "mails")) allowed.add("assign");
  if (hasAuthorizationArea(auth, "zahlungen")) allowed.add("money");
  return allowed;
}

function dateOnly(value: Date | string) {
  return (value instanceof Date ? value.toISOString() : value).slice(0, 10);
}

function euro(cents: number | string) {
  return new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(Number(cents) / 100);
}

function formatCollectionMonth(value: Date | string) {
  const month = dateOnly(value);
  if (!/^\d{4}-\d{2}-01$/.test(month)) throw new Error("TODAY_COLLECTION_MONTH_INVALID");
  return new Intl.DateTimeFormat("de-DE", {
    month: "long",
    year: "numeric",
    timeZone: "Europe/Berlin",
  }).format(new Date(`${month}T12:00:00.000Z`));
}

function toPositiveInteger(value: number | string) {
  const normalized = Number(value);
  return Number.isSafeInteger(normalized) && normalized > 0 ? normalized : null;
}

function countTodaySource(source:{code:'OK';data:{length:number}}|{code:'SOURCE_INCOMPLETE'}):{code:'OK';count:number}|{code:'SOURCE_INCOMPLETE'}{return source.code==='OK'?{code:'OK',count:source.data.length}:{code:'SOURCE_INCOMPLETE'};}

/** A failed SQL read must not poison the other daily sources in this transaction. */
export async function readTodaySource<T>(tx:PrivilegedTenantTransaction,read:(nested:PrivilegedTenantTransaction)=>Promise<T>):Promise<{code:'OK';data:T}|{code:'SOURCE_INCOMPLETE'}>{
  try{return {code:'OK',data:await withPageReadPhase('today.source',()=>withTenantSavepoint(tx,read))};}
  catch(error){console.error('[TODAY_SOURCE_FAILED]',{quelle:'query',name:error instanceof Error?error.name:'UnknownError'});return {code:'SOURCE_INCOMPLETE'};}
}

/** Keep the canonical reader's limit while retaining one transaction for the whole source. */
export async function readTodayResponsibilities(auth:AuthorizationSnapshot,ids:readonly string[]){
 return withPrivilegedTenantTransaction(auth,async tx=>{
  return readTodayResponsibilitiesInTransaction(tx,auth,ids);
 }).catch(()=>({code:'SOURCE_INCOMPLETE' as const}));
}

export async function readTodayResponsibilitiesInTransaction(tx:PrivilegedTenantTransaction,auth:AuthorizationSnapshot,ids:readonly string[]){
  const result=Object.assign(new Map<string,string|null>(),{unavailableOrderIds:[] as string[]});
  for(let offset=0;offset<ids.length;offset+=1000){
   const block=await readTodaySource(tx,nested=>readOrderResponsibilityForToday(nested,auth,ids.slice(offset,offset+1000)));
   if(block.code!=='OK')return {code:'SOURCE_INCOMPLETE' as const};
   for(const [id,userId] of block.data)result.set(id,userId);
   result.unavailableOrderIds.push(...block.data.unavailableOrderIds);
  }
  return {code:'OK' as const,data:result};
}

/** One source-access mask for the existing live composition and the prepared
 * model. This only reuses canonical area gates, never constructs an identity. */
export function todaySourceAccess(auth:Pick<AuthorizedReadContext,'canReadArea'>){
 const invoiceMail=auth.canReadArea('preise');
 return {
  orders:auth.canReadArea('auftraege'),messages:auth.canReadArea('mails'),money:auth.canReadArea('zahlungen'),
  complaints:(['auftraege','entscheiden','zahlungen','kunden'] as const).some(area=>auth.canReadArea(area)),
  invoiceMail,company:invoiceMail,
 };
}

/** Existing tenant-wide money facts; personal preferences and assignments stay live. */
async function readTodayMoneySources(auth:AuthorizationSnapshot|AuthorizedReadContext,today:string,access:ReturnType<typeof todaySourceAccess>){
 const {money:moneyAllowed}=access;
 return withPrivilegedTenantTransaction(auth,async tx=>{
      const invoiceSource=moneyAllowed ? await readTodaySource(tx,nested=>nested.execute<InvoiceRow>(sql`
          SELECT invoice.id, invoice.payment_version, invoice.invoice_number, invoice.order_id, invoice.customer_id, customer.name AS customer_name,
                 customer.country AS customer_country, invoice.due_date,
                 (invoice.contract_version=1 AND invoice.pdf_content IS NOT NULL AND invoice.pdf_sha256 IS NOT NULL) IS TRUE AS original_present,
                 ${classifyOverdue(today)} AS overdue,${today}::text AS overdue_as_of,
                 invoice.payment_open_amount_cents AS open_amount_cents,
                 COALESCE(orders.payment_mode, invoice.payment_mode) AS payment_mode, invoice.payment_status, orders.station
          FROM public.invoices invoice
          LEFT JOIN public.orders orders ON orders.tenant_id=invoice.tenant_id AND orders.id=invoice.order_id
          JOIN public.customers customer ON customer.tenant_id=invoice.tenant_id AND customer.id=invoice.customer_id
          WHERE invoice.tenant_id=${auth.tenantId} AND invoice.status='issued'
            AND invoice.payment_status IN ('offen', 'teilbezahlt')
          ORDER BY invoice.due_date, invoice.invoice_number
        `)) : {code:'OK' as const,data:[] as InvoiceRow[]};
      const prepaymentSource=moneyAllowed ? await readTodaySource(tx,nested=>nested.execute<PrepaymentRow>(sql`
          SELECT payment.order_id, payment.order_number, customer.name AS customer_name,
                 customer.country AS customer_country, orders.due_date, payment.invoice_id,
                 payment.payment_open_amount_cents AS open_amount_cents,
                 payment.payment_status, payment.station, payment.goods_out_event_count
          FROM private.v_goods_out_ui_state_v1 payment
          JOIN public.orders orders ON orders.tenant_id=payment.tenant_id AND orders.id=payment.order_id
          JOIN public.customers customer ON customer.tenant_id=orders.tenant_id AND customer.id=orders.customer_id
          WHERE payment.tenant_id=${auth.tenantId}
            AND payment.payment_mode='vorkasse'
            AND payment.station='fertig'
            AND payment.goods_out_event_count=0
            AND payment.integrity_ok=true
            AND (payment.invoice_state='not_issued' OR payment.payment_status IN ('offen', 'teilbezahlt'))
          ORDER BY orders.due_date NULLS LAST, payment.order_number
        `)) : {code:'OK' as const,data:[] as PrepaymentRow[]};
      const collectionSource=moneyAllowed ? await readTodaySource(tx,nested=>nested.execute<CollectionRow>(sql`
          SELECT collection.id::text, customer.name AS customer_name, collection.monat,
                 count(collection_order.order_id)::integer AS order_count
          FROM public.invoice_collections collection
          JOIN public.customers customer
            ON customer.tenant_id=collection.tenant_id AND customer.id=collection.customer_id
          JOIN public.invoice_collection_orders collection_order
            ON collection_order.tenant_id=collection.tenant_id AND collection_order.collection_id=collection.id
          WHERE collection.tenant_id=${auth.tenantId}
            AND collection.status='offen'
            AND collection.monat < date_trunc('month', ${today}::date)::date
          GROUP BY collection.id, collection.monat, customer.name
          HAVING count(collection_order.order_id)>0
          ORDER BY collection.monat, customer.name, collection.id
        `)) : {code:'OK' as const,data:[] as CollectionRow[]};
      const invoiceMailSource=access.invoiceMail?await readTodaySource(tx,nested=>readUnsentInvoiceMailGroups(nested,auth.tenantId)):{code:'OK' as const,data:{groups:[],missing:[]}};

   return {supportMissing:invoiceMailSource.code!=='OK'?['TODAY_UNSENT_INVOICE_SOURCE']:invoiceMailSource.data.missing,invoiceMailSource,invoiceSource,invoices:invoiceSource.code==='OK'?invoiceSource.data:[],prepaymentSource,prepayments:prepaymentSource.code==='OK'?prepaymentSource.data:[],collectionSource,collections:collectionSource.code==='OK'?collectionSource.data:[]};
  }).catch(error=>{console.error('[TODAY_SOURCE_FAILED]',{quelle:'support',name:error instanceof Error?error.name:'UnknownError'});
   return unknownTodayMoneySupport();
  });
}
export function unknownTodayMoneySupport(){
 return {supportMissing:['TODAY_SUPPORT_SOURCE','TODAY_UNSENT_INVOICE_SOURCE'],invoiceMailSource:{code:'SOURCE_INCOMPLETE' as const},invoiceSource:{code:'SOURCE_INCOMPLETE' as const},invoices:[] as InvoiceRow[],prepaymentSource:{code:'SOURCE_INCOMPLETE' as const},prepayments:[] as PrepaymentRow[],collectionSource:{code:'SOURCE_INCOMPLETE' as const},collections:[] as CollectionRow[]};
}
/** One visibility mask for live SQL results and qualified stored money facts. */
export function maskTodayMoneySupport(auth:AuthorizationSnapshot|AuthorizedReadContext,source:Awaited<ReturnType<typeof readTodayMoneySources>>){
 const access=todaySourceAccess('canReadArea'in auth?auth:authorizationReadContext(auth));
 const invoiceMailSource=access.invoiceMail?source.invoiceMailSource:{code:'OK' as const,data:{groups:[],missing:[]}};
 const supportMissing=invoiceMailSource.code!=='OK'?['TODAY_UNSENT_INVOICE_SOURCE']:[...invoiceMailSource.data.missing];
 if((access.money||access.invoiceMail)&&source.supportMissing.includes('TODAY_SUPPORT_SOURCE'))supportMissing.unshift('TODAY_SUPPORT_SOURCE');
 return {...source,supportMissing,invoiceMailSource,
  invoiceSource:access.money?source.invoiceSource:{code:'OK' as const,data:[] as InvoiceRow[]},invoices:access.money?source.invoices:[] as InvoiceRow[],
  prepaymentSource:access.money?source.prepaymentSource:{code:'OK' as const,data:[] as PrepaymentRow[]},prepayments:access.money?source.prepayments:[] as PrepaymentRow[],
  collectionSource:access.money?source.collectionSource:{code:'OK' as const,data:[] as CollectionRow[]},collections:access.money?source.collections:[] as CollectionRow[]};
}
export async function readTodayMoneySupport(auth:AuthorizationSnapshot|AuthorizedReadContext,today:string,access=todaySourceAccess('canReadArea'in auth?auth:authorizationReadContext(auth))){
 return maskTodayMoneySupport(auth,await readTodayMoneySources(auth,today,access));
}
export async function readTodayPersonalSupportInTransaction(tx:PrivilegedTenantTransaction,auth:AuthorizationSnapshot,today:string){
      const preferencesSource = await readTodaySource(tx,nested=>
        nested.execute<PreferenceRow>(sql`SELECT preference.visible_fields, to_jsonb(preference)->'layout' AS layout FROM private.today_preferences preference WHERE preference.tenant_id=${auth.tenantId} AND preference.actor_id=${auth.userId}::uuid LIMIT 1`));
      const remindersSource = await readTodaySource(tx,nested=>
        nested.execute<ReminderRow>(sql`SELECT item_key, reminder_until FROM private.today_reminders WHERE tenant_id=${auth.tenantId} AND actor_id=${auth.userId}::uuid`));

   const completions=hasAuthorizationArea(auth,'auftraege') ? await readTodaySource(tx,nested=>
     nested.execute<{id:string;note:string}>(sql`SELECT event.id::text,task.erledigt_notiz AS note
       FROM public.events event JOIN public.tasks task
         ON task.tenant_id=event.tenant_id AND task.id::text=event.payload->>'taskId'
       WHERE event.tenant_id=${auth.tenantId} AND event.user_id=${auth.userId}::uuid
         AND event.event_type IN ('ORDER_COLLECTION_TASK_ENDED_FOR_APPOINTMENT_V1','ORDER_COLLECTION_TASK_ENDED_FOR_REPLY_V1')
         AND event.status='success' AND event.event_schema_version=1
         AND event.created_at >= (${today}::date::timestamp AT TIME ZONE 'Europe/Berlin')
         AND event.created_at < ((${today}::date+1)::timestamp AT TIME ZONE 'Europe/Berlin')
         AND task.status='erledigt' AND task.erledigt_von=event.user_id
         AND task.version::text=event.payload->>'version' AND task.erledigt_notiz=event.payload->>'note'
       ORDER BY event.created_at DESC,event.id DESC`)) : undefined;
   return {personalCompletions:completions?.code==='OK'?Array.from(completions.data):undefined,
     supportMissing:[...(completions?.code==='SOURCE_INCOMPLETE'?['TODAY_COMPLETION_SOURCE']:[]),...(preferencesSource.code!=='OK'?['TODAY_PREFERENCES_SOURCE']:[]),...(remindersSource.code!=='OK'?['TODAY_REMINDERS_SOURCE']:[])],preferences:preferencesSource.code==='OK'?preferencesSource.data:[],reminders:remindersSource.code==='OK'?remindersSource.data:[]};
}

export async function readTodayDelegationSupportInTransaction(tx:PrivilegedTenantTransaction,auth:AuthorizationSnapshot,access:ReturnType<typeof todaySourceAccess>){
 const {orders:ordersAllowed}=access;
      const delegationSource =
        ordersAllowed ? await readTodaySource(tx,nested=>nested.execute<UserRow>(sql`
          SELECT users.id, users.full_name
          FROM public.app_users users
          WHERE users.tenant_id=${auth.tenantId}
            AND users.active=true
            AND users.id<>${auth.userId}::uuid
            AND EXISTS (
              SELECT 1 FROM public.app_user_rights rights
              WHERE rights.tenant_id=users.tenant_id
                AND rights.user_id=users.id
                AND rights.bereich='auftraege'
            )
          ORDER BY users.full_name, users.id
        `)) : {code:'OK' as const,data:[] as UserRow[]};
      const assignmentSource =
        ordersAllowed ? await readTodaySource(tx,nested=>nested.execute<AssignmentRow>(sql`
          SELECT order_id, assigned_to_name, current_order_version, integrity_ok
          FROM private.v_order_task_assignment_v1
          WHERE tenant_id=${auth.tenantId}
            AND assigned_by=${auth.userId}::uuid
            AND active=true
        `)) : {code:'OK' as const,data:[] as AssignmentRow[]};
      const assignments=assignmentSource.code==='OK'?assignmentSource.data:[];

   return {supportMissing:delegationSource.code!=='OK'?['TODAY_DELEGATION_SOURCE']:[],delegationTargets:delegationSource.code==='OK'?delegationSource.data:[],assignmentSourceIncomplete:assignmentSource.code!=='OK'||assignments.some(row=>!row.integrity_ok),assignments:assignments.filter(row=>row.integrity_ok)};
}

async function readTodaySupport(auth:AuthorizationSnapshot,today:string,access:ReturnType<typeof todaySourceAccess>,deferMoney=false){
 const [money,person,orders]=await Promise.all([
  deferMoney?maskTodayMoneySupport(auth,unknownTodayMoneySupport()):readTodayMoneySupport(auth,today,access),
  withPrivilegedTenantTransaction(auth,async tx=>{
   return readTodayPersonalSupportInTransaction(tx,auth,today);
  }).catch(error=>{console.error('[TODAY_SOURCE_FAILED]',{quelle:'support',name:error instanceof Error?error.name:'UnknownError'});
   return {personalCompletions:undefined,supportMissing:['TODAY_PREFERENCES_SOURCE','TODAY_REMINDERS_SOURCE'],preferences:[] as PreferenceRow[],reminders:[] as ReminderRow[]};
  }),
  withPrivilegedTenantTransaction(auth,async tx=>{
   return readTodayDelegationSupportInTransaction(tx,auth,access);
  }).catch(error=>{console.error('[TODAY_SOURCE_FAILED]',{quelle:'support',name:error instanceof Error?error.name:'UnknownError'});
   return {supportMissing:['TODAY_DELEGATION_SOURCE'],delegationTargets:[] as UserRow[],assignmentSourceIncomplete:true,assignments:[] as AssignmentRow[]};
  }),
 ]);
 return {...(person.personalCompletions?{personalCompletions:person.personalCompletions}:{}),supportMissing:[...money.supportMissing,...person.supportMissing,...orders.supportMissing],invoiceMailSource:money.invoiceMailSource,preferences:person.preferences,reminders:person.reminders,invoiceSource:money.invoiceSource,invoices:money.invoices,prepaymentSource:money.prepaymentSource,prepayments:money.prepayments,collectionSource:money.collectionSource,collections:money.collections,delegationTargets:orders.delegationTargets,assignmentSourceIncomplete:orders.assignmentSourceIncomplete,assignments:orders.assignments};
}

export type TodayQuoteFollowup={isMine?:boolean;id:string;title:string;dueDate:string;quoteId:string;quoteNumber:string;customerName:string};
export function todayResponsibilityIds(auth:AuthorizationSnapshot,orders:Awaited<ReturnType<typeof getOperationalOrders>>,support:Pick<Awaited<ReturnType<typeof readTodaySupport>>,'invoices'|'prepayments'|'invoiceMailSource'>,complaints:ComplaintReadResult|{code:'SOURCE_INCOMPLETE';message:string},today:string){
 return [...new Set([...orders.map(row=>row.id),...support.invoices.flatMap(row=>row.order_id?[row.order_id]:[]),...support.prepayments.map(row=>row.order_id),
  ...(complaints.code==='OK'?complaintAttention(complaints.complaints,auth.areas??[],today).flatMap(row=>row.orderId?[row.orderId]:[]):[]),
  ...(support.invoiceMailSource.code==='OK'?support.invoiceMailSource.data.groups.flatMap(row=>row.orderId?[row.orderId]:[]):[])])];
}
export async function readTodayQuoteSources(graphAllowed:boolean,readAt:Date){
 const calendar=readTodayCalendar(readAt);
  const quoteList=graphAllowed?await withPageReadPhase('today.quotes',()=>listOpenQuotesAction({purpose:'today'}).catch(()=>({code:'SOURCE_INCOMPLETE' as const}))):{code:'OK' as const,quotes:[]};
  const rows=quoteList.code==='OK'?await Promise.all(quoteList.quotes.map(async quote=>{
    try{
      const card=await withPageReadPhase('today.quote_card',()=>readQuoteAction({quoteId:quote.quoteId,purpose:'operations'}));
      if(card.code==='OK'&&card.quote.version===quote.version&&card.quote.lifecycle){
        const row:TodayQuoteActionRow={quoteId:quote.quoteId,version:quote.version,read:card.nextActionRule,
          facts:v45QuoteFacts(card.quote,new Date(calendar.readStartedAt)),validUntil:card.quote.validUntil,followupAt:card.quote.lifecycle.followupAt};
        return row;
      }
    }catch(error){console.error('[TODAY_SOURCE_FAILED]',{quelle:'quote-card',name:error instanceof Error?error.name:'UnknownError'});return {quoteId:quote.quoteId,read:null};}
    return {quoteId:quote.quoteId,read:null};
  })):[];
  return {quoteList,quoteReads:rows};
}

function readTodayOrderVersionsInTransaction(tx:PrivilegedTenantTransaction,tenantId:string,ids:readonly string[]){
 return tx.execute<{id:string;version:number}>(sql`SELECT id,version FROM public.orders WHERE tenant_id=${tenantId} AND id=ANY(ARRAY[${sql.join(ids.map(id=>sql`${id}`),sql`, `)}]::text[])`);
}
function readTodayTaskCalendar(){
 return withPageReadPhase('today.tasks',()=>getIntakeTaskAction({calendar:true}).catch(()=>({code:'SOURCE_INCOMPLETE' as const,rows:[],missingTaskIds:[]})));
}

export function projiziereEingangTagFakten(auth:AuthorizationSnapshot,stand:EingangTagFakten):TagQuellenLesestand{
 if(!hasAuthorizationArea(auth,'mails'))return {code:'OK',zeilen:[]};
 if(stand.code!=='OK')return stand;
 const zeilen:HeuteZeile[]=[], kanaele=new Set<string>();
 const preise=hasAuthorizationArea(auth,'preise');
 for(const fakt of stand.fakten??[]){
  if(fakt.preisgeschuetzt&&!preise)continue;
   if(fakt.art==='paketohnebezug'&&!hasAuthorizationArea(auth,'eingang'))continue;
  if(fakt.art==='offen'){
   if(kanaele.has(fakt.kanal))continue;
   kanaele.add(fakt.kanal);
  }
  const quelleId='eingang.'+fakt.art;
  const text=eingangCopy.tag;
   const handlung=fakt.art==='offen'||fakt.art==='paketohnebezug'?text.offen:fakt.art==='unklar'?text.unklar:text.nachfassen;
  const grund=fakt.art==='offen'?(fakt.tage>=2?text.seit(fakt.tage):text.wartet)
     :fakt.art==='unklar'?text.unsicher:fakt.art==='paketohnebezug'?text.wartet:text.gegenvorschlag;
  zeilen.push({quelleId,key:quelleId+':'+(fakt.art==='offen'?fakt.kanal:fakt.id),
     gegenstand:fakt.art==='paketohnebezug'?WARE_OHNE_BEZUG_COPY.paketLiegt(fakt.ort):fakt.betreff?.trim()||text.eingang,
     handlung,grund,faellig:fakt.faellig,rang:null,
   ziel:fakt.gruppe?'/nachrichten?gruppe='+encodeURIComponent(fakt.gruppe):'/nachrichten',befehl:null});
 }
 return {code:'OK',zeilen};
}

export async function collectTodaySources(auth: AuthorizationSnapshot,readComplaints:()=>Promise<ComplaintReadResult>,readQuoteFollowups:()=>Promise<{code:'OK';tasks:TodayQuoteFollowup[]}|{code:string;message:string}>,readTerminEinstellungen:TerminEinstellungenLeser,readNow=new Date(),operationalSource?:ReturnType<typeof getOperationalOrders>,deferLive=false) {
  const diagnosticStarted=Date.now();
  const calendar=readTodayCalendar(readNow),today=calendar.today;
  const access=todaySourceAccess(authorizationReadContext(auth));
  const {orders:ordersAllowed,messages:graphAllowed}=access;
  const quotesRead=deferLive&&graphAllowed?{quoteList:{code:'SOURCE_INCOMPLETE' as const},quoteReads:[]}:readTodayQuoteSources(graphAllowed,readNow);
  const tasksRead=graphAllowed&&!deferLive?readTodayTaskCalendar():null;
  const incompleteGraph={code:'SOURCE_INCOMPLETE' as const,message:PAGE_READ_COPY.sourceIncomplete};
  const incompleteComplaints={code:'SOURCE_INCOMPLETE' as const,message:'TODAY_COMPLAINT_SOURCE'};
  const incompleteFollowups={code:'SOURCE_INCOMPLETE' as const,message:'TODAY_QUOTE_FOLLOWUP_SOURCE'};
  const [orderSource, graph, support, complaints,quoteFollowups,companyLetter] = await Promise.all([
    withPageReadPhase('today.orders',()=>ordersAllowed ? (operationalSource??getOperationalOrders(auth,{purpose:'today',heute:today},readTerminEinstellungen)).then(data=>({code:'OK' as const,data})).catch(error=>{console.error('[TODAY_SOURCE_FAILED]',{quelle:'orders',name:error instanceof Error?error.name:'UnknownError'});return {code:'SOURCE_INCOMPLETE' as const};}) : Promise.resolve({code:'OK' as const,data:[]})),
    withPageReadPhase('today.graph',async()=>graphAllowed?(deferLive?incompleteGraph:await getIntakeMessagesAction({purpose:'tag',jetzt:readNow}).catch(()=>incompleteGraph)):{code:'FORBIDDEN' as const,message:''}),
    withPageReadPhase('today.support',()=>readTodaySupport(auth,today,access,deferLive)),
    withPageReadPhase('today.complaints',async()=>access.complaints?(deferLive?incompleteComplaints:await readComplaints().catch(error=>{console.error('[TODAY_SOURCE_FAILED]',{quelle:'complaints',name:error instanceof Error?error.name:'UnknownError'});return incompleteComplaints;})):{code:'OK' as const,complaints:[]}),
    withPageReadPhase('today.followups',async()=>graphAllowed?(deferLive?incompleteFollowups:await readQuoteFollowups().catch(error=>{console.error('[TODAY_SOURCE_FAILED]',{quelle:'quote-followups',name:error instanceof Error?error.name:'UnknownError'});return incompleteFollowups;})):{code:'OK' as const,tasks:[]}),
    withPageReadPhase('today.company',async()=>access.company?(deferLive?{code:'SOURCE_INCOMPLETE' as const}:await readPageReadSettingsAction({includeCompanyName:true})):{code:'FORBIDDEN' as const}),
  ]);

  const orders=orderSource.code==='OK'?orderSource.data:[];
  const responsibilityIds=todayResponsibilityIds(auth,orders,support,complaints,today);
  const responsibilityRead=withPageReadPhase('today.responsibility',()=>readTodayResponsibilities(auth,responsibilityIds));
  logPageReadPhase('today.initial',diagnosticStarted,{rows:orders.length});
  // One existing App composition owns the narrow bulk U2 projection and
  // its canonical rights/source ports, without complete cards or actor menus.
  const batch=ordersAllowed&&!deferLive?await withPageReadPhase('today.batch',()=>getTodayOrderReadAction({orderIds:orders.map(order=>order.id)})):null;
  let versions:Array<{id:string;version:number}>|null=[];
  if(!deferLive&&orders.length){
    try{
      versions=await withPageReadPhase('today.versions',()=>withPrivilegedTenantTransaction(auth,tx=>readTodayOrderVersionsInTransaction(tx,auth.tenantId,orders.map(row=>row.id))));
    }catch{versions=null;}
  }
  const {quoteList,quoteReads}=await quotesRead;
  const taskRead=await tasksRead;
  const responsibilitySource=await responsibilityRead;
  return {calendar,access,orderSource,graph,support,complaints,quoteFollowups,companyLetter,batch,versions,quoteList,quoteReads,taskRead,responsibilitySource};
}

type CollectedTodaySources=Awaited<ReturnType<typeof collectTodaySources>>;
/** Composition consumes facts, not the live Action's transport metadata. */
export type TodayDashboardSources=Omit<CollectedTodaySources,'companyLetter'|'quoteList'|'graph'>&{
 modelStaleOrderIds?:readonly string[];
 tagQuellen?:TodayTagQuellen;
 graph:Awaited<ReturnType<import('@/modules/eingang/public').IntakeMessagesPorts['list']>>|{code:'SOURCE_INCOMPLETE';message:string};
 companyLetter:{code:'OK';companyName?:string}|{code:'FORBIDDEN'|'SOURCE_INCOMPLETE'};
 quoteList:{code:'OK';quotes:readonly {quoteId:string;version:number}[]}|Exclude<CollectedTodaySources['quoteList'],{code:'OK'}>;
};
export function deriveOperationalOrderGuidance(
  order: Pick<OperationalOrder, 'dueDate' | 'risk' | 'station' | 'status' | 'terminStand'>,
  today: string,
) {
  // Use the delivery date for today's handover and the calendar status for lateness.
  const finished = [order.station, order.status].some(state => state.trim().toLowerCase() === 'fertig');
  const terminStand = order.terminStand ?? null;
  const completionDate = terminStand?.fertigtermin ?? '';
  const dueDate = finished ? order.dueDate : completionDate;
  const guidance = deriveOrderGuidance({ ...order, dueDate, terminStand }, today);
  return guidance ? { ...guidance, dueDate: guidance.reason === 'finished_overdue' ? completionDate : dueDate } : null;
}

/** One synchronous composition for the live and later qualified model sources. */
export function composeTodayDashboard(auth:AuthorizationSnapshot,sources:TodayDashboardSources,calendar=sources.calendar):TodayDashboard {
  const {access,orderSource,graph,support,complaints,quoteFollowups,companyLetter,batch,versions,quoteList,quoteReads,taskRead}=sources;
  // The existing visible-item pruning is local to this composition. Captured
  // source facts remain intact for retries and equality comparisons.
  const responsibilitySource=sources.responsibilitySource.code==='OK'
    ?{...sources.responsibilitySource,data:Object.assign(new Map(sources.responsibilitySource.data),{unavailableOrderIds:[...sources.responsibilitySource.data.unavailableOrderIds]})}
    :sources.responsibilitySource;
  const {orders:ordersAllowed,messages:graphAllowed,money:moneyAllowed}=access;
  const today=calendar.today;
  const orders=orderSource.code==='OK'?orderSource.data:[];
  const sourceNotices:TodayItem[]=[];
  const retainOrderSourceNotice=(order:{id:string;version:number;orderNumber:string},message?:string)=>{if(!sourceNotices.some(item=>item.key==='source-order:'+order.id)){
   const stale=sources.modelStaleOrderIds?.includes(order.id)===true;
   sourceNotices.push({key:'source-order:'+order.id,field:'action',kind:'order',orderId:order.id,orderVersion:order.version,title:stale?TODAY_MODEL_COPY.cardRefreshing:message??PAGE_READ_COPY.orderIncomplete(order.orderNumber),meta:'',urgency:'warning',primaryActionLabel:stale?TODAY_MODEL_COPY.reload:SITUATION_COPY.quote.openOrder});
  }};
  const cardSources=new Map(batch?.code==='OK'?batch.data.rows.map(row=>[row.orderId,row.result]):[]);
  const orderActionReads=orders.map(order=>{
   const source=cardSources.get(order.id);
   if(source?.code!=='OK'||source.data.card.version!==order.version){
    retainOrderSourceNotice(order);
    return {orderId:order.id,version:order.version,read:null};
   }
   const {card,handoverConsequences:shipping,pickupAppointment:appointment}=source.data;
   const unresolved=card.items.filter(item=>item.surfaceAssignmentRequired);
   if(unresolved.length){
    sourceNotices.push({key:'source-order:'+order.id,field:'action',kind:'order',orderId:order.id,orderVersion:order.version,
     title:SURFACE_ASSIGNMENT_COPY.title([...new Set(unresolved.map(item=>item.surfaceAssignmentRequired!))].join(', '),order.orderNumber),
     meta:'',urgency:'warning',primaryActionLabel:SURFACE_ASSIGNMENT_COPY.open,
     surfaceAssignments:unresolved.map(item=>{const key=suggestOrderPositionSurface(item.surfaceAssignmentRequired!);return {itemId:item.id,rawValue:item.surfaceAssignmentRequired!,proposals:key?[{key,label:SURFACE_ASSIGNMENT_COPY.proposal(orderPositionSurfaceLabel(key))}]:[]};})});
   }
   if(shipping?.code==='SOURCE_INCOMPLETE')sourceNotices.push({key:'source-shipping:'+order.id,field:'action',kind:'order',orderId:order.id,orderVersion:order.version,title:shipping.orderId===order.id&&shipping.orderVersion===order.version&&shipping.message?shipping.message:SHIPPING_FEE_COPY.proposalMissing(order.orderNumber,false,'quelle'),meta:'',urgency:'warning',primaryActionLabel:SITUATION_COPY.quote.openOrder});
   if(hasAuthorizationArea(auth,'preise')&&card.operationalFacts?.pricesMissing===null)sourceNotices.push({key:'source-quote:'+order.id,field:'action',kind:'order',orderId:order.id,orderVersion:order.version,title:SHIPPING_FEE_COPY.orderQuoteMissing(order.orderNumber),meta:'',urgency:'warning',primaryActionLabel:SITUATION_COPY.quote.openOrder});
   const row:TodayOrderScheduleRow={orderId:order.id,version:order.version,read:source.data.nextActionRule,handoverMode:card.handoverMode};
    if(source.data.photo)row.photo=source.data.photo;
    if(typeof source.data.noticeSent==='boolean')row.noticeSent=source.data.noticeSent;
   if(card.station==='fertig'&&card.handoverMode==='pickup'){
    row.pickupSchedule={code:'SOURCE_INCOMPLETE'};
    if(appointment?.code==='OK'&&card.freeze){
     if(appointment.appointment===null)row.pickupSchedule={code:'OK',date:null,eventId:null,freezeId:card.freeze.freezeId};
     else if(appointment.appointment.orderId===card.id&&appointment.appointment.freezeId===card.freeze.freezeId)row.pickupSchedule={code:'OK',date:appointment.appointment.date,startsAt:appointment.appointment.startsAt,eventId:appointment.appointment.eventId,freezeId:card.freeze.freezeId};
    }
   }
   return row;
  });
  // The existing late read is captured before pure composition. Unknown
  // versions still invalidate only their own clickable order actions.
  for(const row of orderActionReads)if(versions===null||!versions.some(current=>current.id===row.orderId&&current.version===row.version))row.read=null;
  // A late version-read failure must not silently remove known orders.
  for(const order of orders)if(orderActionReads.some(row=>row.orderId===order.id&&row.read===null))retainOrderSourceNotice(order);
  for(const order of orders)if(order.terminStand==null||order.terminStand.fehlendeEinstellungen?.includes('betriebsruhe'))retainOrderSourceNotice(order,PAGE_READ_COPY.qualificationUnknown);
  const orderActions={code:orderSource.code==='OK'&&orderActionReads.every(row=>row.read!==null)?'OK' as const:'SOURCE_INCOMPLETE' as const,
    rows:orderActionReads.flatMap(row=>row.read?[{...row,read:row.read}]:[]),
    missingOrderIds:orderActionReads.filter(row=>row.read===null).map(row=>row.orderId)};

  const orderSchedule=projectOrderSchedule(orderActions,calendar);
  // The canonical list and operational U2 card are the only quote sources.
  // Raw financial list objects never escape this server composition.
  const quoteActions={code:quoteList.code==='OK'&&quoteReads.every(row=>row.read!==null)?'OK' as const:'SOURCE_INCOMPLETE' as const,
    rows:quoteReads.flatMap(row=>row.read?[row as TodayQuoteActionRow]:[]),missingQuoteIds:quoteReads.filter(row=>row.read===null).map(row=>row.quoteId)};

  const taskKnown=taskRead?.code==='OK';
  const taskSchedule=projectIntakeTaskSchedule(taskRead&&'rows'in taskRead?taskRead:{code:'SOURCE_INCOMPLETE',rows:[],missingTaskIds:[]},calendar);

  const messageActionRows:NonNullable<TodayDashboard['messageActions']>['rows']=[],missingMessageIds:string[]=[];
  if(graph.code==='OK')for(const message of graph.messages){
    if(['erledigt','info'].includes(message.usage)||message.discardReason!==null)continue;
    const read=message.nextActionRule;
    if(message.usage!=='offen'||!read||read.code!=='OK'||read.source.kind!=='intake'||read.source.id!==message.id||read.source.version!==message.version||read.nutzung!==message.usage||read.zuordnung!==message.assignment){missingMessageIds.push(message.id);continue;}
    messageActionRows.push({messageId:message.id,version:message.version,read,...(message.subject?{subject:message.subject}:{})});
  }
  const messageActions={code:graph.code==='OK'&&missingMessageIds.length===0?'OK' as const:'SOURCE_INCOMPLETE' as const,rows:messageActionRows,missingMessageIds};

  const allowed = allowedTodayFields(auth);
  const suggestedLayout = defaultTodayLayout(auth.role, allowed);
  const storedLayout = parseTodayLayout(support.preferences[0]?.layout);
  const layout = storedLayout ? filterTodayLayout(storedLayout, allowed) : suggestedLayout;
  const selected = layout.map((item) => item.field).filter((field): field is TodayVisibleField => field !== "action");
  const selectedSet = new Set(selected);
  const reminders = new Map(support.reminders.map((row) => [row.item_key, new Date(row.reminder_until).toISOString()]));
  const items: TodayItem[] = [];
  const assignments = new Map(support.assignments.map((row) => [row.order_id, row]));
  const add = (item: TodayItem) => items.push({ ...item, field: item.field === "action" || selectedSet.has(item.field as TodayVisibleField) ? item.field : "action", snoozedUntil: reminders.get(item.key) });
  for(const notice of sourceNotices)add(notice);
  const followupsKnown=quoteFollowups.code==='OK'&&'tasks'in quoteFollowups;
  // V45 hides ordinary quote concerns without money access. The explicit S05
  // followup-mail permission still exposes its real due quote through mails.
  const followupQuoteIds=new Set(followupsKnown?quoteFollowups.tasks.map(row=>row.quoteId):[]);
  const quoteScheduleRows=moneyAllowed?quoteActions.rows:quoteActions.rows.filter(row=>followupQuoteIds.has(row.quoteId));
  const quoteScheduleMissing=moneyAllowed?quoteActions.missingQuoteIds:[...followupQuoteIds].filter(id=>!quoteScheduleRows.some(row=>row.quoteId===id));
  const quoteSchedule=projectQuoteSchedule({code:moneyAllowed?quoteActions.code:followupsKnown&&quoteScheduleMissing.length===0?'OK':'SOURCE_INCOMPLETE',rows:quoteScheduleRows,missingQuoteIds:quoteScheduleMissing},calendar);

  const complaintsKnown=complaints.code==='OK';
  const complaintCases=complaints.code==='OK'?complaintAttention(complaints.complaints,auth.areas??[],today):[];
  if(followupsKnown)for(const task of quoteFollowups.tasks)add({key:'task:'+task.id,field:'action',kind:'task',title:task.title,meta:'KV '+task.quoteNumber+' · '+task.customerName,urgency:'warning',dueDate:task.dueDate,target:{screen:'kv',arg:task.quoteId},primaryActionLabel:'Öffnen'});
  for(const attention of complaintCases)add({key:attention.key,field:'action',kind:'complaint',title:attention.title,meta:attention.meta,urgency:attention.urgency,orderId:attention.orderId,target:attention.target,primaryActionLabel:attention.actionLabel as TodayItem['primaryActionLabel']});

  for (const order of orders) {
    const guidance = deriveOperationalOrderGuidance(order, today);
    if (!guidance) continue;
    const caseTitle = guidance.caseId === "finished_waiting" ? "Fertig und wartet auf Warenausgang" : guidance.caseId === "due" ? TODAY_ORDER_TERM_COPY.needsAction : guidance.caseId === "tight" ? "Zeitplan ist knapp" : guidance.caseId === "problem" ? "Gemeldetes Auftragsrisiko" : "Heute fertig zur Übergabe";
    const reason = guidance.reason === "due_today" ? `heute fällig · Station ${order.station}` : guidance.reason === "overdue" ? `überfällig · Station ${order.station}` : guidance.reason === "finished_overdue" ? TODAY_ORDER_TERM_COPY.finishedOverdue : guidance.reason === "tight_schedule" ? `${order.dueLabel} ${order.dueValue} · noch nicht begonnen` : guidance.reason === "reported_risk" ? `Risiko ${order.risk} · Station ${order.station}` : `${order.dueLabel} ${order.dueValue} · fertig`;
    const assignment = assignments.get(order.id);
    add({ key: `order:${order.id}:${guidance.caseId}:${guidance.reason}`, field: guidance.field, kind: "order", title: `${order.orderNumber} · ${caseTitle}`, meta: `${order.customerName ?? "Kunde"} · ${reason}`, urgency: order.risk === "red" || order.risk === "blocked" ? "conflict" : "warning", orderId: order.id, orderVersion: order.version, dueDate: guidance.dueDate, assignedToName: assignment?.assigned_to_name, assignmentVersion: assignment?.current_order_version, primaryActionLabel: guidance.primaryActionLabel });
  }

  const assignmentMessages=graph.code==='OK'?graph.messages.filter(row=>row.channel==='mail'&&row.direction==='rein'&&row.usage==='offen'&&row.assignment==='offen'):null;
  // Legacy mail opener consumes only a real provider ID; native IDs stay in U3 sources.
  if(assignmentMessages)for(const mail of assignmentMessages.filter(row=>row.graphMessageId).slice(0,5))add({key:`mail:${mail.id}`,field:'assign',kind:'mail',title:mail.subject||'Mail ohne Betreff',meta:`${mail.senderName} · ${new Intl.DateTimeFormat('de-DE',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Berlin'}).format(new Date(mail.at))}`,urgency:'decision',graphMessageId:mail.graphMessageId!});

  if(support.invoiceMailSource.code==='OK')for(const original of support.invoiceMailSource.data.groups){
   add({key:'invoice-mail:'+original.id,field:'action',kind:'invoice',invoiceId:original.id,...(original.orderId?{orderId:original.orderId}:{}),title:original.number,meta:original.customerName,urgency:'warning',primaryActionLabel:V45_TEXT.out$action$unsent({invoice:original.number,name:original.customerName}),invoiceMail:{customerId:original.customerId,documentId:original.id,expectedInvoiceIds:original.ids,number:original.number,count:original.count,customerName:original.customerName,...(companyLetter.code==='OK'&&companyLetter.companyName?{companyName:companyLetter.companyName}:{}),singleInvoice:true}});
  }

  const invoiceMoney=projectTodayInvoiceMoney(support.invoiceSource,calendar);
  const invoiceSheet=moneyAllowed?(()=>{
    if(support.invoiceSource.code!=='OK')return {rows:[],incomplete:true};
    const rows:TodayInvoiceSheetRow[]=[];
    let incomplete=invoiceMoney.code!=='OK';
    const byId=new Map(support.invoiceSource.data.map(row=>[row.id,row]));
    const orderNumbers=new Map(ordersAllowed?orders.map(order=>[order.id,order.orderNumber]):[]);
    const canOpenCustomer=hasAuthorizationArea(auth,'kunden');
    const canOpenOriginal=canTransportInvoiceDocument(auth);
    for(const source of invoiceMoney.sources??[]){
      const invoice=byId.get(source.id);
      if(!invoice||invoice.payment_version!==source.version||!invoice.invoice_number?.trim()||!invoice.customer_name?.trim()){
        incomplete=true;
        continue;
      }
      if((canOpenOriginal&&typeof invoice.original_present!=='boolean')||(canOpenCustomer&&typeof invoice.customer_id!=='string'))incomplete=true;
      const orderId=invoice.order_id;
      const orderNumber=orderId?orderNumbers.get(orderId):undefined;
      rows.push({
        id:source.id,number:invoice.invoice_number,customerName:invoice.customer_name,
        amountCents:source.amountCents,dueDate:source.dueDate,overdue:isOverdueInvoiceForToday(invoice,today),
        paymentMode:invoice.payment_mode==='vorkasse'||invoice.payment_mode==='abholung'||invoice.payment_mode==='rechnung'?invoice.payment_mode:null,
        openOriginal:canOpenOriginal&&invoice.original_present===true,
        ...(canOpenCustomer&&invoice.customer_id?{customerId:invoice.customer_id}:{}),
        ...(orderId&&orderNumber?{order:{id:orderId,number:orderNumber}}:{}),
      });
    }
    return {rows,incomplete};
  })():undefined;
  const overdueInvoices=support.invoices.filter(invoice=>isOverdueInvoiceForToday(invoice,today)===true);
  for (const invoice of overdueInvoices.slice(0,20)) {
    const dueDate = dateOnly(invoice.due_date!);
    add({ key: `invoice:${invoice.id}`, field: "money", kind: "invoice", title: `${invoice.invoice_number} · ${invoice.customer_name}`, meta: `${euro(invoice.open_amount_cents)} · fällig ${dueDate}`, urgency: "conflict", invoiceId: invoice.id, ...(invoice.order_id ? {orderId: invoice.order_id} : {}), dueDate, primaryActionLabel: "Erinnern" });
  }

  const eligiblePrepayments=support.prepayments.filter(prepayment=>classifyMoneyForToday({customerCountry:prepayment.customer_country,dueDate:prepayment.due_date?dateOnly(prepayment.due_date):null,goodsOutRecorded:Number(prepayment.goods_out_event_count)>0,paymentMode:'vorkasse',paymentStatus:prepayment.payment_status,station:prepayment.station},today)==='open_prepayment');
  for (const prepayment of eligiblePrepayments.slice(0,20)) {
    const dueDate = prepayment.due_date ? dateOnly(prepayment.due_date) : null;
    const amount = prepayment.open_amount_cents === null ? "Betrag nach Rechnung" : euro(prepayment.open_amount_cents);
    add({ key: `prepayment:${prepayment.order_id}`, field: "money", kind: "order", title: `${prepayment.order_number} · Vorkasse offen`, meta: `${prepayment.customer_name} · ${amount} · Versand gesperrt`, urgency: "warning", orderId: prepayment.order_id, invoiceId: prepayment.invoice_id ?? undefined, dueDate: dueDate ?? undefined, primaryActionLabel: "Zahlung bestätigen" });
  }

  const collectionNotices = support.collections.slice(0,20).map((collection) => {
    const customerName = collection.customer_name.trim();
    const orderCount = toPositiveInteger(collection.order_count);
    if (!collection.id || !customerName || orderCount === null) throw new Error("TODAY_COLLECTION_ROW_INVALID");
    return {
      id: collection.id,
      customerName,
      month: formatCollectionMonth(collection.monat),
      orderCount,
    };
  });

  const surfaces = new Map<string, typeof orders>();
  for (const order of orders) {
    if (!isBundleStationForToday(order.station)) continue;
    const surface = order.surfaceRequested?.trim();
    if (!surface) continue;
    const group = surfaces.get(surface) ?? [];
    group.push(order);
    surfaces.set(surface, group);
  }
  const bundle = [...surfaces.entries()].filter(([, group]) => group.length >= 2).sort((a, b) => b[1].length - a[1].length)[0];
  if (STAGE2_TODAY_FEATURES.has("bundle") && bundle) add({ key: `bundle:${bundle[0]}`, field: "bundle", kind: "bundle", title: `${bundle[1].length} Aufträge bündeln`, meta: bundle[0], urgency: "decision", bundleSurface: bundle[0], primaryActionLabel: "Bündel öffnen" });

  const ownTaskKeys=new Set(followupsKnown?quoteFollowups.tasks.filter(task=>task.isMine===true).map(task=>'task:'+task.id):[]);
  if(responsibilitySource.code==='OK'){
    const itemIds=new Set(items.flatMap(item=>item.orderId?[item.orderId]:[]));
    for(const id of responsibilitySource.data.keys())if(!itemIds.has(id))responsibilitySource.data.delete(id);
    responsibilitySource.data.unavailableOrderIds=responsibilitySource.data.unavailableOrderIds.filter(id=>itemIds.has(id));
  }
  const mine=(item:TodayItem)=>ownTaskKeys.has(item.key)||item.kind!=='complaint'&&!!item.orderId&&responsibilitySource.code==='OK'&&responsibilitySource.data.get(item.orderId)===auth.userId;
  const sortedItems=sortTodayByResponsibility(items,mine);
  const orderTerms=new Map(orders.map(order=>[order.id,order.terminStand]));
  const challengeOrders=orderActions.rows.map(row=>({...row,terminStand:orderTerms.get(row.orderId)??null}));
  const challenges=projectTodayChallenges(challengeOrders,overdueInvoices.map(row=>({id:row.id,orderId:row.order_id,number:row.invoice_number,dueDate:dateOnly(row.due_date!),amountCents:row.open_amount_cents,amount:Number.isSafeInteger(Number(row.open_amount_cents))&&Number(row.open_amount_cents)>0?euro(row.open_amount_cents):null})),today,moneyAllowed?quoteActions.rows:[]);
  const challengeMissing=[...challenges.missing,...(graphAllowed&&moneyAllowed&&quoteActions.code!=='OK'?['CHALLENGE_QUOTE_SOURCE']:[]),...(orderActions.code!=='OK'?['CHALLENGE_ORDER_SOURCE']:[]),...(support.invoiceSource.code!=='OK'?['CHALLENGE_INVOICE_SOURCE']:[]),...(!complaintsKnown||complaintCases.length?['CHALLENGE_COMPLAINT_SOURCE']:[]),...(graphAllowed&&(graph.code!=='OK'||graph.messages.some(row=>row.usage==='offen'&&(row.sendState==='unklar'||row.sendState==='fehler'||row.openConcerns.some(kind=>['kv_annahme','kv_ablehnung','reklamation'].includes(kind)))))?['CHALLENGE_CONCERN_SOURCE']:[])];

  // PL16:17: bind the existing most urgent case to its very same U2 command.
  // Missing specialist bindings remain gaps; no substitute sender/command.
  let hauptaktion:U2Read['hauptaktion']=null;
  let hauptaktionsQuelle:{key:string;id:string;version:number}|null=null;
  const mainMissing:string[]=[];
  const needsAction=(read:U2Read)=>read.farbe==='ral'||read.farbe==='warn';
  const challengeFocus=challenges.groups[0];
  if(challengeFocus){
    const source=challengeFocus.quoteId?quoteActions.rows.find(row=>row.quoteId===challengeFocus.quoteId):orderActions.rows.find(row=>row.orderId===challengeFocus.orderId);
    if(challengeFocus.action&&source?.read.hauptaktion&&needsAction(source.read)){
      hauptaktion=source.read.hauptaktion;
      hauptaktionsQuelle={key:challengeFocus.key,id:'quoteId'in source?source.quoteId:source.orderId,version:source.version};
    }else if(!source||needsAction(source.read))mainMissing.push('TODAY_MAIN_U2:'+challengeFocus.key);
  }else{
    // Bundle is a later-stage feature, not a new S05 main action.
    let selected:{key:string;id:string;version:number;read:U2Read}|undefined;
    for(const focus of sortedItems.filter(item=>item.kind!=='bundle')){
      if(focus.target?.screen==='kv'){
        const source=quoteActions.rows.find(row=>row.quoteId===focus.target!.arg);
        if(source)selected={key:focus.key,id:source.quoteId,version:source.version,read:source.read};
      }else if(focus.kind==='mail'&&graph.code==='OK'){
        const originals=graph.messages.filter(row=>row.graphMessageId===focus.graphMessageId);
        const source=originals.length===1?messageActions.rows.find(row=>row.messageId===originals[0].id):undefined;
        if(source)selected={key:focus.key,id:source.messageId,version:source.version,read:source.read};
      }else if(focus.orderId){
        const source=orderActions.rows.find(row=>row.orderId===focus.orderId);
        if(source)selected={key:focus.key,id:source.orderId,version:source.version,read:source.read};
      }
      if(!selected)mainMissing.push('TODAY_MAIN_SOURCE:'+focus.key);
      if(selected&&needsAction(selected.read))break;
      selected=undefined;
    }
    if(!selected){
      // Normal production and active quotes remain daily work before becoming
      // late. Dates/facts and commands are already qualified above, not reread.
      const dates=new Map(orderSchedule.sources.map(row=>[row.id,row.dueDate]));
      const candidates:Array<{key:string;id:string;version:number;read:U2Read;date:string|null;number:string}>=[];
      for(const row of orderActions.rows){
        if(!needsAction(row.read))continue;
        const location=row.read.erstblick.find(field=>field.key==='auftrag.lage')?.werte;
        if(!['angenommen','wareneingang','galvanik'].includes(String(location?.station)))continue;
        candidates.push({key:'order:'+row.orderId,id:row.orderId,version:row.version,read:row.read,date:dates.get(row.orderId)??null,number:typeof location?.nummer==='string'?location.nummer:row.orderId});
      }
      for(const schedule of quoteSchedule.sources){
        if(schedule.state!=='active')continue;
        const row=quoteActions.rows.find(value=>value.quoteId===schedule.id&&value.version===schedule.version);
        if(!row){mainMissing.push('TODAY_MAIN_QUOTE_SOURCE:'+schedule.id);continue;}
        if(!needsAction(row.read))continue;
        const number=row.read.erstblick.find(field=>field.key==='kv.lage')?.werte.nummer;
        candidates.push({key:'quote:'+row.quoteId,id:row.quoteId,version:row.version,read:row.read,date:schedule.dueDate,number:typeof number==='string'?number:row.quoteId});
      }
      for(const row of messageActions.rows){
        if(!needsAction(row.read))continue;
        const original=graph.code==='OK'?graph.messages.find(value=>value.id===row.messageId&&value.version===row.version):undefined;
        if(!original){mainMissing.push('TODAY_MAIN_MESSAGE_SOURCE:'+row.messageId);continue;}
        if(original.fallbackPriority?.code==='OK'&&original.fallbackPriority.rank===8)continue;
        candidates.push({key:'message:'+row.messageId,id:row.messageId,version:row.version,read:row.read,date:null,number:row.messageId});
      }
      selected=candidates.sort((a,b)=>(a.date??'9999').localeCompare(b.date??'9999')||a.number.localeCompare(b.number))[0];
    }
    if(selected){
      hauptaktion=selected.read.hauptaktion;
      if(hauptaktion)hauptaktionsQuelle={key:selected.key,id:selected.id,version:selected.version};
      if(!hauptaktion&&selected.read.datenluecken.length)mainMissing.push('TODAY_MAIN_U2:'+selected.key);
    }
  }

  return {
    ...(ordersAllowed && support.personalCompletions?{personalCompletions:support.personalCompletions}:{}),
    hauptaktion,hauptaktionsQuelle,
    calendar,
    ...(sources.tagQuellen?{tagQuellen:{...sources.tagQuellen,
     ...(graphAllowed?{eingang:projiziereEingangTagFakten(auth,graph.code==='OK'&&graph.tagFakten?graph.tagFakten:{code:'SOURCE_INCOMPLETE'})}:{})}}:{}),
    ...(graphAllowed?{quoteActions,quoteSchedule,taskSchedule,messageActions}:{}),
    items:sortedItems,
    challenges:{code:challengeMissing.length?'SOURCE_INCOMPLETE':'OK',groups:challenges.groups,missing:challengeMissing},
    ...(ordersAllowed?{orderActions,orderSchedule}:{}),
    ...(moneyAllowed?{invoiceMoney,invoiceSheet}:{}),
    ...(moneyAllowed?{moneySources:{invoices:countTodaySource(support.invoiceSource),prepayments:countTodaySource(support.prepaymentSource),collections:countTodaySource(support.collectionSource)}}:{}),
    ...(moneyAllowed?{moneyMetric:invoiceMoney.code==='OK'?{code:'OK' as const,count:overdueInvoices.length,sources:overdueInvoices.map(row=>({id:row.id,version:row.payment_version}))}:{code:'SOURCE_INCOMPLETE' as const}}:{}),
    ...(graphAllowed?{assignmentMetric:assignmentMessages?{code:'OK' as const,count:assignmentMessages.length,sources:assignmentMessages.map(row=>({id:row.id,version:row.version}))}:{code:'SOURCE_INCOMPLETE' as const}}:{}),
    datenluecken:[...support.supportMissing,...mainMissing,...challengeMissing,...(graphAllowed&&messageActions.code!=='OK'?['MESSAGE_ACTION_SOURCE']:[]),...(graphAllowed&&!taskKnown?['INTAKE_TASK_SOURCE']:[]),...(graphAllowed&&quoteSchedule.code==='SOURCE_INCOMPLETE'?quoteSchedule.missing:[]),...(graphAllowed&&quoteActions.code!=='OK'?['QUOTE_ACTION_SOURCE']:[]),...(moneyAllowed&&invoiceMoney.code==='SOURCE_INCOMPLETE'?invoiceMoney.missing:[]),...(ordersAllowed&&orderSchedule.code==='SOURCE_INCOMPLETE'?orderSchedule.missing:[]),...(ordersAllowed&&orderSource.code!=='OK'?['ORDER_SOURCE']:[]),...(ordersAllowed&&orderActions.code!=='OK'?['ORDER_ACTION_SOURCE']:[]),...(moneyAllowed&&support.prepaymentSource.code!=='OK'?['PREPAYMENT_SOURCE']:[]),...(moneyAllowed&&support.collectionSource.code!=='OK'?['COLLECTION_SOURCE']:[]),...(moneyAllowed&&support.invoiceSource.code!=='OK'?['INVOICE_SOURCE']:[]),...(graphAllowed&&graph.code!=='OK'?['MESSAGE_SOURCE']:[]),...(!complaintsKnown?['COMPLAINT_SOURCE']:[]),...(!followupsKnown?['QUOTE_FOLLOWUP_SOURCE']:[]),...(support.assignmentSourceIncomplete||responsibilitySource.code!=='OK'||responsibilitySource.data.unavailableOrderIds.length?['ORDER_ASSIGNMENT_SOURCE']:[])],
    ...(support.collectionSource.code==='OK'?{collectionNotices}:{}),
    visibleFields: selected,
    layout,
    defaultLayout: suggestedLayout,
    allowedFields: DEFAULT_FIELDS.filter((field) => allowed.has(field)),
    anordnenErlaubt: auth.packageSwitches?.tag_anordnen === true && layout.length >= 3,
    delegationTargets: support.delegationTargets.map((target) => ({ userId: target.id, displayName: target.full_name })),
    outlookMessage: !graphAllowed || graph.code === "OK" ? null : graph.message,
  };
}

export type TodayWorkMinutesReader=(auth:AuthorizationSnapshot,orderIds:readonly string[])=>Promise<ReadonlyMap<string,{gesamt:number}>>;
export async function readTodayDashboardDetails(auth:AuthorizationSnapshot,sources:TodayDashboardSources,readWorkMinutes?:TodayWorkMinutesReader):Promise<TodayDashboard> {
  const dashboard=composeTodayDashboard(auth,sources);
  if(!readWorkMinutes || !auth.active || !auth.packageSwitches?.p3_werkstatt || !hasAuthorizationArea(auth,'auftraege') || dashboard.orderSchedule?.code!=='OK')return dashboard;
  const due=dashboard.orderSchedule.sources.filter(order=>order.dueDate<=sources.calendar.today).map(order=>order.id);
  try {
    const minutes=await readWorkMinutes(auth,due);
    if(due.every(id=>minutes.has(id))){
      dashboard.ordersWithoutWorkTime=due.filter(id=>minutes.get(id)?.gesamt===0).length;
    }
  } catch {
    dashboard.datenluecken=[...(dashboard.datenluecken??[]),'WORK_MINUTES_SOURCE'];
  }
  return dashboard;
}

export async function readTodayDashboard(auth: AuthorizationSnapshot,readComplaints:()=>Promise<ComplaintReadResult>,readQuoteFollowups:()=>Promise<{code:'OK';tasks:TodayQuoteFollowup[]}|{code:string;message:string}>,readTerminEinstellungen:TerminEinstellungenLeser,readNow=new Date(),operationalSource?:ReturnType<typeof getOperationalOrders>,tagQuellenPorts?:TodayTagQuellenPorts,deferLive=false,readWorkMinutes?:TodayWorkMinutesReader): Promise<TodayDashboard> {
  const diagnosticStarted=Date.now();
  const [sources,tagQuellen]=await Promise.all([
   collectTodaySources(auth,readComplaints,readQuoteFollowups,readTerminEinstellungen,readNow,operationalSource,deferLive),
   tagQuellenPorts&&(deferLive?{aufgaben:tagQuelleUnbekannt,taktAusfall:tagQuelleUnbekannt}:readLiveTodayTagQuellen(auth,readNow,tagQuellenPorts)),
  ]);
  const modelStaleOrderIds=deferLive&&sources.orderSource.code==='OK'?sources.orderSource.data.map(order=>order.id):undefined;
  const dashboard=await readTodayDashboardDetails(auth,{...sources,tagQuellen,modelStaleOrderIds},readWorkMinutes);
  logPageReadPhase('today.model',diagnosticStarted,{rows:dashboard.items.length,actions:dashboard.orderActions?.rows.length??0,missing:dashboard.orderActions?.missingOrderIds.length??0});
  return dashboard;
}

export async function saveTodayPreferences(auth: AuthorizationSnapshot, value: unknown) {
  const normalized = parseTodayLayout(value);
  const allowed = allowedTodayFields(auth);
  if (!normalized || normalized.some((item) => !allowed.has(item.field))) return { code: "VALIDATION_ERROR" as const, message: "Feldanordnung ist ungültig oder nicht erlaubt." };
  const visible = normalized.map((item) => item.field).filter((field): field is TodayVisibleField => field !== "action");
  await withPrivilegedTenantTransaction(auth, async (tx) => {
    await tx.execute(sql`
      INSERT INTO private.today_preferences (tenant_id, actor_id, visible_fields, layout)
      VALUES (
        ${auth.tenantId},
        ${auth.userId}::uuid,
        ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(visible)}::jsonb)),
        ${JSON.stringify(normalized)}::jsonb
      )
      ON CONFLICT (tenant_id, actor_id) DO UPDATE SET visible_fields=EXCLUDED.visible_fields, layout=EXCLUDED.layout, updated_at=statement_timestamp()
    `);
    await tx.execute(sql`
      INSERT INTO public.ui_events (tenant_id, event_type, payload)
      VALUES (
        ${auth.tenantId},
        'today_preferences_saved',
        jsonb_build_object('actorId', ${auth.userId}::text)
      )
    `);
  });
  return { code: "OK" as const };
}

export async function saveTodayReminder(auth: AuthorizationSnapshot, input: { itemKey: string; mode: TodayReminderMode; dueDate?: string }) {
  if (!input.itemKey || input.itemKey.length > 300 || !["afternoon", "tomorrow", "after_due"].includes(input.mode)) return { code: "VALIDATION_ERROR" as const, message: "Erinnerung ist ungültig." };
  const decision = deriveTodayReminder(input.mode, input.dueDate, new Date());
  if (!decision) return { code: "VALIDATION_ERROR" as const, message: "Diese Erinnerung ist für den aktuellen Termin nicht möglich." };
  await withPrivilegedTenantTransaction(auth, async (tx) => {
    await tx.execute(sql`
      INSERT INTO private.today_reminders (tenant_id, actor_id, item_key, reminder_until, reminder_mode)
      VALUES (${auth.tenantId}, ${auth.userId}::uuid, ${input.itemKey}, ${decision.until.toISOString()}::timestamptz, ${input.mode})
      ON CONFLICT (tenant_id, actor_id, item_key) DO UPDATE SET reminder_until=EXCLUDED.reminder_until, reminder_mode=EXCLUDED.reminder_mode, updated_at=statement_timestamp()
    `);
    await tx.execute(sql`
      INSERT INTO public.ui_events (tenant_id, event_type, payload)
      VALUES (
        ${auth.tenantId},
        'today_reminder_saved',
        jsonb_build_object('actorId', ${auth.userId}::text, 'itemKey', ${input.itemKey}::text, 'mode', ${input.mode}::text)
      )
    `);
  });
  return { code: "OK" as const, message: decision.message, data: { reminderUntil: decision.until.toISOString() } };
}

// Existing live reader metrics. The persisted kinds come from the register.
const modelReadPhases={
 orders:'today.orders',
 messages:'today.graph',
 money:'today.support',
 complaints:'today.complaints',
 quote_followups:'today.followups',
 quotes:'today.quotes',
 tasks:'today.tasks',
 takt_ausfall:'today.taktAusfall',
 company:'today.company',
} as const;
type DashboardListInput=keyof typeof modelReadPhases;
type DashboardInput='order'|DashboardListInput;

function registeredModelKind(reader:DashboardInput,scope:'auftrag'|'mandant'){
 const sources=TAG_QUELLEN.filter(source=>source.bestand?.leser===reader&&source.bestand.umfang===scope);
 if(sources.length!==1)throw Error('TODAY_MODEL_READER_SOURCE_INVALID:'+reader);
 return `quelle:${sources[0].id}`;
}

const modelInputs={
 order:{kind:registeredModelKind('order','auftrag')},
 ...Object.fromEntries(Object.entries(modelReadPhases).map(([reader,phase])=>[
  reader,{kind:registeredModelKind(reader as DashboardListInput,'mandant'),phase},
 ])) as Record<DashboardListInput,{kind:string;phase:string}>,
};
export const todayDashboardListKinds = Object.freeze(
 Object.values(modelInputs).flatMap(input=>'phase' in input?[input.kind]:[]),
);

function isVisibleModelInput(auth:AuthorizationSnapshot,access:ReturnType<typeof todaySourceAccess>,kind:string):boolean{
 if(kind===modelInputs.order.kind)return access.orders;
 if(kind===modelInputs.orders.kind)return hasAnyAuthorizationArea(auth);
 if(kind===modelInputs.money.kind)return access.money||access.invoiceMail;
 if(kind===modelInputs.company.kind)return access.company;
 if(kind===modelInputs.complaints.kind)return access.complaints;
 if(kind===modelInputs.tasks.kind||kind===modelInputs.takt_ausfall.kind)return hasAnyAuthorizationArea(auth);
 return access.messages && Object.values(modelInputs).some(input=>input.kind===kind);
}

export type TodayModelSourceRow={
 kind:string;sourceId:string;status:string;listed:boolean;sourceVersion:number|null;
 currentVersion:number|null;current:boolean;fresh:boolean;payload:unknown;errorCode:string|null;
 builtAt:string|null;needsRebuild:boolean;tenantChanged:boolean;sourceSeq:string;builtSeq:string;tenantSeq:string;builtTenantSeq:string;
};
/** The caller owns the one settings/model/actor transaction. Stale payloads
 * never cross this SQL boundary, even if a caller later mishandles freshness.
 * Original field facts and actor masks are composed by their existing readers. */
export async function readTodayModelInTransaction(tx:PrivilegedTenantTransaction,context:{tenantId:string},today:string,headersOnly=false){
 const notHeadersOnly=!headersOnly;
 return withPageReadPhase('today.model.read',async()=>{
  const current=sql`source.source_seq=source.built_seq
   AND source.built_tenant_seq=tenant.tenant_seq AND source.built_day=${today}::date
   AND source.projector_version=${TODAY_PROJECTOR_VERSION}
   AND (source.kind<>${modelInputs.order.kind} OR source.listed AND orders.version=source.source_version)`;
  const rows=await tx.execute<TodayModelSourceRow>(sql`SELECT source.kind,source.source_id AS "sourceId",source.status,source.listed,
   source.source_seq::text AS "sourceSeq",source.built_seq::text AS "builtSeq",tenant.tenant_seq::text AS "tenantSeq",source.built_tenant_seq::text AS "builtTenantSeq",
   source.built_tenant_seq IS DISTINCT FROM tenant.tenant_seq AS "tenantChanged",
   source.source_version AS "sourceVersion",orders.version AS "currentVersion",${current} AS current,(${current} AND source.status='OK') AS fresh,
   CASE WHEN ${notHeadersOnly} AND ${current} AND source.status IN ('OK','SOURCE_INCOMPLETE') THEN source.payload ELSE NULL END AS payload,source.error_code AS "errorCode",source.built_at::text AS "builtAt",
   ${todaySourceNeedsRebuild(today)} AS "needsRebuild"
   FROM private.today_tenant_v1 tenant JOIN private.today_source_v1 source ON source.tenant_id=tenant.tenant_id
   LEFT JOIN public.orders orders ON source.kind=${modelInputs.order.kind} AND orders.tenant_id=source.tenant_id AND orders.id=source.source_id
   WHERE tenant.tenant_id=${context.tenantId} AND (source.source_id='*' OR source.kind=${modelInputs.order.kind} AND source.listed)
   ORDER BY source.kind,source.source_id`);
  if(!rows.some(row=>row.builtAt!==null))return {code:'EMPTY' as const,rows:[] as TodayModelSourceRow[],needsRebuild:true};
  const listKinds=new Set(rows.filter(row=>row.sourceId==='*').map(row=>row.kind));
  return {code:'OK' as const,rows:[...rows],needsRebuild:rows.some(row=>row.needsRebuild)
   ||todayDashboardListKinds.some(kind=>!listKinds.has(kind))};
 },result=>({rows:result.rows.length,fresh:result.rows.filter(row=>row.fresh===true).length,stale:result.rows.filter(row=>row.fresh!==true).length}));
}

/** Opaque read revision only; never used to grant access or acknowledge a command. */
export function todayModelRevision(auth:AuthorizationSnapshot,rows:readonly TodayModelSourceRow[],day:string){
 const access=todaySourceAccess(authorizationReadContext(auth));
 return createHash('sha256').update(JSON.stringify({actor:auth.userId,role:auth.role,areas:[...(auth.areas??[])].sort(),permissions:[...auth.permissions].sort(),day,rows:rows.filter(row=>isVisibleModelInput(auth,access,row.kind)).map(row=>[row.kind,row.sourceId,row.sourceSeq,row.builtSeq,row.tenantSeq,row.builtTenantSeq,row.sourceVersion,row.currentVersion,row.status,row.listed,row.current,row.fresh,row.errorCode,row.builtAt,row.needsRebuild,row.tenantChanged])})).digest('hex');
}
export function todayModelRevisionMap(auth:AuthorizationSnapshot,rows:readonly TodayModelSourceRow[],day:string){
 const complete=todayModelRevision(auth,rows,day);
 // U264 exposes this aggregate to every real login. Its revision therefore
 // follows the aggregate's epoch even when order details are not permitted.
 const week=createHash('sha256').update(JSON.stringify({actor:auth.userId,day,source:rows.filter(row=>row.kind===modelInputs.orders.kind).map(row=>[row.sourceSeq,row.builtSeq,row.tenantSeq,row.builtTenantSeq,row.status])})).digest('hex');
 return {week,counts:complete,notices:complete};
}
export type TodayModelReadPorts={
 liveComplaints:()=>Promise<TodayDashboardSources['complaints']>;
 liveFollowups:()=>Promise<TodayDashboardSources['quoteFollowups']>;
 liveCompanyLetter:(auth:AuthorizationSnapshot)=>Promise<TodayDashboardSources['companyLetter']>;
 liveOrderRows:(auth:AuthorizationSnapshot,orderIds:string[])=>Promise<ReturnType<typeof projectTodayOrderSources>>;
 readSettings:(tx:PrivilegedTenantTransaction,auth:AuthorizationSnapshot)=>Promise<{today:TodayReadSettings;page:PageReadSettings|null}>;
 readTerminEinstellungen:TerminEinstellungenLeser;
 messages:(auth:AuthorizationSnapshot,value:unknown)=>TodayDashboardSources['graph'];
 tagQuellen:TodayTagQuellenPorts;
 taskCalendar:(auth:AuthorizationSnapshot,value:unknown)=>NonNullable<TodayDashboardSources['taskRead']>;
 complaints:(auth:AuthorizationSnapshot,value:unknown)=>TodayDashboardSources['complaints'];
 followups:(auth:AuthorizationSnapshot,value:unknown)=>TodayDashboardSources['quoteFollowups'];
 quotes:(auth:AuthorizationSnapshot,value:unknown,readAt:Date)=>Pick<TodayDashboardSources,'quoteList'|'quoteReads'>;
};
export const modelRecord=(value:unknown):Record<string,unknown>|null=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;

const tagQuelleUnbekannt:TagQuellenLesestand={code:'SOURCE_INCOMPLETE'};
async function readLiveTodayTagQuellen(auth:AuthorizationSnapshot,jetzt:Date,ports:TodayTagQuellenPorts):Promise<TodayTagQuellen>{
 const read=(phase:string,port:TodayTagQuellePort)=>withPageReadPhase(phase,()=>port.live(auth,jetzt)).catch(()=>tagQuelleUnbekannt);
 const [aufgaben,taktAusfall]=await Promise.all([
  read(modelInputs.tasks.phase,ports.aufgaben),read(modelInputs.takt_ausfall.phase,ports.taktAusfall),
 ]);
 return {aufgaben,taktAusfall};
}

/** One transaction owns settings, qualified model rows and the same live actor
 * kernels. Module masks are bound by the App, never by a second domain reader. */
export async function readTodaySourcesFromModel(auth:AuthorizationSnapshot,ports:TodayModelReadPorts,readAt=new Date(),deferLive=false,recentlyCommitted?:ReadonlySet<string>){
 const calendar=readTodayCalendar(readAt),access=todaySourceAccess(authorizationReadContext(auth));
 return withPrivilegedTenantTransaction(auth,async tx=>{
  const settings=await ports.readSettings(tx,auth);
  if(settings.page!==null)configurePageReadBudget(settings.page.queryTimeoutMs);
  if(settings.today.todayReadSource==='live')return {code:'LIVE' as const,settings,tagQuellenPorts:ports.tagQuellen};
  const model=await withTenantSavepoint(tx,nested=>readTodayModelInTransaction(nested,auth,calendar.today));
  if(model.code==='EMPTY')return {code:'EMPTY' as const,settings,tagQuellenPorts:ports.tagQuellen};
  // A command-invalidated row is never an authoritative snapshot, even when
  // its previous build had status OK. The full read uses its live port.
  const mustReadLive=(kind:DashboardInput,id='*')=>{const row=model.rows.find(source=>source.kind===modelInputs[kind].kind&&source.sourceId===id);return row?.current!==true||row.status==='SOURCE_INCOMPLETE';};
  let deferredReads=false;
  const live=async<T>(kind:DashboardListInput,known:T,read:()=>Promise<T>,unqualified=false):Promise<T>=>{
   if(!unqualified&&!mustReadLive(kind))return known;
   if(deferLive&&kind!=='orders'&&kind!=='messages'){deferredReads=true;return known;}
   try{return await withPageReadPhase(modelInputs[kind].phase,read);}
   catch{console.error('[TODAY_MODEL_LIVE_FAILED]',{kind,code:'SOURCE_INCOMPLETE'});return known;}
  };
  const value=(kind:DashboardListInput)=>{const row=model.rows.find(source=>source.kind===modelInputs[kind].kind&&source.sourceId==='*');return row?.current===true?row.payload:null;};
  const project=<T>(kind:DashboardListInput,unknown:T,work:(payload:unknown)=>T):T=>{
   const payload=value(kind);if(payload===null)return unknown;
   try{return work(payload);}catch{console.error('[TODAY_MODEL_SOURCE_INVALID]',{kind,code:'SOURCE_INCOMPLETE'});return unknown;}
  };
  const readTag=(kind:'tasks'|'takt_ausfall',port:TodayTagQuellePort)=>{
   const stored=project<TagQuellenLesestand>(kind,tagQuelleUnbekannt,payload=>port.ausModell(auth,payload));
   return live(kind,stored,()=>port.live(auth,readAt),stored.code!=='OK');
  };
  const tagTasks=readTag('tasks',ports.tagQuellen.aufgaben);
  const tagOutages=readTag('takt_ausfall',ports.tagQuellen.taktAusfall);
  const unknownTasks:NonNullable<TodayDashboardSources['taskRead']>={code:'SOURCE_INCOMPLETE',rows:[],missingTaskIds:[]};
  const taskCalendar=access.messages?live('tasks',project('tasks',unknownTasks,payload=>ports.taskCalendar(auth,payload)),()=>getIntakeTaskAction({calendar:true})):null;
  const storedOrders=value('orders');
  const cachedOperationalSource:TodayDashboardSources['orderSource']=Array.isArray(storedOrders)&&storedOrders.every(row=>modelRecord(row)&&typeof row.id==='string'&&Number.isSafeInteger(row.version))?{code:'OK',data:storedOrders as Extract<TodayDashboardSources['orderSource'],{code:'OK'}>['data']}:{code:'SOURCE_INCOMPLETE'};
  const needsOrderTerms = cachedOperationalSource.code !== 'OK' || cachedOperationalSource.data.some(order => !Object.hasOwn(order, 'terminStand'));
  const operationalRead=hasAnyAuthorizationArea(auth)?live<TodayDashboardSources['orderSource']>('orders',cachedOperationalSource,async()=>({code:'OK',data:await getOperationalOrders(auth,{purpose:'today',heute:calendar.today},ports.readTerminEinstellungen)}),needsOrderTerms):cachedOperationalSource;
  const unknownGraph:TodayDashboardSources['graph']={code:'SOURCE_INCOMPLETE',message:PAGE_READ_COPY.sourceIncomplete};
 const cachedGraph=access.messages?project<TodayDashboardSources['graph']>('messages',unknownGraph,payload=>ports.messages(auth,payload)):unknownGraph;
 const graphRead=access.messages?live<TodayDashboardSources['graph']>('messages',cachedGraph,()=>getIntakeMessagesAction({purpose:'tag',jetzt:readAt}),cachedGraph.code==='OK'&&cachedGraph.tagFakten?.code!=='OK'):{code:'FORBIDDEN' as const,message:''};
  const unknownMoney=unknownTodayMoneySupport();
  const cachedMoney=maskTodayMoneySupport(auth,project<Parameters<typeof maskTodayMoneySupport>[1]>('money',unknownMoney,payload=>{
   const row=modelRecord(payload);if(!row||!Array.isArray(row.supportMissing)||!Array.isArray(row.invoices)||!Array.isArray(row.prepayments)||!Array.isArray(row.collections)
    ||!modelRecord(row.invoiceSource)||!modelRecord(row.prepaymentSource)||!modelRecord(row.collectionSource)||!modelRecord(row.invoiceMailSource))throw Error('TODAY_MODEL_MONEY_INVALID');
   return row as unknown as Parameters<typeof maskTodayMoneySupport>[1];
  }));
  const moneyRows=cachedMoney.invoiceSource;
  const canReadCustomerId=hasAuthorizationArea(auth,'kunden');
  const needsInvoiceDetails=access.money&&(moneyRows.code!=='OK'||projectTodayInvoiceMoney(moneyRows,calendar).code!=='OK'||
   moneyRows.data.some(invoice=>(access.invoiceMail&&typeof invoice.original_present!=='boolean')||
    (canReadCustomerId&&typeof invoice.customer_id!=='string')));
  const moneyRead=access.money||access.invoiceMail?live('money',cachedMoney,()=>readTodayMoneySupport(auth,calendar.today),needsInvoiceDetails):cachedMoney;
  const unknownComplaints:TodayDashboardSources['complaints']={code:'SOURCE_INCOMPLETE',message:'TODAY_COMPLAINT_SOURCE'};
  const complaintsRead=access.complaints?live<TodayDashboardSources['complaints']>('complaints',project<TodayDashboardSources['complaints']>('complaints',unknownComplaints,payload=>ports.complaints(auth,payload)),ports.liveComplaints):{code:'OK' as const,complaints:[]};
  const unknownFollowups:TodayDashboardSources['quoteFollowups']={code:'SOURCE_INCOMPLETE',message:'TODAY_QUOTE_FOLLOWUP_SOURCE'};
  const followupRead=access.messages?live<TodayDashboardSources['quoteFollowups']>('quote_followups',project<TodayDashboardSources['quoteFollowups']>('quote_followups',unknownFollowups,payload=>ports.followups(auth,payload)),ports.liveFollowups):{code:'OK' as const,tasks:[]};
  const unknownQuotes:Pick<TodayDashboardSources,'quoteList'|'quoteReads'>={quoteList:{code:'SOURCE_INCOMPLETE'},quoteReads:[]};
  const quotesRead=access.messages?live<Pick<TodayDashboardSources,'quoteList'|'quoteReads'>>('quotes',project('quotes',unknownQuotes,payload=>ports.quotes(auth,payload,readAt)),()=>readTodayQuoteSources(true,readAt)):{quoteList:{code:'OK' as const,quotes:[]},quoteReads:[]};
  const company=modelRecord(value('company')),companyData=modelRecord(company?.company);
  const cachedCompanyLetter:TodayDashboardSources['companyLetter']=!access.company?{code:'FORBIDDEN'}
   :company?.code==='OK'&&typeof companyData?.companyName==='string'?{code:'OK',companyName:companyData.companyName}
   :company?.code==='VALIDATION_ERROR'?{code:'OK'}:{code:'SOURCE_INCOMPLETE'};
  const companyRead=access.company?live<TodayDashboardSources['companyLetter']>('company',cachedCompanyLetter,()=>ports.liveCompanyLetter(auth)):cachedCompanyLetter;
  // Resolve independent inputs within the existing request budget before joining their versions.
  const [operationalSource,graph,money,complaints,quoteFollowups,{quoteList,quoteReads},companyLetter,aufgaben,taktAusfall,taskRead]=await Promise.all([
   operationalRead,graphRead,moneyRead,complaintsRead,followupRead,quotesRead,companyRead,tagTasks,tagOutages,taskCalendar,
  ]);
  const orderSource:TodayDashboardSources['orderSource']=access.orders?operationalSource:{code:'OK',data:[]};
  const orders=orderSource.code==='OK'?orderSource.data:[];
  const rawRows:Parameters<typeof projectTodayOrderSources>[1]=orders.map(order=>{
   const row=model.rows.find(source=>source.kind===modelInputs.order.kind&&source.sourceId===order.id),payload=modelRecord(row?.payload),result=modelRecord(payload?.result),data=modelRecord(result?.data),card=modelRecord(data?.card);
   if(row?.fresh===true&&result?.code==='OK'&&card?.id===order.id&&card?.version===order.version&&Array.isArray(data?.records)&&Array.isArray(card?.items))return {orderId:order.id,result:result as unknown as Extract<Parameters<typeof projectTodayOrderSources>[1][number]['result'],{code:'OK'}>};
   return {orderId:order.id,result:{code:'UNAVAILABLE',message:PAGE_READ_COPY.sourceIncomplete}};
  });
  let batch:TodayDashboardSources['batch']=access.orders?{code:'OK',data:{rows:projectTodayOrderSources(auth,rawRows)}}:null;
  const staleOrderIds=rawRows.filter(row=>row.result.code!=='OK').map(row=>row.orderId);
  const liveOrderIds=deferLive?staleOrderIds.filter(id=>recentlyCommitted?.has(id)):staleOrderIds;
  if(liveOrderIds.length<staleOrderIds.length)deferredReads=true;
  const [liveBatch,person,delegation,responsibilitySource]=await Promise.all([
   liveOrderIds.length?withPageReadPhase('today.batch',()=>ports.liveOrderRows(auth,liveOrderIds)):null,
   readTodayPersonalSupportInTransaction(tx,auth,calendar.today),readTodayDelegationSupportInTransaction(tx,auth,access),
   readTodayResponsibilitiesInTransaction(tx,auth,todayResponsibilityIds(auth,orders,money,complaints,calendar.today)),
  ]);
  if(liveBatch&&batch?.code==='OK'){
   const liveRows=new Map(liveBatch.map(row=>[row.orderId,row]));
   batch={code:'OK',data:{rows:batch.data.rows.map(row=>liveRows.get(row.orderId)??row)}};
  }
  const support={...money,...person,...delegation,supportMissing:[...money.supportMissing,...person.supportMissing,...delegation.supportMissing]};
  let versions:Array<{id:string;version:number}>|null=model.rows.flatMap(row=>row.kind===modelInputs.order.kind&&row.currentVersion!==null?[{id:row.sourceId,version:row.currentVersion}]:[]);
  if(liveOrderIds.length){
   try{const current=await readTodayOrderVersionsInTransaction(tx,auth.tenantId,liveOrderIds);
    versions=[...versions.filter(row=>!liveOrderIds.includes(row.id)),...current];
   }catch{versions=null;}
  }
  const modelStaleOrderIds=staleOrderIds.filter(id=>batch?.code!=='OK'||
   batch.data.rows.find(row=>row.orderId===id)?.result.code!=='OK');
  const sources:TodayDashboardSources={calendar,access,orderSource,graph,support,complaints,quoteFollowups,companyLetter,batch,versions,quoteList,quoteReads,taskRead,responsibilitySource,modelStaleOrderIds,tagQuellen:{aufgaben,taktAusfall}};
  const relevant=(kind:string)=>isVisibleModelInput(auth,access,kind);
  const preparedAt=deferLive?model.rows.reduce((latest,row)=>{
   if(!row.fresh||row.payload===null||!row.builtAt||!relevant(row.kind))return latest;
   const builtAt=Date.parse(row.builtAt);
   return builtAt>latest&&builtAt<=readAt.getTime()?builtAt:latest;
  },0):0;
  return {code:'OK' as const,sources,operationalSource,settings,sourceRevision:todayModelRevision(auth,model.rows,calendar.today),sourceRevisions:todayModelRevisionMap(auth,model.rows,calendar.today),needsRebuild:model.needsRebuild,
   deferredReads,preparedAt:preparedAt?new Date(preparedAt).toISOString():null,
   pending:deferredReads||model.needsRebuild||model.rows.some(row=>relevant(row.kind)&&row.fresh!==true&&(deferLive||row.status!=='SOURCE_INCOMPLETE')),
   incomplete:modelStaleOrderIds.length>0||access.money&&projectTodayInvoiceMoney(money.invoiceSource,calendar).code!=='OK'||
    model.rows.some(row=>relevant(row.kind)&&row.status==='SOURCE_INCOMPLETE')};
 });
}
