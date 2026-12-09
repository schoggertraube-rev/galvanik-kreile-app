"use server";
// E-C: Today model is composed at the existing Today/Orders Action seam.
import 'server-only';
import {headers} from 'next/headers';
import type {QuoteReadback} from '@/modules/quotes/public';
import {hasAnyAuthorizationArea,hasAuthorizationArea} from '@/lib/server/authorization';
import type {TodayModelReadPorts,TodayDashboardSources} from '@/lib/server/todayDashboard';
import type {OfficeHomeModel} from '@/components/home/OfficeHomeClient';
import {PAGE_READ_COPY} from '@/ui/situationCatalog';

/** The App binds the existing module projectors. No writer, session identity,
 * business lookup, second permission policy or replacement source is created. */
async function todayModelPorts():Promise<TodayModelReadPorts>{
 const {getComplaints}=await import('@/app/actions/complaints.actions');
 const {getQuoteFollowupsForTodayAction}=await import('@/app/actions/quotes.actions');
 const {readModelPageSettingsInTransaction}=await import('@/modules/fundament/server-public');
 const {projectIntakeMessageSources}=await import('@/modules/eingang/server-public');
 const {liesAufgabenFuerTag,projiziereAufgabenFuerTag,projectTaskCalendarSources,projectQuoteFollowupSources}=await import('@/modules/tasks/server-public');
 const {liesTaktAusfallZeilen,projiziereTaktAusfallZeilen}=await import('@/modules/takt/server-public');
 const {maskComplaintReadResult}=await import('@/modules/complaints/server-public');
 const {quoteOperationContext}=await import('@/lib/server/quoteAuthorization');
 const {quoteV45Capabilities,readV45QuoteRule,v45QuoteFacts}=await import('@/lib/server/v45QuoteRead');
 const {modelRecord}=await import('@/lib/server/todayDashboard');
 return {
 liveComplaints:getComplaints,
 liveFollowups:getQuoteFollowupsForTodayAction,
 liveCompanyLetter:readAuthorizedCompanyLetter,
 liveOrderRows:readAuthorizedTodayOrderRows,
 readSettings:readModelPageSettingsInTransaction,
  readTerminEinstellungen:readBetriebsruheInTransaction,
 messages:(auth,value)=>{
  const source=modelRecord(value);if(!source)throw Error('TODAY_MODEL_MESSAGES_INVALID');
  if(source.code!=='OK'){
   if(typeof source.message!=='string')throw Error('TODAY_MODEL_MESSAGE_FAILURE_INVALID');
  }else if(!Array.isArray(source.messages)||!Array.isArray(source.captures)||!source.messages.every(row=>modelRecord(row)&&typeof row.id==='string'&&Number.isSafeInteger(row.version)))throw Error('TODAY_MODEL_MESSAGE_ROWS_INVALID');
  return projectIntakeMessageSources(auth,source as unknown as Parameters<typeof projectIntakeMessageSources>[1]);
 },
 tagQuellen:{
  aufgaben:{live:auth=>liesAufgabenFuerTag(auth),ausModell:projiziereAufgabenFuerTag},
  taktAusfall:{live:(auth,jetzt)=>liesTaktAusfallZeilen(auth,jetzt),ausModell:projiziereTaktAusfallZeilen},
 },
 taskCalendar:(auth,value)=>{
  const record=modelRecord(value);
  const source=modelRecord(record?.kalender)??record;
  if(!source||!['OK','SOURCE_INCOMPLETE'].includes(String(source.code))||!Array.isArray(source.rows)||!Array.isArray(source.missingTaskIds)
   ||!source.rows.every(row=>modelRecord(row)&&modelRecord(row.task)&&typeof row.task.id==='string'&&modelRecord(row.reference)))throw Error('TODAY_MODEL_TASKS_INVALID');
  return projectTaskCalendarSources(auth,source as unknown as Parameters<typeof projectTaskCalendarSources>[1]);
 },
 complaints:(auth,value)=>{
  const source=modelRecord(value);if(!source)throw Error('TODAY_MODEL_COMPLAINTS_INVALID');
  if(source.code==='OK'&&(!Array.isArray(source.complaints)||!source.complaints.every(row=>modelRecord(row)&&typeof row.id==='string')))throw Error('TODAY_MODEL_COMPLAINT_ROWS_INVALID');
  if(source.code!=='OK'&&typeof source.message!=='string')throw Error('TODAY_MODEL_COMPLAINT_FAILURE_INVALID');
  return maskComplaintReadResult(auth,source as unknown as Parameters<typeof maskComplaintReadResult>[1]);
 },
 followups:(auth,value)=>{
  if(!Array.isArray(value)||!value.every(row=>modelRecord(row)&&typeof row.id==='string'&&typeof row.title==='string'&&typeof row.quoteId==='string'&&typeof row.quoteNumber==='string'&&typeof row.customerName==='string'))throw Error('TODAY_MODEL_FOLLOWUPS_INVALID');
  return {code:'OK',tasks:projectQuoteFollowupSources(auth,value as Parameters<typeof projectQuoteFollowupSources>[1])};
 },
 quotes:(auth,value,readAt)=>{
  const source=modelRecord(value),list=modelRecord(source?.list);
  if(!source||!list||list.code!=='OK'||!Array.isArray(list.quotes)||!Array.isArray(source.cards))throw Error('TODAY_MODEL_QUOTES_INVALID');
  if(!quoteOperationContext(auth).capabilities.canReadQuote)throw Error('TODAY_MODEL_QUOTE_ACCESS_UNAVAILABLE');
  const quoteList=source.list as TodayDashboardSources['quoteList'];
  const cards=source.cards;
  const quoteReads:TodayDashboardSources['quoteReads']=list.quotes.map(candidate=>{
   const ref=modelRecord(candidate);if(!ref||typeof ref.quoteId!=='string'||!Number.isSafeInteger(ref.version))throw Error('TODAY_MODEL_QUOTE_REFERENCE_INVALID');
   const saved=modelRecord(cards.find(row=>modelRecord(row)&&row.quoteId===ref.quoteId)),read=modelRecord(saved?.read),quote=modelRecord(read?.quote);
   if(read?.code!=='OK'||quote?.quoteId!==ref.quoteId||quote?.version!==ref.version||!modelRecord(quote.lifecycle)||!Array.isArray(quote.positions))return {quoteId:ref.quoteId,read:null};
   const raw=quote as unknown as QuoteReadback;
   return {quoteId:raw.quoteId,version:raw.version,read:readV45QuoteRule(auth,raw,quoteV45Capabilities(auth)),facts:v45QuoteFacts(raw,readAt),validUntil:raw.validUntil,followupAt:raw.lifecycle?.followupAt??null};
  });
  return {quoteList,quoteReads};
 },
};}

// Only this request may prioritize an order it just committed in a deferred read.
const committedOrdersByRequest=new WeakMap<Awaited<ReturnType<typeof headers>>,Set<string>>();

async function readModelTodayHome(auth:AuthorizationSnapshot,readAt=new Date(),deferLive=false){
 const {readTodaySourcesFromModel,readTodayDashboardDetails}=await import('@/lib/server/todayDashboard');
 const {readWorkMinutes}=await import('@/modules/werkstatt/server-public');
 const recentlyCommitted=deferLive?committedOrdersByRequest.get(await headers()):undefined;
 const result=await readTodaySourcesFromModel(auth,await todayModelPorts(),readAt,deferLive,recentlyCommitted);
 if(result.code!=='OK')return result;
 const dashboard=await withPageReadPhase('today.model.compose',()=>readTodayDashboardDetails(auth,result.sources,readWorkMinutes),value=>({rows:value.items.length,missing:value.orderActions?.missingOrderIds.length??0}));
 return {...result,dashboard};
}

export type TodayModelReader=typeof readModelTodayHome;
/** Current-cookie read only. No caller-supplied actor, source callback or union
 * snapshot is accepted or serialized by this public Action. */
export async function readOfficeHomeModelAction(input?:{deferLive?:boolean}):Promise<OfficeHomeModel>{
 if(input!==undefined&&(!input||typeof input!=='object'||Object.keys(input).some(key=>key!=='deferLive')||input.deferLive!==undefined&&typeof input.deferLive!=='boolean'))return {kind:'error',message:PAGE_READ_COPY.sourceIncomplete};
 const current=await resolveAuthorization();
 if(!current.ok)return {kind:'denied',message:PAGE_READ_COPY.sourceIncomplete};
 if(!hasAnyAuthorizationArea(current.data))return {kind:'no_areas'};
 const {loadOfficeHome}=await import('@/lib/server/officeHomeRead');
 const {readWorkMinutes}=await import('@/modules/werkstatt/server-public');
 return loadOfficeHome(current.data,input?.deferLive===true,{readModel:readModelTodayHome,readTerminEinstellungen:readBetriebsruheInTransaction,readWorkMinutes});
}

/** Cheap conditional read: the same settings/qualification SQL, no JSON payload,
 * actor follow-up reads or dashboard composition when nothing has changed. */
export async function readTodayHomeRevision(){
 const current=await resolveAuthorization();if(!current.ok||!hasAnyAuthorizationArea(current.data))return null;
 const auth=current.data;
 const {readTodayModelInTransaction,todayModelRevision,todayModelRevisionMap}=await import('@/lib/server/todayDashboard');
 const ports=await todayModelPorts();
 const {withPrivilegedTenantTransaction}=await import('@/lib/server/privilegedDb');
 const {readTodayCalendar}=await import('@/lib/today/todayDashboardPolicy');
 return withPrivilegedTenantTransaction(auth,async tx=>{
  const settings=await ports.readSettings(tx,auth);
  if(settings.today.todayReadSource==='live')return null;
  const day=readTodayCalendar(new Date()).today,model=await readTodayModelInTransaction(tx,auth,day,true);
  if(model.code!=='OK')return null;
  return {revision:todayModelRevision(auth,model.rows,day),revisions:todayModelRevisionMap(auth,model.rows,day),needsRebuild:model.needsRebuild};
 });
}

export async function readTodayHomePart(part:import('@/components/home/OfficeHomeClient').TodayHomePart):Promise<import('@/components/home/OfficeHomeClient').TodayHomePartResult>{
 if(!['week','notices','counts'].includes(part))throw Error('TODAY_REGION_INVALID');
 try{
 const current=await resolveAuthorization();if(!current.ok||!hasAnyAuthorizationArea(current.data))return {code:'SOURCE_INCOMPLETE',part};
 const auth=current.data;
 if(part==='week'){
  const {readProductionWeek}=await import('@/lib/server/productionSnapshotPort');
  const result=await readProductionWeek(auth);
  return result.code==='OK'?{code:'OK',part,data:result.data}:{code:'SOURCE_INCOMPLETE',part};
 }
 const {loadOfficeHome,todayHomePartFromModel}=await import('@/lib/server/officeHomeRead');
 const {readWorkMinutes}=await import('@/modules/werkstatt/server-public');
 const model=await loadOfficeHome(auth,false,{readModel:readModelTodayHome,readTerminEinstellungen:readBetriebsruheInTransaction,readWorkMinutes});
 return todayHomePartFromModel(model,part);
 }catch{console.error('[TODAY_REGION_SOURCE_FAILED]',{part,code:'SOURCE_INCOMPLETE'});return {code:'SOURCE_INCOMPLETE',part};}
}


import {withPageReadBudget,hasPageReadBudget,configurePageReadBudget,withPageReadPhase,logPageReadPhase} from '@/db/readBudget';
import {DEFAULT_PAGE_READ_SETTINGS} from '@/db/readBudget';
import {observeAction,subjectForAction} from '@/modules/logging/server-public';
import {readLoggingSettings,readPageReadSettings,readCompanyLetterSettings,readBetriebsruheInTransaction} from '@/modules/fundament/server-public';
import {canTransportInvoiceDocument} from '@/lib/server/authorization';
import {canReadOrderPaymentCredit} from '@/lib/server/paymentSummaryRead';
import {readCacheLoginScope} from '@/lib/server/authBootstrap';
import { resolveOperationalReadAuthorization, type OrderResponse } from '@/lib/server/ordersListRead';

async function readAuthorizedCompanyLetter(auth:AuthorizationSnapshot){
 if(!canTransportInvoiceDocument(auth))return {code:'FORBIDDEN' as const};
 const company=await withPageReadPhase('action.company',()=>readCompanyLetterSettings({tenantId:auth.tenantId,actorId:auth.userId,canRead:true}));
 return {code:'OK' as const,...(company.code==='OK'?{companyName:company.company.companyName}:{})};
}

function readAuthorizedPageReadSettings(auth: AuthorizationSnapshot) {
  return withPageReadPhase("action.settings", () => readPageReadSettings(auth));
}

/** Existing settings read; invoice transport may also request its sender name. */
export async function readPageReadSettingsAction(input?:{includeCompanyName:true}){
 if(input!==undefined&&(!input||Object.keys(input).join(',')!=='includeCompanyName'||input.includeCompanyName!==true))return {code:'SOURCE_INCOMPLETE' as const};
 const authorization=await resolveAuthorization();
 if(!authorization.ok)return {code:'FORBIDDEN' as const};
 try{
  const settings=await readAuthorizedPageReadSettings(authorization.data);
  const company=input?.includeCompanyName?await readAuthorizedCompanyLetter(authorization.data):null;
  return {code:'OK' as const,settings,...(company?.code==='OK'&&company.companyName!==undefined?{companyName:company.companyName}:{})};
 }
 catch{return {code:'SOURCE_INCOMPLETE' as const};}
}

export async function getProductionWeekAction(input?:{onDate?:string;includePositions?:boolean}){
 return observeAction('getProductionWeekAction',subjectForAction('getProductionWeekAction',input),async()=>{
 noStore();
 const authorization=await resolveAuthorization();
 if(!authorization.ok)return {code:authorization.reason==='AUTHORIZATION_UNAVAILABLE'?'UNAVAILABLE' as const:'UNAUTHENTICATED' as const};
 if(input!==undefined&&(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>key!=='onDate'&&key!=='includePositions')||input.onDate!==undefined&&typeof input.onDate!=='string'||input.includePositions!==undefined&&typeof input.includePositions!=='boolean'))return {code:'VALIDATION_ERROR' as const};
 const {readProductionWeek}=await import('@/lib/server/productionSnapshotPort');
 return readProductionWeek(authorization.data,input?.onDate,input?.includePositions);

 },readLoggingSettings);
}

import { revalidatePath, unstable_noStore as noStore } from "next/cache";
import type { ActionResult } from "@/lib/server/authHelper";
import {
  resolveAuthorization,
  type AuthorizationSnapshot,
} from "@/lib/server/authorization";
import type { OperationalOrder } from "@/lib/types/operationalOrder";
import type { WarendurchlaufActionResult } from "@/app/warendurchlauf/actions";
import {
  transitionWareneingangToGalvanik,
  correctGalvanikToWareneingang,
  recordOrderLabelPrint,
  type OrderStationCommandInput,
  type OrderStationCommandResult,
  type OrderStationCorrectionCommandInput,
  type OrderStationCorrectionCommandResult,
  type OrderLabelPrintCommandInput,
  type OrderLabelPrintCommandResult,
} from "@/lib/server/commands/orderStationCommand";
import type {
  ConfigureExtraWorkCatalogInput,
  ConfigureExtraWorkCatalogResult,
  SetExtraWorkHourlyRateInput,
  SetExtraWorkHourlyRateResult,
} from "@/lib/server/commands/extraWorkAdminCommand";
import type {
  ChangeOrderItemExtraWorkInput,
  ChangeOrderItemExtraWorkResult,
  RecordPhoneExtraWorkApprovalInput,
  RecordPhoneExtraWorkApprovalResult,
} from "@/lib/server/commands/orderExtraWorkCommand";
import type {
  FreezeOrderInput,
  FreezeOrderResult,
} from "@/lib/server/commands/orderFreezeCommand";
import type {
  ReopenFrozenOrderInput,
  ReopenFrozenOrderResult,
} from "@/lib/server/commands/orderFreezeCorrectionCommand";
import type {
  AssignOrderTaskInput,
  HandBackOrderTaskInput,
  OrderTaskAssignmentResult,
} from "@/lib/server/commands/orderTaskAssignmentCommand";
import type {
  ChangeOrderPromisedDueDateInput,
  ChangeOrderPromisedDueDateResult,
} from "@/lib/server/commands/orderPromiseCommand";
import type {
  ChangeOrderContentInput,
  OrderContentResult,
  SetOrderItemFinishedInput,
} from "@/lib/server/commands/orderContentCommand";
import type {
  ExtraWorkMasterData,
  LiveOrderCard,
  OrderCardReadResult,
} from "@/lib/server/orderCardRead";
import type { EvidenceReadRecord } from "@/lib/server/evidenceRead";

export async function getOrderPickupNoticeAction(input:unknown){const {readOrderPickupNotice}=await import("@/lib/server/commands/orderContentCommand");return readOrderPickupNotice(input);}
export async function changeOrderPickupNoticeAction(input:unknown){
 return observeAction('changeOrderPickupNoticeAction',subjectForAction('changeOrderPickupNoticeAction',input),async()=>{
 const [{changeOrderPickupNotice},{readIntakeHandoverMail,recordIntakeHandoverEffect,recordIntakeTaskEffect},{readCustomerProfile,updateCustomerInTransaction},{createOrderHandoverTask}]=await Promise.all([import('@/lib/server/commands/orderContentCommand'),import('@/modules/eingang/server-public'),import('@/modules/customers/server-public'),import('@/modules/tasks/server-public')]);
 const result=await changeOrderPickupNotice(input,{readMail:readIntakeHandoverMail,recordEffect:recordIntakeHandoverEffect,readCustomer:readCustomerProfile,updateDefault:(tx,auth,request)=>updateCustomerInTransaction(tx,{tenantId:auth.tenantId,userId:auth.userId,capabilities:{canCreateCustomer:false,canEditCustomer:auth.permissions.includes('perm_data_customers'),canManageMoney:auth.areas?.includes('zahlungen')===true}},{customerId:request.customerId,clientEventId:request.clientEventId,handoverPreference:request.mode}),createTask:(tx,auth,request,effect)=>createOrderHandoverTask(tx,auth,request,{effect:async(writeTx,actor,task)=>{if(request.manualEventId)return recordIntakeTaskEffect(writeTx,actor,task,readCustomerProfile);if(!effect)throw Error('HANDOVER_TASK_EFFECT_MISSING');return effect(task.taskId);}},undefined,request.manualEventId)});
 if(result.code==='OK'){revalidatePath('/');revalidatePath('/orders/[orderId]','page');revalidatePath('/nachrichten');}
 return result;

 },readLoggingSettings);
}

export type OrderRegisterFilter = "ALL" | "ORDER" | "QUOTE";

export type OrderRegisterEntry = {
  kind: "ORDER" | "QUOTE";
  id: string;
  reference: string;
  customerId: string;
  customerName: string;
  title: string;
  dueDate: string;
  status: string;
  changedAt: string | null;
};

export async function transitionWareneingangToGalvanikAction(
  input: OrderStationCommandInput,
): Promise<OrderStationCommandResult> {
 return observeAction('transitionWareneingangToGalvanikAction',subjectForAction('transitionWareneingangToGalvanikAction',input),async()=>{
  return transitionWareneingangToGalvanik(input);

 },readLoggingSettings);
}

/** D-F12-004: reversal (galvanik -> wareneingang/angenommen) with a mandatory reason. */
export async function correctGalvanikToWareneingangAction(
  input: OrderStationCorrectionCommandInput,
): Promise<OrderStationCorrectionCommandResult> {
 return observeAction('correctGalvanikToWareneingangAction',subjectForAction('correctGalvanikToWareneingangAction',input),async()=>{
  return correctGalvanikToWareneingang(input);

 },readLoggingSettings);
}

/** Records the existing order timeline event after the browser print dialog closed. */
export async function recordOrderLabelPrintAction(
  input: OrderLabelPrintCommandInput,
): Promise<OrderLabelPrintCommandResult> {
 return observeAction('recordOrderLabelPrintAction',subjectForAction('recordOrderLabelPrintAction',input),async()=>{
  return recordOrderLabelPrint(input);

 },readLoggingSettings);
}

export async function changeOrderItemExtraWorkAction(
  input: ChangeOrderItemExtraWorkInput,
): Promise<ChangeOrderItemExtraWorkResult> {
 return observeAction('changeOrderItemExtraWorkAction',subjectForAction('changeOrderItemExtraWorkAction',input),async()=>{
  const { changeOrderItemExtraWork } = await import(
    "@/lib/server/commands/orderExtraWorkCommand"
  );
  return changeOrderItemExtraWork(input);

 },readLoggingSettings);
}

export async function recordPhoneExtraWorkApprovalAction(
  input: RecordPhoneExtraWorkApprovalInput,
): Promise<RecordPhoneExtraWorkApprovalResult> {
  return observeAction("recordPhoneExtraWorkApprovalAction", subjectForAction("recordPhoneExtraWorkApprovalAction", input), async () => {
    const { recordPhoneExtraWorkApproval } = await import("@/lib/server/commands/orderExtraWorkCommand");
    return recordPhoneExtraWorkApproval(input);
  }, readLoggingSettings);
}

export async function freezeOrderAction(input: FreezeOrderInput): Promise<FreezeOrderResult> {
 return observeAction('freezeOrderAction',subjectForAction('freezeOrderAction',input),async()=>{
  const [{ freezeOrder }, { leseTeilmeldungsstaende }] = await Promise.all([
    import("@/lib/server/commands/orderFreezeCommand"), import("@/modules/orders/server-public"),
  ]);
  return freezeOrder(input, leseTeilmeldungsstaende);

 },readLoggingSettings);
}

export async function reopenFrozenOrderAction(
  input: ReopenFrozenOrderInput,
): Promise<ReopenFrozenOrderResult> {
 return observeAction('reopenFrozenOrderAction',subjectForAction('reopenFrozenOrderAction',input),async()=>{
  const [{ reopenFrozenOrder }, { leseTeilmeldungsstaende }] = await Promise.all([
    import("@/lib/server/commands/orderFreezeCorrectionCommand"), import("@/modules/orders/server-public"),
  ]);
  return reopenFrozenOrder(input, leseTeilmeldungsstaende);

 },readLoggingSettings);
}

export async function assignOrderTaskAction(
  input: AssignOrderTaskInput,
): Promise<OrderTaskAssignmentResult> {
 return observeAction('assignOrderTaskAction',subjectForAction('assignOrderTaskAction',input),async()=>{
  const { assignOrderTask } = await import(
    "@/lib/server/commands/orderTaskAssignmentCommand"
  );
  return assignOrderTask(input);

 },readLoggingSettings);
}

export async function handBackOrderTaskAction(
  input: HandBackOrderTaskInput,
): Promise<OrderTaskAssignmentResult> {
 return observeAction('handBackOrderTaskAction',subjectForAction('handBackOrderTaskAction',input),async()=>{
  const { handBackOrderTask } = await import(
    "@/lib/server/commands/orderTaskAssignmentCommand"
  );
  return handBackOrderTask(input);

 },readLoggingSettings);
}

export async function changeOrderPromisedDueDateAction(
  input: ChangeOrderPromisedDueDateInput,
): Promise<ChangeOrderPromisedDueDateResult> {
 return observeAction('changeOrderPromisedDueDateAction',subjectForAction('changeOrderPromisedDueDateAction',input),async()=>{
  const { changeOrderPromisedDueDate } = await import(
    "@/lib/server/commands/orderPromiseCommand"
  );
  const request=await headers();
  const result=await changeOrderPromisedDueDate(input, readBetriebsruheInTransaction);
  if(result.code==='OK'&&!result.replayed){
   const committed=committedOrdersByRequest.get(request)??new Set<string>();
   committed.add(result.receipt.orderId);
   committedOrdersByRequest.set(request,committed);
  }
  return result;

 },readLoggingSettings);
}

export async function changeOrderContentAction(
  input: ChangeOrderContentInput,
): Promise<OrderContentResult> {
 return observeAction('changeOrderContentAction',subjectForAction('changeOrderContentAction',input),async()=>{
  const { changeOrderContent } = await import("@/lib/server/commands/orderContentCommand");
  const {readCustomerProfile}=await import('@/modules/customers/server-public');
  return changeOrderContent(input,readCustomerProfile);

 },readLoggingSettings);
}

async function productionPricingComposition(mitTeilmeldung = false) {
  const [{createProductionPricingRetryTask,settleProductionPricingRetryTasks},{recordIntakeTaskEffect},{readCustomerProfile}]=await Promise.all([import('@/modules/tasks/server-public'),import('@/modules/eingang/server-public'),import('@/modules/customers/server-public')]);
  const effect:import('@/modules/tasks/server-public').TaskEffects=(tx,auth,value)=>recordIntakeTaskEffect(tx,auth,value,readCustomerProfile);
  const ports: NonNullable<Parameters<typeof import("@/lib/server/commands/orderContentCommand").setOrderItemFinished>[1]> = {
    failed: async (tx, auth, id) => { await createProductionPricingRetryTask(tx, auth, id, { effect }); },
    settled: async (tx, auth, eventId) => { await settleProductionPricingRetryTasks(tx, auth, eventId, { effect }); },
  };
  if (mitTeilmeldung) {
    const [orders, ausschussPorts] = await Promise.all([
      import("@/modules/orders/server-public"), ausschussBuchungsPorts(),
    ]);
    ports.teilmeldung = {
      readStand: orders.leseTeilmeldungsPosition,
      sperrendeRechnung: ausschussPorts.sperrendeRechnung,
      appendAusschuss: (tx, auth, eingabe) => orders.meldeAusschuss(auth, eingabe, ausschussPorts, { tx }),
    };
  }
  return ports;
}

export async function setOrderItemFinishedAction(
  input: SetOrderItemFinishedInput,
): Promise<OrderContentResult> {
 return observeAction('setOrderItemFinishedAction',subjectForAction('setOrderItemFinishedAction',input),async()=>{
  const { setOrderItemFinished } = await import("@/lib/server/commands/orderContentCommand");
  return setOrderItemFinished(input, await productionPricingComposition(Boolean(input?.teilmeldung || input?.teilmeldungKorrektur)));

 },readLoggingSettings);
}

export async function starteBuendelLaufAction(input: Parameters<typeof import("@/modules/orders/server-public").starteLauf>[1]) {
  return observeAction("starteBuendelLaufAction", subjectForAction("starteBuendelLaufAction", input), async () => {
    const auth = await resolveAuthorization();
    if (!auth.ok) return { code: "UNAUTHENTICATED" as const, message: auth.message };
    const { starteLauf } = await import("@/modules/orders/server-public");
    return starteLauf(auth.data, input);
  }, readLoggingSettings);
}

async function ausschussBuchungsPorts(): Promise<Parameters<typeof import("@/modules/orders/server-public").meldeAusschuss>[2]> {
  const [invoices, tasks, settings, intake, customers, copy] = await Promise.all([
    import("@/lib/server/commands/immutableInvoiceCommand"), import("@/modules/tasks/server-public"),
    import("@/modules/fundament/server-public"), import("@/modules/eingang/server-public"),
    import("@/modules/customers/server-public"), import("@/ui/ordersCopy"),
  ]);
  return {
    sperrendeRechnung: invoices.readOrderScrapInvoiceNumberInTransaction,
    aktualisiereAnliegen: async (tx, actor, { auftragId, vollstaendig }) => {
      await tasks.synchronizeFullScrapTask(tx, actor, { orderId: auftragId, vollstaendig, titel: copy.ORDER_SCRAP_COPY.task }, {
        readChargeScrap: settings.readAusschussBerechnenInTransaction,
        effect: (writeTx, taskActor, request) => intake.recordIntakeTaskEffect(writeTx, taskActor, request, customers.readCustomerProfile),
      });
    },
  };
}

export async function meldeAusschussAction(input: Parameters<typeof import("@/modules/orders/server-public").meldeAusschuss>[1]) {
  return observeAction("meldeAusschussAction", subjectForAction("meldeAusschussAction", input), async () => {
    const auth = await resolveAuthorization();
    if (!auth.ok) return { code: "UNAUTHENTICATED" as const, message: auth.message };
    const [orders, ports] = await Promise.all([import("@/modules/orders/server-public"), ausschussBuchungsPorts()]);
    return orders.meldeAusschuss(auth.data, input, ports);
  }, readLoggingSettings);
}

export async function bookWorkTimeAction(input: unknown) {
  return observeAction("bookWorkTimeAction", subjectForAction("bookWorkTimeAction", input), async () => {
    const auth = await resolveAuthorization();
    if (!auth.ok) return { code: "UNAUTHENTICATED" as const, message: auth.message };
    const [{ hatArbeitszeitAuftragInTransaction }, { bookWorkTime }, settings, { readQuoteCurrentRate }] = await Promise.all([
      import("@/modules/orders/server-public"), import("@/modules/werkstatt/server-public"),
      import("@/modules/fundament/server-public"), import("@/lib/server/quoteJournalPort"),
    ]);
    return bookWorkTime(auth.data, input, {
      auftrag: hatArbeitszeitAuftragInTransaction,
      station: settings.readWerkstattZeitstationInTransaction,
      personensatz: settings.readWerkstattKostensatzInTransaction,
      standardsatz: readQuoteCurrentRate,
    });
  }, readLoggingSettings);
}

export async function beendeBuendelLaufAction(input: Parameters<typeof import("@/modules/orders/server-public").beendeLauf>[1]) {
  return observeAction("beendeBuendelLaufAction", subjectForAction("beendeBuendelLaufAction", input), async () => {
    const auth = await resolveAuthorization();
    if (!auth.ok) return { code: "UNAUTHENTICATED" as const, message: auth.message };
    const [{ beendeLauf }, { bookLaufZeit, verteileLaufMinuten }, settings, { setOrderItemFinishedInTransaction }, pricing, { readQuoteCurrentRate }] = await Promise.all([
      import("@/modules/orders/server-public"), import("@/modules/werkstatt/server-public"),
      import("@/modules/fundament/server-public"), import("@/lib/server/commands/orderContentCommand"),
      productionPricingComposition(),
      import("@/lib/server/quoteJournalPort"),
    ]);
    return beendeLauf(auth.data, input, {
      verteileMinuten: verteileLaufMinuten,
      zeitBuchen: (tx, login, zeit) => bookLaufZeit(tx, login, zeit, {
        station: settings.readWerkstattZeitstationInTransaction,
        personensatz: settings.readWerkstattKostensatzInTransaction,
        standardsatz: readQuoteCurrentRate,
      }),
      teilFertigMelden: (tx, login, teil) => setOrderItemFinishedInTransaction(tx, login, teil, pricing),
    });
  }, readLoggingSettings);
}

export async function brecheBuendelLaufAbAction(input: Parameters<typeof import("@/modules/orders/server-public").brecheLaufAb>[1]) {
  return observeAction("brecheBuendelLaufAbAction", subjectForAction("brecheBuendelLaufAbAction", input), async () => {
    const auth = await resolveAuthorization();
    if (!auth.ok) return { code: "UNAUTHENTICATED" as const, message: auth.message };
    const { brecheLaufAb } = await import("@/modules/orders/server-public");
    return brecheLaufAb(auth.data, input);
  }, readLoggingSettings);
}

export async function configureExtraWorkCatalogPositionAction(
  input: ConfigureExtraWorkCatalogInput,
): Promise<ConfigureExtraWorkCatalogResult> {
 return observeAction('configureExtraWorkCatalogPositionAction',subjectForAction('configureExtraWorkCatalogPositionAction',input),async()=>{
  const { configureExtraWorkCatalogPosition } = await import(
    "@/lib/server/commands/extraWorkAdminCommand"
  );
  return configureExtraWorkCatalogPosition(input);

 },readLoggingSettings);
}

export async function setExtraWorkHourlyRateAction(
  input: SetExtraWorkHourlyRateInput,
): Promise<SetExtraWorkHourlyRateResult> {
 return observeAction('setExtraWorkHourlyRateAction',subjectForAction('setExtraWorkHourlyRateAction',input),async()=>{
  const { setExtraWorkHourlyRate } = await import(
    "@/lib/server/commands/extraWorkAdminCommand"
  );
  return setExtraWorkHourlyRate(input);

 },readLoggingSettings);
}

type OrderCardActionResult<T> = OrderCardReadResult<T> | {
  code: "UNAUTHENTICATED";
  message: string;
};

async function resolveOrderCardAuthorization(): Promise<
  | { ok: true; data: AuthorizationSnapshot }
  | { ok: false; result: Exclude<OrderCardActionResult<never>,{code:'OK'}> }
> {
  let authorization;
  try {
    authorization = await resolveAuthorization();
  } catch (error) {
    console.error("[ORDER_CARD_AUTHORIZATION_ERROR]", {
      code: "ORDER_CARD_AUTHORIZATION_ERROR", name: error instanceof Error ? error.name : "UnknownError",
    });
    return {
      ok: false,
      result: { code: "UNAVAILABLE", message: "Auftragskarte ist derzeit nicht verfügbar." },
    };
  }
  if (!authorization.ok) {
    return {
      ok: false,
      result: authorization.reason === "AUTHORIZATION_UNAVAILABLE"
        ? { code: "UNAVAILABLE", message: "Auftragskarte ist derzeit nicht verfügbar." }
        : { code: "UNAUTHENTICATED", message: "Sitzung oder Berechtigung ist nicht verfügbar." },
    };
  }
  return { ok: true, data: authorization.data };
}

type TodayOrderReadData={noticeSent?:boolean;photo?:import('@/lib/today/todayDashboardPolicy').TodayOrderScheduleRow['photo'];card:import('@/lib/server/orderCardRead').TodayOrderCard;nextActionRule:ReturnType<typeof import('@/lib/server/v45OrderRead').readV45OrderRule>;handoverConsequences?:Awaited<ReturnType<typeof import('@/lib/server/commands/immutableInvoiceCommand').readInvoiceShippingConsequences>>;pickupAppointment?:Awaited<ReturnType<typeof import('@/lib/server/pickupAppointmentPort').readOrderPickupAppointment>>};
/** Existing order/U2 composition, projected in bulk for Today. The original
 * card/evidence gates run before any financial or transport source. */
export async function getTodayOrderReadAction(input:{orderIds:string[]}):Promise<OrderCardActionResult<{rows:Array<{orderId:string;result:OrderCardReadResult<TodayOrderReadData>}>}>>{
 const inherited=hasPageReadBudget();
 return withPageReadBudget(async()=>{
  const diagnosticStarted=Date.now();
  noStore();
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).join(',')!=='orderIds'||!Array.isArray(input.orderIds))return {code:'VALIDATION_ERROR',message:'Ungültige Auftragskennung.'};
  if(!inherited){const settings=await readPageReadSettingsAction();if(settings.code==='OK')configurePageReadBudget(settings.settings.queryTimeoutMs);}
  const authorization=await withPageReadPhase('action.auth',()=>resolveOrderCardAuthorization());if(!authorization.ok)return authorization.result;
  const auth=authorization.data;
  const rows=await readAuthorizedTodayOrderRows(auth,input.orderIds);
  logPageReadPhase('action.model',diagnosticStarted,{requested:input.orderIds.length,ok:rows.filter(row=>row.result.code==='OK').length,failed:rows.filter(row=>row.result.code!=='OK').length});
  return {code:'OK',data:{rows}};
 },DEFAULT_PAGE_READ_SETTINGS.queryTimeoutMs);
}

async function readAuthorizedTodayOrderRows(auth:AuthorizationSnapshot,orderIds:string[]){
 const {readTodayOrderSources,projectTodayOrderSources}=await import('@/lib/server/todayOrderRead');
 const sources=await readTodayOrderSources(auth,orderIds,await todayOrderSourcePorts());
 return projectTodayOrderSources(auth,sources);
}

export async function getLiveOrderCardAction(input:{orderId:string}):ReturnType<typeof readLiveOrderCardForPage>{
 const inherited=hasPageReadBudget();
 return withPageReadBudget(() => readLiveOrderCardForPage(input, !inherited), DEFAULT_PAGE_READ_SETTINGS.queryTimeoutMs);
}

async function readLiveOrderCardForPage(
  input: { orderId: string },
  configureBudget: boolean,
): Promise<OrderCardActionResult<{ serverReadAt?:string; cacheLoginScope?:string; handoverConsequences?:Awaited<ReturnType<typeof import('@/lib/server/commands/immutableInvoiceCommand').readInvoiceShippingConsequences>>; nextActionRule?:ReturnType<typeof import('@/lib/server/v45OrderRead').readV45OrderRule>; card: LiveOrderCard; evidence: EvidenceReadRecord[]; partPhotos?: ReturnType<typeof import("@/lib/domain/evidenceVisibility").orderPartPhotos>; intakePhotoParts?:readonly string[]|null; customerInformed?:Awaited<ReturnType<typeof import('@/lib/server/orderReleaseRead').readOrderInformed>>; manualShipping?:Awaited<ReturnType<typeof import('@/modules/orders/server-public').readManualShipping>>; printQueue?:Awaited<ReturnType<typeof import('@/modules/orders/server-public').readOrderPrintQueue>>; pickupAppointment?:Awaited<ReturnType<typeof import('@/lib/server/pickupAppointmentPort').readOrderPickupAppointment>>; scrapReports?: import('@/modules/orders/public').OrderCardModel['scrapReports']; teilmeldungsstaende?: import('@/modules/orders/public').OrderCardModel['teilmeldungsstaende']; extraWorkReceipts?: {id:string;version:number;receiptId:string}[] }>> {
  noStore();
  try {
    const authorization = await withPageReadPhase("action.auth", resolveOrderCardAuthorization);
    if (!authorization.ok) return authorization.result;
    if (configureBudget) {
      const settings = await readAuthorizedPageReadSettings(authorization.data).catch(() => undefined);
      if (settings) configurePageReadBudget(settings.queryTimeoutMs);
    }
    const [{ checkLiveOrderCardRead, readLiveOrderCard }, { readOrderEvidenceBatch }, { readOrderInformed }] = await Promise.all([
      import("@/lib/server/orderCardRead"),
      import("@/lib/server/evidenceRead"),
      import("@/lib/server/orderReleaseRead"),
    ]);
    const denied = checkLiveOrderCardRead(authorization.data, input);
    if (denied) return denied;
    const [card, customerInformed] = await Promise.all([
      withPageReadPhase("action.cards", () => readLiveOrderCard(authorization.data, input)),
      withPageReadPhase("action.informed", () => readOrderInformed(authorization.data, input.orderId)),
    ]);
    if (card.code !== "OK") return card;
    // These qualified sources depend on the card identity/version, not on
    // each other. Keep one read budget and preserve every source's own guard.
    const [{readInvoiceShippingConsequences},{readInvoiceVat},fundament,orders,tasks,{readOrderPickupAppointment},{readV45OrderRule},{getPaymentState}]=await Promise.all([
      import('@/lib/server/commands/immutableInvoiceCommand'),import('@/modules/accounting/server-public'),
      import('@/modules/fundament/server-public'),import('@/modules/orders/server-public'),import('@/modules/tasks/server-public'),
      import('@/lib/server/pickupAppointmentPort'),import('@/lib/server/v45OrderRead'),import('@/lib/server/paymentSummaryRead'),
    ]);
    const readCredit=canReadOrderPaymentCredit(authorization.data)?async(tx:import('@/lib/server/privilegedDb').PrivilegedTenantTransaction,tenantId:string,customerId:string)=>{
      const [{readCustomerCreditInTransaction},{readCustomerProfile}]=await Promise.all([import('@/modules/accounting/server-public'),import('@/modules/customers/server-public')]);
      return readCustomerCreditInTransaction(tx,tenantId,customerId,readCustomerProfile);
    }:undefined;
    const terminAnzeigeLesen = withPageReadPhase("cards.fertigtermin", async () => {
      const { dueAt, handoverMode, status } = card.data;
      const [{ zeigeFertigtermin }, { berlinCalendarDay }] = await Promise.all([
        import("@/modules/orders/public"), import("@/lib/domain/workingDays"),
      ]);
      const dueDate = dueAt ? berlinCalendarDay(new Date(dueAt)) : null;
      const gesperrt = status === "blocked";
      const heute = berlinCalendarDay();
      const auftrag = { dueDate, handoverMode };
      if (!dueDate || !handoverMode || gesperrt) return zeigeFertigtermin(auftrag, null, heute, gesperrt);

      const [{ withPrivilegedTenantTransaction }, { leseFertigterminKalender }] = await Promise.all([
        import("@/lib/server/privilegedDb"), import("@/lib/server/orderStationRead"),
      ]);
      const kalender = await withPrivilegedTenantTransaction(authorization.data, tx =>
        leseFertigterminKalender(tx, authorization.data.tenantId, fundament.readBetriebsruheInTransaction));
      return zeigeFertigtermin(auftrag, kalender, heute, gesperrt);
    });
    const mayReadScrap = authorization.data.packageSwitches?.p3_werkstatt === true && hasAuthorizationArea(authorization.data,"auftraege")
      && authorization.data.permissions.includes("perm_op_status");
    const scrapRead = mayReadScrap ? withPageReadPhase("cards.ausschuss", async () => {
      const {withPrivilegedTenantTransaction} = await import("@/lib/server/privilegedDb");
      const rows = await withPrivilegedTenantTransaction(authorization.data, tx=>orders.leseAusschuss(tx,authorization.data.tenantId,[card.data.id],card.data.version));
      return rows.map(row => ({itemId:row.itemId,quantity:Number(row.menge),total:row.gesamt===null?null:Number(row.gesamt)}));
    }).catch(()=>{console.error("[ORDER_CARD_SCRAP_READ_UNAVAILABLE]");return null;}) : undefined;
    const stueckzahlen = mayReadScrap && card.data.items.length ? withPageReadPhase("cards.teilmeldungen", async () => {
      const { withPrivilegedTenantTransaction } = await import("@/lib/server/privilegedDb");
      const staende = await withPrivilegedTenantTransaction(authorization.data, tx =>
        orders.leseTeilmeldungsstaende(tx, authorization.data.tenantId, card.data.id, card.data.version));
      return card.data.items.flatMap(item => {
        const stand = staende.get(item.id);
        return stand ? [{ itemId: item.id, gesamt: stand.gesamtStueckzahl, offen: stand.offen,
          gut: stand.abgeschlossen.gut, rueckgabe: stand.abgeschlossen.rueckgabe,
          meldungen: stand.wirksameBelege.map(({ eventId, erfasstAm, meldung }) => ({
            eventId, erfasstAm, gut: meldung.gut, nacharbeit: meldung.nacharbeit, ausschuss: meldung.ausschuss, rueckgabe: meldung.rueckgabe,
          })),
        }] : [];
      });
    }).catch(() => {
      console.error("[ORDER_CARD_QUANTITY_READ_UNAVAILABLE]");
      return null;
    }) : undefined;
    const extraReceipts = hasAuthorizationArea(authorization.data,"auftraege") && card.data.items.some(item=>item.extraWork.length)
      ? withPageReadPhase("cards.mehrarbeitBelege", async()=>{
          const {withPrivilegedTenantTransaction}=await import("@/lib/server/privilegedDb");
          const contracts=await withPrivilegedTenantTransaction(authorization.data,tx=>orders.leseMehrarbeitBuchungenInTransaction(tx,authorization.data.tenantId,[card.data.id]));
          return (contracts.get(card.data.id)?.positionen??[]).map(row=>({id:row.id,version:row.version,receiptId:row.buchungsId}));
        }).catch(()=>{console.error("[ORDER_EXTRA_WORK_RECEIPT_SOURCE_UNAVAILABLE]");return undefined;}) : undefined;
    const [handoverTask,shippingSettings,handoverConsequences,evidence,actors,manualShipping,printQueue,pickupAppointment,payment,cacheLoginScope,terminAnzeige,scrapReports,teilmeldungsstaende,extraWorkReceipts]=await Promise.all([
      card.data.handoverNotice?.taskId?(async()=>{const {withPrivilegedTenantTransaction}=await import('@/lib/server/privilegedDb');return withPrivilegedTenantTransaction(authorization.data,tx=>tasks.readOrderHandoverTaskState(tx,authorization.data,{orderId:card.data.id,taskId:card.data.handoverNotice!.taskId!}));})():Promise.resolve(undefined),
      card.data.handoverMode==='shipping'?fundament.readShippingSettings({tenantId:authorization.data.tenantId,actorId:authorization.data.userId,canRead:true}):Promise.resolve(undefined),
      withPageReadPhase("action.shipping", () => readInvoiceShippingConsequences(authorization.data,{orderId:card.data.id,expectedVersion:card.data.version,manualHandoverEventId:card.data.handoverNotice?.manualEventId},readInvoiceVat,fundament.readShippingSettingsInTransaction)),
      withPageReadPhase("action.evidence", () => readOrderEvidenceBatch(authorization.data,[input.orderId]).then(results=>results.get(input.orderId))),
      orders.readOrderActors(authorization.data,{orderId:input.orderId,version:card.data.version}),
      card.data.handoverMode==='shipping'?readManualShippingForOrder(authorization.data,input.orderId):Promise.resolve(undefined),
      orders.readOrderPrintQueue(authorization.data,input.orderId),
      readOrderPickupAppointment(authorization.data,input.orderId),
      card.data.station==='fertig'?getPaymentState(authorization.data,input.orderId,readCredit):Promise.resolve(undefined),
      readCacheLoginScope(),
      terminAnzeigeLesen,
      scrapRead,
      stueckzahlen,
      extraReceipts,
    ]);
    if(card.data.handoverNotice?.taskId)card.data.handoverNotice.taskState=handoverTask?.status??'nicht_verfuegbar';
    if(shippingSettings){
      card.data.shippingService=shippingSettings.code==='OK'?shippingSettings.settings.service:null;
      if(shippingSettings.code!=='OK')card.data.shippingServiceError=shippingSettings.message;
    }
    if(!evidence)return {code:'UNAVAILABLE',message:'Nachweise konnten nicht sicher geladen werden.'};
    if(evidence.code!=='OK')return evidence;
    if(customerInformed.code==='OK'&&customerInformed.orderVersion!==card.data.version)return {code:'UNAVAILABLE',message:'Der Auftrag wurde während des Lesens geändert. Lade die Auftragskarte erneut.'};
    return {
      code: "OK",
      data: {
        ...(handoverConsequences ? { handoverConsequences } : {}),
        serverReadAt: new Date().toISOString(),
        cacheLoginScope,
        nextActionRule: readV45OrderRule(authorization.data, card.data, { orderId:input.orderId, value:customerInformed },
          { orderId:input.orderId, records:evidence.data, intakePhotoParts:evidence.intakePhotoParts },
          { shipping:handoverConsequences, payment, shipment:manualShipping }),
        card: { ...card.data, terminAnzeige, ...(actors.code === "OK" ? { actors:actors.actors } : { actorReadError:actors.message }) },
        evidence: evidence.data,
        scrapReports, teilmeldungsstaende, extraWorkReceipts,
        partPhotos: (await import("@/lib/domain/evidenceVisibility")).orderPartPhotos(authorization.data, input.orderId, card.data.items, evidence.data, evidence.intakePhotoFiles),
        intakePhotoParts: evidence.intakePhotoParts,
        customerInformed, printQueue, pickupAppointment,
        ...(manualShipping ? { manualShipping } : {}),
      },
    };
  } catch (error) {
    console.error("[ORDER_CARD_ACTION_ERROR]", {
      orderId: input.orderId,
      code: "ORDER_CARD_ACTION_ERROR", name: error instanceof Error ? error.name : "UnknownError",
    });
    return { code: "UNAVAILABLE", message: "Auftragskarte ist derzeit nicht verfügbar." };
  }
}

async function manualShippingPorts(){
 const [{readCustomerProfile,readCustomerProfiles},{readShippingSettingsInTransaction}]=await Promise.all([import('@/modules/customers/server-public'),import('@/modules/fundament/server-public')]);
 const {readShippingMergeAllocation}=await import('@/lib/server/commands/immutableInvoiceCommand');
 const {readInvoiceVat}=await import('@/modules/accounting/server-public');
 return {readCustomer:readCustomerProfile,readCustomers:readCustomerProfiles,readSettings:readShippingSettingsInTransaction,readAllocation:(tx:import('@/lib/server/privilegedDb').PrivilegedTenantTransaction,tenantId:string,customerId:string,input:Parameters<typeof readShippingMergeAllocation>[3])=>readShippingMergeAllocation(tx,tenantId,customerId,input,readInvoiceVat)};
}
async function todayOrderSourcePorts():Promise<import('@/lib/server/todayOrderRead').TodayOrderReadPorts>{
 const [{readInvoiceVat},{readShippingSettingsInTransaction}]=await Promise.all([import('@/modules/accounting/server-public'),import('@/modules/fundament/server-public')]);
 return {readVat:readInvoiceVat,readSettings:readShippingSettingsInTransaction,
  readCredit:async(tx,tenantId,customerId)=>{
   const [{readCustomerCreditInTransaction},{readCustomerProfile}]=await Promise.all([import('@/modules/accounting/server-public'),import('@/modules/customers/server-public')]);
   return readCustomerCreditInTransaction(tx,tenantId,customerId,readCustomerProfile);
  },
  readShipments:async(auth,ids,readSettings)=>{
   const {readManualShippingBatch}=await import('@/modules/orders/server-public');
   return readManualShippingBatch(auth,ids,{...await manualShippingPorts(),readSettings});
  },
 };
}


export async function markOrderInformedByPhoneAction(input:{orderId:string;expectedVersion:number;clientEventId:string}){
 return observeAction('markOrderInformedByPhoneAction',subjectForAction('markOrderInformedByPhoneAction',input),async()=>{
 const auth=await resolveOrderCardAuthorization();if(!auth.ok)return auth.result;
 const {markOrderInformedByPhone}=await import('@/lib/server/orderReleaseRead');
 const result=await markOrderInformedByPhone(auth.data,input);
 if(result.code==='OK'){revalidatePath('/warendurchlauf');revalidatePath('/orders');}
 return result;

 },readLoggingSettings);
}
export async function setOrderPickupAppointmentAction(input:unknown){
 return observeAction('setOrderPickupAppointmentAction',subjectForAction('setOrderPickupAppointmentAction',input),async()=>{
 const auth=await resolveOrderCardAuthorization();if(!auth.ok)return auth.result;
 const {setOrderPickupAppointment,readAppointmentPostalContext}=await import('@/lib/server/pickupAppointmentPort');
 const [{finishDispatchCallsForAppointment},{completeOrderCallbackTask},{recordIntakeTaskEffect},{readCustomerProfile}]=await Promise.all([import('@/lib/server/dispatchCallPort'),import('@/modules/tasks/server-public'),import('@/modules/eingang/server-public'),import('@/modules/customers/server-public')]);
 const [{finishPostalTasksForAppointment},{finishFinalTasksForAppointment},{completeStorageTaskForAppointment,restrictCollectionTaskForAppointment,createOrderHandoverTask}]=await Promise.all([import('@/lib/server/storagePostalPort'),import('@/lib/server/storageFinalStagePort'),import('@/modules/tasks/server-public')]);
 const {readShippingSettingsInTransaction}=await import('@/modules/fundament/server-public');
 const result=await setOrderPickupAppointment(auth.data,input,async(tx,receipt)=>{
  const effects={effect:(writeTx:import('@/lib/server/privilegedDb').PrivilegedTenantTransaction,actor:AuthorizationSnapshot,effect:import('@/modules/tasks/server-public').TaskEffectRequest)=>recordIntakeTaskEffect(writeTx,actor,effect,readCustomerProfile)};
  await finishDispatchCallsForAppointment(tx,auth.data,receipt,(taskId,note)=>completeOrderCallbackTask(tx,auth.data,taskId,note,effects),taskId=>restrictCollectionTaskForAppointment(tx,auth.data,{taskId,appointmentEventId:receipt.eventId},effects));
  const close=(taskId:string,note:string)=>completeStorageTaskForAppointment(tx,auth.data,{taskId,note,appointmentEventId:receipt.eventId},effects);
  const postalContext=await readAppointmentPostalContext(tx,auth.data,receipt.eventId);
  if(postalContext.sourceTaskId){
  const settings=await readShippingSettingsInTransaction(tx,auth.data.tenantId);if(!settings)throw Error('PICKUP_POSTAL_SETTINGS_UNAVAILABLE');
  await finishPostalTasksForAppointment(tx,auth.data,receipt,close,{
   settingsUpdatedAt:settings.updatedAt,
   customerCurrent:async(writeTx,snapshot)=>{const {customerCountryLabel}=await import('@/modules/customers/public');const customer=await readCustomerProfile(writeTx,auth.data.tenantId,postalContext.customerId,true),r=snapshot.recipient;return !!customer&&customer.name===r.name&&[customer.street,customer.houseNumber].filter(Boolean).join(' ')===r.street&&customer.zipCode===r.zip&&customer.city===r.city&&customerCountryLabel(customer.country)===r.country;},
   createTask:(writeTx,value)=>createOrderHandoverTask(writeTx,auth.data,value,effects,postalContext.sourceTaskId?{taskId:postalContext.sourceTaskId,appointmentEventId:receipt.eventId}:undefined)
  });
  }
  await finishFinalTasksForAppointment(tx,auth.data,receipt,close,taskId=>restrictCollectionTaskForAppointment(tx,auth.data,{taskId,appointmentEventId:receipt.eventId},effects));
 });
 if(result.code==='OK'){revalidatePath('/warendurchlauf');revalidatePath('/orders');}
 return result;

 },readLoggingSettings);
}
async function readManualShippingForOrder(auth:AuthorizationSnapshot,orderId:unknown){
 const {readManualShipping}=await import('@/modules/orders/server-public');
 return readManualShipping(auth,orderId,await manualShippingPorts());
}
export async function getManualShippingAction(input:{orderId:string}){
 return observeAction('getManualShippingAction',subjectForAction('getManualShippingAction',input),async()=>{
 const auth=await resolveOrderCardAuthorization();if(!auth.ok)return auth.result;
 return readManualShippingForOrder(auth.data,input?.orderId);

 },readLoggingSettings);
}
export async function saveManualTrackingAction(input:unknown){
 return observeAction('saveManualTrackingAction',subjectForAction('saveManualTrackingAction',input),async()=>{
 const auth=await resolveOrderCardAuthorization();if(!auth.ok)return auth.result;
 const {saveManualTracking}=await import('@/modules/orders/server-public');
 const result=await saveManualTracking(auth.data,input,await manualShippingPorts());
 if(result.code==='OK'){revalidatePath('/warendurchlauf');revalidatePath('/orders');}
 return result;

 },readLoggingSettings);
}

export async function getExtraWorkMasterDataAction(): Promise<OrderCardActionResult<ExtraWorkMasterData>> {
  noStore();
  try {
    const authorization = await resolveOrderCardAuthorization();
    if (!authorization.ok) return authorization.result;
    const { readExtraWorkMasterData } = await import("@/lib/server/orderCardRead");
    return readExtraWorkMasterData(authorization.data);
  } catch (error) {
    console.error("[ORDER_CARD_EXTRA_WORK_ACTION_ERROR]", {
      code: "ORDER_CARD_EXTRA_WORK_ACTION_ERROR", name: error instanceof Error ? error.name : "UnknownError",
    });
    return { code: "UNAVAILABLE", message: "Mehrarbeitsstammdaten sind derzeit nicht verfügbar." };
  }
}

export async function getOrderWorkshopToolsAction(input: { orderId: string; itemIds: string[]; station: string }) {
  noStore();
  const authorization = await resolveOrderCardAuthorization();
  if (!authorization.ok) return authorization.result;
  if (!input || typeof input.orderId !== "string" || !input.orderId.trim() || typeof input.station !== "string" || !input.station.trim()
    || !Array.isArray(input.itemIds) || input.itemIds.some(id => typeof id !== "string" || !id.trim())) {
    return { code: "VALIDATION_ERROR" as const, message: "Auftrag oder Positionen sind ungültig." };
  }
  try {
    const [{ azErinnerungZumAuftrag, leseArbeitszeitZumAuftrag }, { readWerkstattMehrarbeitInTransaction, readWerkstattZeitstationInTransaction }, { withPrivilegedTenantTransaction }] = await Promise.all([
      import("@/modules/werkstatt/server-public"),
      import("@/modules/fundament/server-public"),
      import("@/lib/server/privilegedDb"),
    ]);
    const [arbeitszeit, az, werkstatt] = await Promise.all([
      leseArbeitszeitZumAuftrag(authorization.data, input.orderId, input.itemIds),
      azErinnerungZumAuftrag(authorization.data, [input.orderId]),
      withPrivilegedTenantTransaction(authorization.data, async tx => ({
        grenzen: await readWerkstattMehrarbeitInTransaction(tx, authorization.data.tenantId),
        zeitwahl: await readWerkstattZeitstationInTransaction(tx, authorization.data.tenantId, input.station),
      })),
    ]);
    return { code: "OK" as const, data: { arbeitszeit, azErinnerung: az.get(input.orderId) ?? null, ...werkstatt } };
  } catch {
    return { code: "UNAVAILABLE" as const, message: "Werkstattdaten sind derzeit nicht verfügbar." };
  }
}

export async function getOrderFrozenReceiptAction(input: {
  orderId: string;
  clientEventId: string;
}) {
  noStore();
  const authorization = await resolveOrderCardAuthorization();
  if (!authorization.ok) return authorization.result;
  const { readOrderFrozenReceipt } = await import("@/lib/server/orderFreezeRead");
  return readOrderFrozenReceipt(authorization.data, input);
}

export async function getOrderFreezeCorrectionReceiptAction(input: {
  orderId: string;
  clientEventId: string;
}) {
  noStore();
  const authorization = await resolveOrderCardAuthorization();
  if (!authorization.ok) return authorization.result;
  const { readOrderFreezeCorrectionReceipt } = await import(
    "@/lib/server/orderFreezeCorrectionRead"
  );
  return readOrderFreezeCorrectionReceipt(authorization.data, input);
}

export async function getOrderTaskAssignmentReceiptAction(input: {
  orderId: string;
  clientEventId: string;
}) {
  noStore();
  const authorization = await resolveOrderCardAuthorization();
  if (!authorization.ok) return authorization.result;
  const { readOrderTaskAssignmentReceipt } = await import(
    "@/lib/server/orderTaskAssignmentRead"
  );
  return readOrderTaskAssignmentReceipt(authorization.data, input);
}

export async function getOrderItemExtraWorkReceiptAction(input: {
  orderId: string;
  clientEventId: string;
}) {
  noStore();
  const authorization = await resolveOrderCardAuthorization();
  if (!authorization.ok) return authorization.result;
  const { readOrderItemExtraWorkReceipt } = await import(
    "@/lib/server/extraWorkReceiptRead"
  );
  return readOrderItemExtraWorkReceipt(authorization.data, input);
}

export async function getExtraWorkCatalogReceiptAction(input: {
  positionId: string;
  clientEventId: string;
}) {
  noStore();
  const authorization = await resolveOrderCardAuthorization();
  if (!authorization.ok) return authorization.result;
  const { readExtraWorkCatalogReceipt } = await import(
    "@/lib/server/extraWorkReceiptRead"
  );
  return readExtraWorkCatalogReceipt(authorization.data, input);
}

export async function getExtraWorkRateReceiptAction(input: {
  rateId: string;
  clientEventId: string;
}) {
  noStore();
  const authorization = await resolveOrderCardAuthorization();
  if (!authorization.ok) return authorization.result;
  const { readExtraWorkRateReceipt } = await import(
    "@/lib/server/extraWorkReceiptRead"
  );
  return readExtraWorkRateReceipt(authorization.data, input);
}

type FixedStationOrdersRead =
  | (Extract<WarendurchlaufActionResult<OperationalOrder[]>, { ok: true }> & {
    werkstatt?: {
      freigabebedarf: { auftragIds: string[]; unvollstaendig: boolean } | null | undefined;
    };
  })
  | Extract<WarendurchlaufActionResult<OperationalOrder[]>, { ok: false }>;

async function leseFreigabebedarf(auth: AuthorizationSnapshot, auftraege: OperationalOrder[]) {
  if (!auftraege.length || auth.packageSwitches?.p3_werkstatt !== true || !auth.permissions.includes("perm_view_prices")
    || !hasAuthorizationArea(auth, "auftraege") || !hasAuthorizationArea(auth, "preise")) return undefined;
  try {
    const [{ readTodayOrderCards }, { mehrarbeitStand },
      { readWerkstattMehrarbeitInTransaction }, { withPrivilegedTenantTransaction }] = await Promise.all([
        import("@/lib/server/orderCardRead"), import("@/modules/orders/server-public"),
        import("@/modules/fundament/server-public"), import("@/lib/server/privilegedDb"),
      ]);
    const karten = await readTodayOrderCards(auth, auftraege.map(auftrag => auftrag.id), { mehrarbeitsbasis: true });
    const nettoJeAuftrag = new Map<string, number>();
    let unvollstaendig = false;
    for (const auftrag of auftraege) {
      const karte = karten.get(auftrag.id);
      if (karte?.code === "OK" && karte.data.version === auftrag.version && karte.data.mehrarbeitsbasisCent != null) {
        nettoJeAuftrag.set(auftrag.id, karte.data.mehrarbeitsbasisCent);
      } else unvollstaendig = true;
    }
    return await withPrivilegedTenantTransaction(auth, async tx => {
      const staende = await mehrarbeitStand(tx, auth, nettoJeAuftrag, readWerkstattMehrarbeitInTransaction);
      return {
        auftragIds: staende ? [...staende].filter(([, stand]) => stand.ueberStopp && stand.ueberSpielraum).map(([id]) => id) : [],
        unvollstaendig: unvollstaendig || !staende,
      };
    });
  } catch {
    return null;
  }
}

export async function getFixedStationOrdersAction(
  station: "angenommen" | "galvanik", mitWerkstattBedienstand?: true,
): Promise<FixedStationOrdersRead> {
  return observeAction<FixedStationOrdersRead>("getFixedStationOrdersAction", subjectForAction("getFixedStationOrdersAction", { station }), async () => {
    if (station !== "angenommen" && station !== "galvanik") {
      return { ok: false, error: "NOT_AVAILABLE", message: "NOT_AVAILABLE: Generische Stationslisten sind nicht verfügbar." };
    }
    noStore();
    let authorization;
    try {
      authorization = await resolveAuthorization();
    } catch {
      return { ok: false, error: "UNAVAILABLE", message: "Berechtigungen sind derzeit nicht verfügbar." };
    }

    if (!authorization.ok) {
      if (authorization.reason === "AUTHORIZATION_UNAVAILABLE") {
        return { ok: false, error: "UNAVAILABLE", message: "Berechtigungen sind derzeit nicht verfügbar." };
      }
      return { ok: false, error: "AUTH_ERROR", message: "Sitzung oder Berechtigung ist nicht verfügbar." };
    }

    if (!authorization.data.permissions.includes("perm_view_leitstand")) {
      return { ok: false, error: "FORBIDDEN", message: "Stationsliste ist nicht erlaubt." };
    }

    try {
      const { readTenantStationOrders } = await import("@/lib/server/orderStationRead");
      const orders = await readTenantStationOrders(authorization.data, station, readBetriebsruheInTransaction);
      if (station !== "galvanik" || mitWerkstattBedienstand !== true) return { ok: true, data: orders };
      const freigabebedarf = await leseFreigabebedarf(authorization.data, orders.filter(auftrag => auftrag.station === "galvanik"));
      return { ok: true, data: orders, werkstatt: { freigabebedarf } };
    } catch {
      return { ok: false, error: "QUERY_ERROR", message: "Stationsliste konnte nicht sicher geladen werden." };
    }
  }, readLoggingSettings);
}

export async function getOrdersDb(): Promise<ActionResult<OrderResponse[]> & {serverReadAt?:string;cacheLoginScope?:string}> {
 return observeAction('getOrdersDb',subjectForAction('getOrdersDb',undefined),async()=>{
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
    const finished=orders.some(order=>order.station==='fertig')?await withPageReadPhase('orders.list.dispatch',async()=>{
     const [{readFinishedDispatchQueue},{readShippingSettings}]=await Promise.all([import('@/modules/orders/server-public'),import('@/modules/fundament/server-public')]);
     const settings=await readShippingSettings({tenantId:authorization.data.tenantId,actorId:authorization.data.userId,canRead:true});
     if(settings.code==='UNAVAILABLE')return {code:'UNAVAILABLE' as const};
     const [{readCustomerProfiles},{withPrivilegedTenantTransaction}]=await Promise.all([import('@/modules/customers/server-public'),import('@/lib/server/privilegedDb')]);
     const customerIds=[...new Set(orders.filter(order=>order.station==='fertig').map(order=>order.customerId))];
     let profiles:Awaited<ReturnType<typeof readCustomerProfiles>>|null=null;
     try{profiles=await withPrivilegedTenantTransaction(authorization.data,tx=>readCustomerProfiles(tx,authorization.data.tenantId,customerIds));}
     catch(error){console.error('[DISPATCH_CUSTOMER_MAIL_READ_FAILED]',error instanceof Error?error.name:'UnknownError');}
     return readFinishedDispatchQueue(authorization.data,orders,settings.code==='OK'?settings.settings.dispatchPolicy??null:null,{
      readHasMail:async id=>{const customer=profiles?.get(id);if(!customer)throw Error('DISPATCH_CUSTOMER_NOT_FOUND');return !!customer.email?.trim();},
      readBilledWork:async(tx,tenantId,orderIds)=>{
       const [{leseBerechneteMehrarbeitInTransaction},{readInvoiceVat}]=await Promise.all([
        import('@/lib/server/commands/immutableInvoiceCommand'),import('@/modules/accounting/server-public'),
       ]);
       return leseBerechneteMehrarbeitInTransaction(tx,tenantId,orderIds,readInvoiceVat);
      },
     });
    }):{code:'OK' as const,rows:[]};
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

 },readLoggingSettings);
}

export async function readDelayedWorkOrdersAction() {
  return observeAction('readDelayedWorkOrdersAction', subjectForAction('readDelayedWorkOrdersAction', undefined), async () => {
    noStore();
    const { readAuthorizedArea } = await import('@/lib/server/authHelper');
    const authorization = await readAuthorizedArea('buchhaltung');
    if (!authorization.ok) return authorization;
    const { tenantId } = authorization.data;
    const mayReadCustomerName = hasAuthorizationArea(authorization.data, 'kunden');
    const [{ withPrivilegedTenantTransaction }, { leseFertigterminKalender }, { fertigtermin }, { berlinCalendarDay }, { sql }] = await Promise.all([
      import('@/lib/server/privilegedDb'), import('@/lib/server/orderStationRead'), import('@/modules/orders/public'),
      import('@/lib/domain/workingDays'), import('drizzle-orm'),
    ]);
    const today = berlinCalendarDay();
    const data = await withPrivilegedTenantTransaction(authorization.data, async tx => {
      const calendar = await leseFertigterminKalender(tx, tenantId, readBetriebsruheInTransaction);
      const rows = await tx.execute<{
        id: string; order_number: string; title: string | null; customer_id: string; customers: { name: string | null } | null;
        station: string | null; due_date: string; completed_date: null; status: string | null;
        handover_mode: Parameters<typeof fertigtermin>[0]['handoverMode'];
      }>(sql`
        SELECT orders.id, orders.order_number, orders.title, orders.customer_id, orders.station,
          orders.due_date::date::text AS due_date, orders.completed_date, orders.status, orders.handover_mode,
          CASE WHEN customer.id IS NOT NULL THEN jsonb_build_object('name', customer.name) END AS customers
        FROM public.orders orders
        LEFT JOIN public.customers customer ON ${mayReadCustomerName}
          AND customer.tenant_id = orders.tenant_id AND customer.id = orders.customer_id
        WHERE orders.tenant_id = ${tenantId} AND orders.due_date IS NOT NULL
          AND orders.completed_date IS NULL AND orders.status IS DISTINCT FROM 'storniert'
      `);
      const delayed = rows.flatMap(order => {
        const term = fertigtermin({ dueDate: order.due_date, handoverMode: order.handover_mode }, calendar, today);
        return term?.stufe === 'ueberfaellig' && term.fertigtermin ? [{ order, fertigAm: term.fertigtermin }] : [];
      });
      delayed.sort((a, b) => a.fertigAm.localeCompare(b.fertigAm) || a.order.id.localeCompare(b.order.id));
      return { today, count: delayed.length, orders: delayed.slice(0, 10) };
    });
    return { ok: true as const, data };
  }, readLoggingSettings);
}

/**
 * F3 register read: one tenant-bound source for the order list and its KV
 * filter. The UI can select either aggregate without joining client results or
 * resolving authorization twice.
 */
export async function getOrderRegisterDb(
  input: { filter: OrderRegisterFilter } = { filter: "ALL" },
): Promise<ActionResult<OrderRegisterEntry[]>> {
  noStore();
  if (
    !input
    || typeof input !== "object"
    || Object.keys(input).length !== 1
    || !["ALL", "ORDER", "QUOTE"].includes(input.filter)
  ) {
    return {
      ok: false,
      error: "VALIDATION_ERROR",
      message: "Auftragsfilter ist ungültig.",
    };
  }

  const authorization = await resolveOperationalReadAuthorization();
  if (!authorization.ok) return authorization;

  try {
    const readOrders = input.filter !== "QUOTE";
    const readQuotes = input.filter !== "ORDER";
    const [orderRows, quoteResult] = await Promise.all([
      readOrders
        ? import("@/lib/server/operationalOrders").then(({ getOperationalOrders }) => getOperationalOrders(authorization.data,undefined,readBetriebsruheInTransaction))
        : Promise.resolve([]),
      readQuotes
        ? import("@/modules/quotes/server-public").then(({ listOpenQuotesCommand }) => listOpenQuotesCommand({
          tenantId: authorization.data.tenantId,
          userId: authorization.data.userId,
          capabilities: {
            canCreateQuote: false,
            canReadQuote: true,
            canUpdateQuote: false,
            canConvertQuote: false,
          },
        }))
        : Promise.resolve({ code: "OK" as const, quotes: [] }),
    ]);

    if (quoteResult.code !== "OK") {
      return {
        ok: false,
        error: quoteResult.code === "FORBIDDEN" ? "FORBIDDEN" : "DB_ERROR",
        message: "Aufträge und KVs konnten nicht gemeinsam sicher geladen werden.",
      };
    }

    const entries: OrderRegisterEntry[] = [
      ...orderRows.map((order) => ({
        kind: "ORDER" as const,
        id: order.id,
        reference: order.orderNumber,
        customerId: order.customerId,
        customerName: order.customerName ?? "",
        title: order.title,
        dueDate: order.dueDate,
        status: order.status,
        changedAt: order.serverChangedAt ?? null,
      })),
      ...quoteResult.quotes.map((quote) => ({
        kind: "QUOTE" as const,
        id: quote.quoteId,
        reference: quote.quoteNumber,
        customerId: quote.customerId,
        customerName: quote.customerDisplayName,
        title: quote.positions[0]?.name ?? quote.quoteNumber,
        dueDate: quote.dueDate,
        status: quote.status,
        changedAt: quote.updatedAt,
      })),
    ];

    entries.sort((left, right) => {
      const timeOrder = (right.changedAt ?? "").localeCompare(left.changedAt ?? "");
      return timeOrder || left.reference.localeCompare(right.reference, "de");
    });
    return { ok: true, data: entries };
  } catch (error: unknown) {
    console.error("[ORDER_REGISTER_READ_ERROR]", error);
    return {
      ok: false,
      error: "DB_ERROR",
      message: "Aufträge und KVs konnten nicht gemeinsam sicher geladen werden.",
    };
  }
}

/** Tenant-bound count from the same versioned operational read port. */
export async function getOrderCountDb(): Promise<ActionResult<{ count: number }>> {
  noStore();
  const authorization = await resolveOperationalReadAuthorization();
  if (!authorization.ok) return authorization;

  try {
    const { getOperationalOrderCount } = await import("@/lib/server/operationalOrders");
    const count = await getOperationalOrderCount(authorization.data);
    return { ok: true, data: { count } };
  } catch (error: unknown) {
    console.error("[ORDER_COUNT_ERROR]", error);
    return {
      ok: false,
      error: "DB_ERROR",
      message: "Auftragsanzahl konnte nicht sicher geladen werden.",
    };
  }
}
