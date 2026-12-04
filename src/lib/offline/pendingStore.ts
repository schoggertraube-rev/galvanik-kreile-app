
import {reportProtocolClientError} from '@/modules/logging/public';
import {OFFLINE_CLOCK_TOLERANCE_MS} from '@/lib/domain/offlineOriginal';
import type {CustomerListResponse} from '@/lib/server/customersListRead';
import type {getCustomerSummaryAction} from '@/app/actions/customers.actions';
import type {ActionResult} from '@/lib/server/authHelper';
import {canonicalJson} from '@/lib/domain/canonicalJson';
import {istOrderItemTeilmeldung,istOrderItemTeilmeldungKorrektur} from '@/lib/orderPositionContract';
import {isWorkshopRejectionReceipt,type WorkshopRejectionReceipt} from './workshopRejectionContract';
import {hasCacheScopeMarker,readCacheScopeMarker} from './cacheScopeMarker';
import type {IntakeFileContext,IntakeOriginalTakeover} from '@/modules/eingang/public';
import type {getLiveOrderCardAction,setOrderItemFinishedAction,changeOrderItemExtraWorkAction} from '@/app/actions/orders.actions';
import type {OrderResponse} from '@/lib/server/ordersListRead';
import type {readQuoteAction} from '@/app/actions/quotes.actions';
import type {cancelInvoiceAction} from '@/app/actions/invoices.actions';
import type {sendCustomerMailAction} from '@/app/actions/communications.actions';
import {isCreateInvoiceInput,isCancelInvoiceInput} from '@/lib/domain/invoiceIntentContract';
import {isManualHandoverInput,isManualHandoverCommandReceipt,type ManualHandoverInput} from '@/lib/domain/orderHandoverContract';
import {isShipmentGroupInput,isShipmentGroupReceipt,type ShipmentGroupInput} from '@/lib/domain/shipmentGroupContract';
import {isDeliveryNoteInput,isDeliveryNoteReceipt,type DeliveryNoteInput} from '@/lib/domain/deliveryNoteContract';
import '../../../public/kreile-offline-queue.js';
// Unacknowledged originals in one scoped queue. Server remains authoritative.
export type PendingOriginal = ({ id: string; itemId: string; kind: "file"; file: File; customerVisible?:boolean; deviceId?:string|null; deviceCapturedAt?:string; captureOrigin?: "warenfoto" | "dokument"; kontext?:IntakeFileContext; context?:{orderId:string;receiptId:string;clientKey:string;photoKind:"uebersicht"|"teile"|"abweichung"} }
  | { id: string; itemId: string; kind: "note"; text: string; textstand: string; dismissed: string[];expectedVersion?:number;deviceCapturedAt?:string;context?:{customerId?:string;orderId?:string} }) & {queueSequence?:number;takeover?:IntakeOriginalTakeover;takeoverSourceCanonical?:string};
export type PendingQuarantine={id:string;kind:"quarantine";capturedAt:string;payload:Record<string,unknown>};
export type PendingFinancialCommand=
 | {command:'invoice.issue';input:import('@/lib/domain/invoiceIntentContract').CreateInvoiceInput}
 | {command:'invoice.cancel';input:Parameters<typeof cancelInvoiceAction>[0]}
 | {command:'credit.apply';input:import('@/modules/accounting/public').CustomerCreditApplyInput}
 | {command:'credit.payout';input:import('@/modules/accounting/public').CustomerCreditPayoutInput};
export type PendingHandoverCommand={command:'order.handover';input:ManualHandoverInput};
export type PendingDeliveryNoteCommand={command:'document.deliveryNote';input:DeliveryNoteInput};
export type PendingShipmentGroupCommand={command:'shipment.handover';input:ShipmentGroupInput};
export type PendingMailCommand={
 command:'mail.send';
 input:Omit<Parameters<typeof sendCustomerMailAction>[0],'clientRequestId'>&{clientEventId:string};
};
export type PendingConfirmedCommand=PendingFinancialCommand|PendingHandoverCommand|PendingDeliveryNoteCommand|PendingShipmentGroupCommand|PendingMailCommand;
export type PendingWorkshopCommand={command:'item.finished';input:Parameters<typeof setOrderItemFinishedAction>[0]}|{command:'item.extraWork';input:Parameters<typeof changeOrderItemExtraWorkAction>[0]}|PendingConfirmedCommand;
export type PendingWorkshopOriginal=PendingWorkshopCommand&{id:string;itemId:string;kind:'workshop';deviceCapturedAt?:string;queueSequence?:number;notBefore?:string;dispatchStartedAt?:string;rejection?:WorkshopRejectionReceipt};
export type PendingPhysicalWorkshopOriginal=Extract<PendingWorkshopOriginal,{command:'item.finished'|'item.extraWork'}>;
export type PendingWorkshopReceipt={scope:string;clientEventId:string;deviceCapturedAt:string;eventId:string;actorId:string};
export type PendingEntry=PendingOriginal|PendingWorkshopOriginal|PendingQuarantine;
type IdleClockSample={localAt:number;monotonicAt:number};
type ConfirmedIdleDeadline=IdleClockSample&{serverAt:number;expiresAt:number};
type LegacyIdleDeadline={confirmedAt:number;expiresAt:number};
type SharedQueue = {
 storeName: string;
 databaseVersion: number;
 databasePrefix: string;
 isMailOriginal: (row: unknown) => boolean;
 isMailAcknowledgement: (scope: string, row: PendingWorkshopOriginal, result: unknown) => boolean;
 claimOrWithdraw: (db: IDBDatabase, id: string, mode: 'claim'|'withdraw', flush: boolean,
  validate: typeof isPendingWorkshopOriginal) => Promise<PendingWorkshopOriginal|null|boolean>;
 acknowledgeMail: (db: IDBDatabase, row: PendingWorkshopOriginal) => Promise<boolean>;
 requestReplay: (scope: string, row: PendingWorkshopOriginal, keepalive: boolean) => Promise<Response>;
 idleClockSample: () => IdleClockSample|null;
 isConfirmedIdleClock: (value: unknown) => value is ConfirmedIdleDeadline;
 makeConfirmedIdleClock: (serverAt: number, expiresAt: number, started: IdleClockSample|null) => ConfirmedIdleDeadline|null;
 remainingIdleClock: (value: unknown) => number|null;
};
const sharedQueue = (globalThis as typeof globalThis & { KreileOfflineQueue: SharedQueue }).KreileOfflineQueue;
export const requestPendingReplay = sharedQueue.requestReplay;
export const captureIdleClock = sharedQueue.idleClockSample;
export const makeConfirmedIdleClock = sharedQueue.makeConfirmedIdleClock;
export const remainingIdleClock = sharedQueue.remainingIdleClock;
export function isPendingWorkshopOriginal(value:unknown):value is PendingWorkshopOriginal{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const row=value as Record<string,unknown>,input=row.input;
 if(row.command==='mail.send')return sharedQueue.isMailOriginal(row);
 if(row.kind!=='workshop'||!input||typeof input!=='object'||Array.isArray(input))return false;
 if(Object.keys(row).some(key=>!['id','itemId','kind','command','input','deviceCapturedAt','queueSequence','notBefore','dispatchStartedAt','rejection'].includes(key)))return false;
 if(row.rejection!==undefined&&(!row.rejection||typeof row.rejection!=='object'||!('scope'in row.rejection)||typeof row.rejection.scope!=='string'||!isWorkshopRejectionReceipt(row.rejection.scope,row as unknown as PendingWorkshopOriginal,row.rejection)))return false;
 for(const key of ['notBefore','dispatchStartedAt'])if(row[key]!==undefined&&(typeof row[key]!=='string'||!Number.isFinite(Date.parse(row[key] as string))))return false;
 if(row.deviceCapturedAt!==undefined&&(typeof row.deviceCapturedAt!=='string'||!Number.isFinite(Date.parse(row.deviceCapturedAt))))return false;
 if(row.queueSequence!==undefined&&(typeof row.queueSequence!=='number'||!Number.isSafeInteger(row.queueSequence)||row.queueSequence<1))return false;
 const data=input as Record<string,unknown>,uuid=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
 if(row.command==='order.handover')return isManualHandoverInput(input)&&row.id===input.clientEventId&&row.itemId===input.orderId;
 if(row.command==='shipment.handover')return isShipmentGroupInput(input)&&!Object.hasOwn(input,'offlineOriginal')&&row.id===input.clientEventId&&row.itemId===input.orderId;
 if(row.command==='document.deliveryNote')return isDeliveryNoteInput(input)&&row.id===input.clientEventId&&row.itemId===input.orderIds[0];
 if(row.command==='credit.payout')return Object.keys(data).sort().join(',')==='amount,clientEventId,customerId,expectedCreditVersion,method,note,reference'&&typeof data.customerId==='string'&&data.customerId.length>0&&data.customerId.length<=128&&row.itemId===data.customerId&&uuid(data.clientEventId)&&row.id===data.clientEventId&&Number.isSafeInteger(data.amount)&&Number(data.amount)>0&&Number.isSafeInteger(data.expectedCreditVersion)&&Number(data.expectedCreditVersion)>=0&&['bar','ueberweisung'].includes(String(data.method))&&(data.note===null||typeof data.note==='string')&&(data.reference===null||typeof data.reference==='object'&&!Array.isArray(data.reference));
 // Historical zero-fee originals stay readable; only the real writer decides
 // acceptance and now rejects zero without creating another invoice.
 if(row.command==='invoice.issue')return isCreateInvoiceInput(input,true)&&row.id===input.clientEventId&&row.itemId===input.orderId;
 if(row.command==='invoice.cancel')return isCancelInvoiceInput(input)&&row.id===input.clientEventId&&row.itemId===input.invoiceId;
 if(row.command==='credit.apply'){
  if(!uuid(data.invoiceId)||!uuid(data.clientEventId)||row.id!==data.clientEventId||row.itemId!==data.invoiceId||!Number.isSafeInteger(data.expectedVersion)||Number(data.expectedVersion)<0)return false;
  const keys=Object.keys(data).sort().join(',');
  return keys==='amount,clientEventId,expectedCreditVersion,expectedOpenAmountCents,expectedVersion,invoiceId'&&Number.isSafeInteger(data.amount)&&Number(data.amount)>0&&Number.isSafeInteger(data.expectedCreditVersion)&&Number(data.expectedCreditVersion)>=0&&Number.isSafeInteger(data.expectedOpenAmountCents)&&Number(data.expectedOpenAmountCents)>=0;
 }
 if(!uuid(data.orderId)||!uuid(data.itemId)||!uuid(data.clientEventId)||row.id!==data.clientEventId||row.itemId!==data.orderId)return false;
 const keys=Object.keys(data).sort().join(',');
 if(row.command==='item.finished')return Number.isSafeInteger(data.expectedVersion)&&(
  keys==='clientEventId,expectedVersion,finished,itemId,orderId'&&typeof data.finished==='boolean'
  || keys==='clientEventId,expectedVersion,itemId,orderId,teilmeldung'&&istOrderItemTeilmeldung(data.teilmeldung)
  || keys==='clientEventId,expectedVersion,itemId,orderId,teilmeldungKorrektur'&&istOrderItemTeilmeldungKorrektur(data.teilmeldungKorrektur)
 );
 return row.command==='item.extraWork'&&keys==='active,catalogPositionId,clientEventId,expectedLineVersion,expectedOrderVersion,itemId,lineId,minutes,orderId'&&uuid(data.lineId)&&uuid(data.catalogPositionId)&&Number.isSafeInteger(data.expectedLineVersion)&&Number.isSafeInteger(data.expectedOrderVersion)&&typeof data.minutes==='number'&&Number.isFinite(data.minutes)&&typeof data.active==='boolean';
}
export function isPendingFinancialOriginal(entry:PendingWorkshopOriginal):entry is PendingWorkshopOriginal&PendingFinancialCommand{
 return entry.command==='invoice.issue'||entry.command==='invoice.cancel'||entry.command==='credit.apply'||entry.command==='credit.payout';
}
export function isPendingConfirmedOriginal(entry:PendingWorkshopOriginal):entry is PendingWorkshopOriginal&PendingConfirmedCommand{
 return isPendingFinancialOriginal(entry)||entry.command==='order.handover'||entry.command==='document.deliveryNote'||entry.command==='shipment.handover'||entry.command==='mail.send';
}
const STORE = sharedQueue.storeName;
const SHELL_STORE = "shellMetadata";
const DEVICE_STORE = "deviceReads";
async function database(scope: string): Promise<IDBDatabase> {
  if (!/^[0-9a-f]{64}$/.test(scope)) throw new Error("INTAKE_PENDING_SCOPE_REQUIRED");
  return new Promise((resolve, reject) => {
    let abandoned=false;
    const request = indexedDB.open(sharedQueue.databasePrefix + scope, sharedQueue.databaseVersion);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
      if (!request.result.objectStoreNames.contains(SHELL_STORE)) request.result.createObjectStore(SHELL_STORE);
      if (!request.result.objectStoreNames.contains(DEVICE_STORE)) request.result.createObjectStore(DEVICE_STORE);
    };
    request.onsuccess = () => {if(abandoned){request.result.close();return;}request.result.onversionchange=()=>request.result.close();resolve(request.result);};
    request.onerror = () => reject(new Error("INTAKE_PENDING_STORAGE_UNAVAILABLE"));
    request.onblocked = () => {abandoned=true;reject(new Error("INTAKE_PENDING_STORAGE_BLOCKED"));};
  });
}
export type PendingShellMetadata={scope:string|null;cacheGeneration:number;updatedAt:string;idleDeadline?:ConfirmedIdleDeadline|LegacyIdleDeadline};
/** U2 responses use the data already released by the corresponding server port. */
type DeviceEnvelope={serverChangedAt?:string|null;portVersion:1;objectId:string;serverReadAt:string;sourceLoginScope:string};
type DeviceDashboard={items:readonly unknown[];visibleFields:readonly unknown[];layout:readonly unknown[];defaultLayout:readonly unknown[];allowedFields:readonly unknown[];delegationTargets:readonly unknown[];outlookMessage:string|null;messageActions?:{code:'OK'|'SOURCE_INCOMPLETE';rows:readonly {messageId:string;version:number;read:import('@/lib/domain/u2ReadContract').U2Read}[];missingMessageIds:readonly string[]}};
type CustomerCardData=Omit<Extract<Awaited<ReturnType<typeof getCustomerSummaryAction>>,{code:'OK'}>['data'],'nextActionRule'>;
export type DeviceOrderCardData=Pick<Extract<Awaited<ReturnType<typeof getLiveOrderCardAction>>,{code:'OK'}>['data'],
 'card'|'handoverConsequences'|'pickupAppointment'|'customerInformed'|'manualShipping'|'printQueue'>;
export type DeviceQuoteCardData=Pick<Extract<Awaited<ReturnType<typeof readQuoteAction>>,{code:'OK'}>,
 'quote'|'undo'|'conversion'|'preview'>;
type DeviceActionRule=import('@/lib/domain/u2ReadContract').U2Read;
export type PendingDeviceRead=DeviceEnvelope&(
 |{port:'message.u2';response:DeviceActionRule}
 |{port:'quote.u2';response:DeviceActionRule;data?:DeviceQuoteCardData}
 |{port:'order.u2';response:DeviceActionRule;data?:DeviceOrderCardData}
 |{port:'customer.u2';response:DeviceActionRule;data?:CustomerCardData}
 |{port:'today.u3';response:DeviceDashboard;etag?:string}
 |{port:'orders.list';response:{result:ActionResult<OrderResponse[]>;datenluecken:string[]}}
 |{port:'customers.list';response:{result:ActionResult<CustomerListResponse[]>;datenluecken:string[]}}
);
export const DEVICE_READ_PORTS=['order.u2','customer.u2','quote.u2','message.u2','today.u3','orders.list','customers.list'] as const;
const standKey=(loginScope:string,generation:number)=>[loginScope,generation,'stand.complete','stand'];
type CompleteDeviceStand={schemaVersion:1;loginScope:string;serverReadAt:string;ports:readonly PendingDeviceRead['port'][]};
function completeDeviceStand(value:unknown,loginScope:string):value is CompleteDeviceStand{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const row=value as Record<string,unknown>;
 return Object.keys(row).sort().join(',')==='loginScope,ports,schemaVersion,serverReadAt'&&row.schemaVersion===1&&row.loginScope===loginScope&&typeof row.serverReadAt==='string'&&Number.isFinite(Date.parse(row.serverReadAt))&&Array.isArray(row.ports)&&row.ports.join(',')===DEVICE_READ_PORTS.join(',');
}
function fullDeviceValues(values:PendingDeviceRead[],serverReadAt:string,keepToday:boolean){
 if(new Set(values.map(row=>row.port+'\0'+row.objectId)).size!==values.length||values.some(row=>Date.parse(row.serverReadAt)>Date.parse(serverReadAt)))return false;
 const orders=values.find(row=>row.port==='orders.list'),customers=values.find(row=>row.port==='customers.list');
 const today=values.filter(row=>row.port==='today.u3');
 if(!orders||orders.port!=='orders.list'||orders.objectId!=='orders'||!customers||customers.port!=='customers.list'||customers.objectId!=='customers'||values.filter(row=>row.port==='orders.list').length!==1||values.filter(row=>row.port==='customers.list').length!==1||today.length!==(keepToday?0:1)||today.some(row=>row.objectId!=='today'))return false;
 const matches=(ids:string[],port:PendingDeviceRead['port'])=>{const actual=values.filter(row=>row.port===port).map(row=>row.objectId);return actual.length===ids.length&&new Set(ids).size===ids.length&&actual.every(id=>ids.includes(id));};
 if(!orders.response.result.ok&&orders.response.result.error!=='FORBIDDEN'||!customers.response.result.ok&&customers.response.result.error!=='FORBIDDEN')return false;
 return matches(orders.response.result.ok?orders.response.result.data.map(row=>row.id):[],'order.u2')&&matches(customers.response.result.ok?customers.response.result.data.map(row=>row.id):[],'customer.u2');
}
function isDeviceRead(value:unknown):value is PendingDeviceRead{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const row=value as Record<string,unknown>,response=row.response;
 const optionalKeys=row.port==='customer.u2'||row.port==='order.u2'||row.port==='quote.u2'?['serverChangedAt','data']
  :row.port==='today.u3'?['serverChangedAt','etag']:['serverChangedAt'];
 if('etag' in row&&(row.port!=='today.u3'||typeof row.etag!=='string'||!/^"[a-f0-9]{64}"$/.test(row.etag)))return false;
 if(Object.keys(row).filter(key=>!optionalKeys.includes(key)).sort().join(',')!=='objectId,port,portVersion,response,serverReadAt,sourceLoginScope'||Object.prototype.hasOwnProperty.call(row,'serverChangedAt')&&row.serverChangedAt!==null&&(typeof row.serverChangedAt!=='string'||!Number.isFinite(Date.parse(row.serverChangedAt)))||typeof row.sourceLoginScope!=='string'||! /^[a-f0-9]{64}$/.test(row.sourceLoginScope)||!DEVICE_READ_PORTS.includes(row.port as PendingDeviceRead['port'])||row.portVersion!==1||typeof row.objectId!=='string'||!row.objectId.length||row.objectId.length>128||typeof row.serverReadAt!=='string'||!Number.isFinite(Date.parse(row.serverReadAt))||!response||typeof response!=='object'||Array.isArray(response))return false;
 if(row.port==='customer.u2'&&'data' in row){
  if(!row.data||typeof row.data!=='object'||Array.isArray(row.data))return false;
  const card=row.data as Record<string,unknown>;
  if('nextActionRule' in card||card.id!==row.objectId||typeof card.name!=='string'||typeof card.createdAt!=='string'||typeof card.updatedAt!=='string'||!Array.isArray(card.orders)||!Array.isArray(card.tags))return false;
 }
 if(row.port==='order.u2'&&'data' in row){
  if(!row.data||typeof row.data!=='object'||Array.isArray(row.data))return false;
  const data=row.data as Record<string,unknown>;
  if(Object.keys(data).some(key=>!['card','handoverConsequences','pickupAppointment','customerInformed','manualShipping','printQueue'].includes(key)))return false;
  if(!data.card||typeof data.card!=='object'||Array.isArray(data.card))return false;
  const card=data.card as Record<string,unknown>;
  if(card.id!==row.objectId||!Number.isSafeInteger(card.version)||
    !['orderNumber','customerId','customerName','title','station','status','intakeAt'].every(key=>typeof card[key]==='string')||
    !Array.isArray(card.items)||!card.items.every(item=>item&&typeof item.id==='string'&&Array.isArray(item.extraWork))||
    !Array.isArray(card.dueDateChanges)||!Array.isArray(card.labelPrints))return false;
 }
 if(row.port==='quote.u2'&&'data' in row){
  if(!row.data||typeof row.data!=='object'||Array.isArray(row.data))return false;
  const data=row.data as Record<string,unknown>;
  if(Object.keys(data).sort().join(',')!=='conversion,preview,quote,undo')return false;
  if(!data.quote||typeof data.quote!=='object'||Array.isArray(data.quote))return false;
  const quote=data.quote as Record<string,unknown>;
  if(quote.quoteId!==row.objectId||!Number.isSafeInteger(quote.version)||
    !['quoteNumber','customerId','customerDisplayName','createdAt','dueDate'].every(key=>typeof quote[key]==='string')||
    !Array.isArray(quote.positions)||!quote.positions.every(row=>row&&typeof row==='object'))return false;
 }
 const u2=response as Record<string,unknown>;
 if(row.port==='orders.list'||row.port==='customers.list'){
  if(!Array.isArray(u2.datenluecken)||!u2.datenluecken.every(gap=>typeof gap==='string')||!u2.result||typeof u2.result!=='object'||Array.isArray(u2.result))return false;
  const result=u2.result as Record<string,unknown>;
  if(result.ok===false)return Object.keys(result).sort().join(',')==='error,message,ok'&&(result.error==='FORBIDDEN'||result.error==='UNAUTHORIZED')&&typeof result.message==='string';
  if(row.port==='customers.list')return result.ok===true&&Object.keys(result).sort().join(',')==='data,ok'&&Array.isArray(result.data)&&result.data.every(customer=>customer&&typeof customer==='object'&&['id','customerNumber','name','type'].every(key=>typeof customer[key]==='string')&&Number.isSafeInteger(customer.activeOrderCount)&&Number.isSafeInteger(customer.activeQuoteCount)&&Array.isArray(customer.hints)&&typeof customer.complete==='boolean');
  return result.ok===true&&Object.keys(result).sort().join(',')==='data,ok'&&Array.isArray(result.data)&&result.data.every(order=>order&&typeof order==='object'&&['id','customerId','orderNumber','station','status','risk','title','statusText','dueDate','dueValue'].every(key=>typeof order[key]==='string')&&Array.isArray(order.parts)&&order.parts.every((part:Record<string,unknown>)=>part&&typeof part.id==='string'&&typeof part.name==='string'));
 }
 if(row.port==='today.u3')return ['items','visibleFields','layout','defaultLayout','allowedFields','delegationTargets'].every(key=>Array.isArray(u2[key]))&&(u2.outlookMessage===null||typeof u2.outlookMessage==='string');
 return u2.code==='OK'&&(typeof u2.zustand==='string'||u2.zustand===null)&&(typeof u2.farbe==='string'||u2.farbe===null)&&Array.isArray(u2.erstblick)&&(u2.hauptaktion===null||typeof u2.hauptaktion==='object')&&(u2.weitere===null||Array.isArray(u2.weitere))&&Array.isArray(u2.gesperrt)&&Array.isArray(u2.datenluecken)&&!!u2.quelle&&typeof u2.quelle==='object';
}
const deviceKey=(loginScope:string,generation:number,read:Pick<PendingDeviceRead,'port'|'objectId'>)=>[loginScope,generation,read.port,read.objectId];
/** Same DB and generation as the reading fence; never touches queued originals. */
export async function retainPendingDeviceRead(scope:string,loginScope:string,generation:number,value:PendingDeviceRead|PendingDeviceRead[],
 replace?:{port:'quote.u2'|'message.u2';serverReadAt:string}|{port:'stand';serverReadAt:string;todayEtag?:string}):Promise<{code:'STORED'|'STALE'}>{
 const values=Array.isArray(value)?value:[value];
 if(!Number.isSafeInteger(generation)||generation<1||values.some(row=>!isDeviceRead(row))||Array.isArray(value)!==!!replace||replace&&(!['quote.u2','message.u2','stand'].includes(replace.port)||!Number.isFinite(Date.parse(replace.serverReadAt))||(replace.port==='stand'?!fullDeviceValues(values,replace.serverReadAt,!!replace.todayEtag):values.some(row=>row.port!==replace.port)||new Set(values.map(row=>row.objectId)).size!==values.length)))throw Error('OFFLINE_DEVICE_RESPONSE_INVALID');
 if(readCacheScopeMarker()!==loginScope||values.some(row=>row.sourceLoginScope!==loginScope))return {code:'STALE'};
 const metadataKey=shellKey(loginScope),connection=await database(scope);
 return new Promise((resolve,reject)=>{
  const tx=connection.transaction([SHELL_STORE,DEVICE_STORE],'readwrite'),read=tx.objectStore(SHELL_STORE).get(metadataKey);
  let code:'STORED'|'STALE'='STALE',revoked=false;
  read.onsuccess=()=>{
   if(readCacheScopeMarker()!==loginScope||!shellMetadata(read.result,loginScope)||read.result.scope!==loginScope||read.result.cacheGeneration!==generation)return;
   const store=tx.objectStore(DEVICE_STORE);
   if(replace?.port==='stand'){
    if(generation>=Number.MAX_SAFE_INTEGER-1)throw Error('OFFLINE_DEVICE_GENERATION_EXHAUSTED');
    // Seal a new reading generation in this same transaction. Old in-flight
    // requests cannot adopt it, and no prior login's cache bytes survive.
    const nextGeneration=generation+1;
    const writeStand=(previousToday?:PendingDeviceRead)=>{
     const cursor=store.openCursor();
     cursor.onsuccess=()=>{
      if(readCacheScopeMarker()!==loginScope){revoked=true;tx.abort();return;}
      const current=cursor.result;if(current){current.delete();current.continue();return;}
      for(const row of values)store.put(row,deviceKey(loginScope,nextGeneration,row));
      if(previousToday)store.put(previousToday,deviceKey(loginScope,nextGeneration,previousToday));
      tx.objectStore(SHELL_STORE).put({...read.result,cacheGeneration:nextGeneration},metadataKey);
      store.put({schemaVersion:1,loginScope,serverReadAt:replace.serverReadAt,ports:DEVICE_READ_PORTS},standKey(loginScope,nextGeneration));
      if(readCacheScopeMarker()!==loginScope){revoked=true;tx.abort();return;}
      code='STORED';
     };
    };
    if(!replace.todayEtag){writeStand();return;}
    const previous=store.get(deviceKey(loginScope,generation,{port:'today.u3',objectId:'today'}));
    previous.onsuccess=()=>{
     const row:unknown=previous.result;
     if(isDeviceRead(row)&&row.port==='today.u3'&&row.objectId==='today'&&row.sourceLoginScope===loginScope
      &&row.etag===replace.todayEtag&&Date.parse(row.serverReadAt)<=Date.parse(replace.serverReadAt))writeStand(row);
    };
    return;
   }
   if(replace){
    const incoming=new Map(values.map(row=>[row.objectId,row])),newer=new Set<string>();
    const cursor=store.openCursor(IDBKeyRange.bound([loginScope,generation,replace.port],[loginScope,generation,replace.port,[]]));
    cursor.onsuccess=()=>{
     if(readCacheScopeMarker()!==loginScope){revoked=true;tx.abort();return;}
     const current=cursor.result;
     if(current){
      const existing:unknown=current.value;
      const next=isDeviceRead(existing)?incoming.get(existing.objectId):undefined;
      if(isDeviceRead(existing)&&existing.port===replace.port&&Array.isArray(current.primaryKey)&&current.primaryKey[3]===existing.objectId&&existing.sourceLoginScope===loginScope&&Date.parse(existing.serverReadAt)>Date.parse(next?.serverReadAt??replace.serverReadAt))newer.add(existing.objectId);
      else current.delete();
      current.continue();return;
     }
     for(const row of values)if(!newer.has(row.objectId))store.put(row,deviceKey(loginScope,generation,row));
     code='STORED';
    };
    return;
   }
   const single=values[0],key=deviceKey(loginScope,generation,single),previous=store.get(key);
   previous.onsuccess=()=>{
    if(readCacheScopeMarker()!==loginScope||isDeviceRead(previous.result)&&Date.parse(previous.result.serverReadAt)>Date.parse(single.serverReadAt))return;
    store.put(single,key);code='STORED';
   };
  };
  tx.oncomplete=()=>{connection.close();resolve({code});};
  tx.onabort=()=>{connection.close();if(revoked)resolve({code:'STALE'});else reject(Error('OFFLINE_DEVICE_WRITE_ABORTED'));};
 });
}
export async function readPendingDeviceRead(scope:string,loginScope:string,generation:number,target:Pick<PendingDeviceRead,'port'|'objectId'>):Promise<{code:'EMPTY'|'STALE'}|{code:'SOURCE_INCOMPLETE';reason?:'PORT_VERSION'}|{code:'OK';value:PendingDeviceRead}>{
 if(readCacheScopeMarker()!==loginScope)return {code:'STALE'};
 const metadataKey=shellKey(loginScope),connection=await database(scope);
 return new Promise((resolve,reject)=>{
  const tx=connection.transaction([SHELL_STORE,DEVICE_STORE],'readonly'),state=tx.objectStore(SHELL_STORE).get(metadataKey),read=tx.objectStore(DEVICE_STORE).get(deviceKey(loginScope,generation,target));
  tx.oncomplete=()=>{
   connection.close();
   if(readCacheScopeMarker()!==loginScope||!shellMetadata(state.result,loginScope)||state.result.scope!==loginScope||state.result.cacheGeneration!==generation){resolve({code:'STALE'});return;}
   if(read.result===undefined){resolve({code:'EMPTY'});return;}
   if(read.result?.sourceLoginScope===loginScope&&read.result.port===target.port&&read.result.objectId===target.objectId&&read.result.portVersion!==1){
    resolve({code:'SOURCE_INCOMPLETE',reason:'PORT_VERSION'});return;
   }
   resolve(isDeviceRead(read.result)&&read.result.sourceLoginScope===loginScope&&read.result.port===target.port&&read.result.objectId===target.objectId?{code:'OK',value:read.result}:{code:'SOURCE_INCOMPLETE'});
  };
  tx.onabort=()=>{connection.close();reject(Error('OFFLINE_DEVICE_READ_ABORTED'));};
 });
}
export async function readPendingDeviceMessages(scope:string,loginScope:string,generation:number){
 if(readCacheScopeMarker()!==loginScope)throw Error('OFFLINE_DEVICE_READ_STALE');
 const connection=await database(scope);
 try{
  return await new Promise<{serverReadAt:string;rows:PendingDeviceRead[]}>((resolve,reject)=>{
   const tx=connection.transaction([SHELL_STORE,DEVICE_STORE],'readonly');
   const state=tx.objectStore(SHELL_STORE).get(shellKey(loginScope));
   const store=tx.objectStore(DEVICE_STORE);
   const stand=store.get(standKey(loginScope,generation));
   const values=store.getAll(IDBKeyRange.bound([loginScope,generation,'message.u2'],[loginScope,generation,'message.u2',[]]));
   tx.oncomplete=()=>{
    const raw:unknown[]=values.result;
    const rows=raw.filter(isDeviceRead);
    if(readCacheScopeMarker()!==loginScope||!shellMetadata(state.result,loginScope)||state.result.scope!==loginScope||state.result.cacheGeneration!==generation){reject(Error('OFFLINE_DEVICE_READ_STALE'));return;}
    if(!completeDeviceStand(stand.result,loginScope)||rows.length!==raw.length||rows.some(row=>row.port!=='message.u2'||row.sourceLoginScope!==loginScope)){reject(Error('OFFLINE_DEVICE_STAND_INCOMPLETE'));return;}
    resolve({serverReadAt:stand.result.serverReadAt,rows});
   };
   tx.onabort=()=>reject(Error('OFFLINE_DEVICE_READ_ABORTED'));
  });
 }finally{connection.close();}
}

/** Completion provenance is technical metadata in the existing read store.
 * Queued originals and the scope/generation/time shell contract are untouched. */
export async function readPendingDeviceStand(scope:string,loginScope:string):Promise<{code:'EMPTY';reason:'NO_SHELL'|'NO_COMPLETION'}|{code:'STALE'|'SOURCE_INCOMPLETE'}|{code:'OK';serverReadAt:string;cacheGeneration:number}>{
 if(readCacheScopeMarker()!==loginScope)return {code:'STALE'};
 const connection=await database(scope);
 return new Promise((resolve,reject)=>{
  let tx:IDBTransaction;try{tx=connection.transaction([SHELL_STORE,DEVICE_STORE],'readonly');}catch(error){connection.close();reject(error);return;}
  const state=tx.objectStore(SHELL_STORE).get(shellKey(loginScope));let marker:unknown;
  state.onsuccess=()=>{if(shellMetadata(state.result,loginScope)&&state.result.scope===loginScope){const read=tx.objectStore(DEVICE_STORE).get(standKey(loginScope,state.result.cacheGeneration));read.onsuccess=()=>{marker=read.result;};}};
  tx.oncomplete=()=>{
   connection.close();if(readCacheScopeMarker()!==loginScope){resolve({code:'STALE'});return;}
   if(state.result===undefined){resolve({code:'EMPTY',reason:'NO_SHELL'});return;}
   if(!shellMetadata(state.result,loginScope)){resolve({code:'SOURCE_INCOMPLETE'});return;}
   if(state.result.scope!==loginScope){resolve({code:'STALE'});return;}
   if(marker===undefined){resolve({code:'EMPTY',reason:'NO_COMPLETION'});return;}
   resolve(completeDeviceStand(marker,loginScope)?{code:'OK',serverReadAt:marker.serverReadAt,cacheGeneration:state.result.cacheGeneration}:{code:'SOURCE_INCOMPLETE'});
  };
  tx.onabort=()=>{connection.close();reject(Error('OFFLINE_DEVICE_STAND_READ_ABORTED'));};
 });
}
type ShellRead={code:'EMPTY'}|{code:'QUARANTINE'}|{code:'OK';metadata:PendingShellMetadata};
function legacyIdleDeadline(value:unknown):value is LegacyIdleDeadline{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const row=value as Record<string,unknown>;
 return Object.keys(row).length===2&&typeof row.confirmedAt==='number'&&Number.isSafeInteger(row.confirmedAt)
  &&row.confirmedAt>0&&typeof row.expiresAt==='number'&&Number.isSafeInteger(row.expiresAt)&&row.expiresAt>row.confirmedAt;
}
function shellMetadata(value:unknown,scope:string):value is PendingShellMetadata{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const row=value as Record<string,unknown>;
 const shape=Object.keys(row).length===3&&row.idleDeadline===undefined
  ||Object.keys(row).length===4&&row.scope===scope&&(sharedQueue.isConfirmedIdleClock(row.idleDeadline)||legacyIdleDeadline(row.idleDeadline));
 return shape&&(row.scope===scope||row.scope===null)&&typeof row.cacheGeneration==='number'&&Number.isSafeInteger(row.cacheGeneration)&&row.cacheGeneration>0&&row.cacheGeneration<Number.MAX_SAFE_INTEGER&&typeof row.updatedAt==='string'&&Number.isFinite(Date.parse(row.updatedAt));
}
function shellKey(loginScope:string):string{if(!/^[0-9a-f]{64}$/.test(loginScope))throw Error('OFFLINE_SHELL_LOGIN_SCOPE_REQUIRED');return 'login:'+loginScope;}
export async function readPendingShellMetadata(scope:string,loginScope:string):Promise<ShellRead>{
 const key=shellKey(loginScope);
 const connection=await database(scope);
 return new Promise((resolve,reject)=>{
  const tx=connection.transaction(SHELL_STORE,'readonly'),read=tx.objectStore(SHELL_STORE).get(key);
  tx.oncomplete=()=>{connection.close();resolve(read.result===undefined?{code:'EMPTY'}:shellMetadata(read.result,loginScope)?{code:'OK',metadata:read.result}:{code:'QUARANTINE'});};
  tx.onabort=()=>{connection.close();reject(Error('OFFLINE_SHELL_METADATA_READ_ABORTED'));};
 });
}
/** Project the server's latest confirmed time into the existing read metadata. */
export async function rememberPendingShellDeadline(scope:string,loginScope:string,deadline:ConfirmedIdleDeadline):Promise<void>{
 if(remainingIdleClock(deadline)===null||readCacheScopeMarker()!==loginScope)return;
 const key=shellKey(loginScope),connection=await database(scope);
 return new Promise((resolve,reject)=>{
  const tx=connection.transaction(SHELL_STORE,'readwrite'),store=tx.objectStore(SHELL_STORE),read=store.get(key);
  read.onsuccess=()=>{
   const previous:unknown=read.result;
   if(readCacheScopeMarker()!==loginScope||!shellMetadata(previous,loginScope)||previous.scope!==loginScope)return;
   const old=previous.idleDeadline;
   if(sharedQueue.isConfirmedIdleClock(old)&&old.serverAt>=deadline.serverAt)return;
   store.put({...previous,idleDeadline:deadline},key);
  };
  tx.oncomplete=()=>{connection.close();resolve();};
  tx.onabort=()=>{connection.close();reject(Error('OFFLINE_SHELL_DEADLINE_WRITE_ABORTED'));};
 });
}
/** CAS invalidates late warm responses; it grants no identity or permission. */
export async function changePendingShellMetadata(scope:string,loginScope:string,expectedGeneration:number|null,active:boolean):Promise<{code:'STALE'|'QUARANTINE'|'REVOKED'}|{code:'OK';metadata:PendingShellMetadata}>{
 const key=shellKey(loginScope);
 const connection=await database(scope);
 return new Promise((resolve,reject)=>{
  const tx=connection.transaction(SHELL_STORE,'readwrite'),store=tx.objectStore(SHELL_STORE),read=store.get(key);
  let result:{code:'STALE'|'QUARANTINE'|'REVOKED'}|{code:'OK';metadata:PendingShellMetadata}={code:'STALE'};
  read.onsuccess=()=>{
   const previous:unknown=read.result;
   if(previous!==undefined&&!shellMetadata(previous,loginScope)){result={code:'QUARANTINE'};return;}
   const generation=previous===undefined?null:(previous as PendingShellMetadata).cacheGeneration;
   if(generation!==expectedGeneration||active&&generation!==null&&generation>=Number.MAX_SAFE_INTEGER-1)return;
   // Revocation is terminal for this exact server-validated login. A stale tab
   // cannot read the new generation and reactivate its old credential's cache.
   if(active&&previous!==undefined&&(previous as PendingShellMetadata).scope===null){result={code:'REVOKED'};return;}
   const oldDeadline=(previous as PendingShellMetadata|undefined)?.idleDeadline;
   const metadata={scope:active?loginScope:null,cacheGeneration:Math.min((generation??0)+1,Number.MAX_SAFE_INTEGER-1),updatedAt:new Date().toISOString(),...(active&&oldDeadline?{idleDeadline:oldDeadline}:{})};
   store.put(metadata,key);result={code:'OK',metadata};
  };
  tx.oncomplete=()=>{connection.close();resolve(result);};
  tx.onabort=()=>{connection.close();reject(Error('OFFLINE_SHELL_METADATA_WRITE_ABORTED'));};
 });
}
type ShellInventory={entries:Array<{loginScope:string;metadata:PendingShellMetadata}>;quarantined:number};
function shellInventory(keys:IDBValidKey[],values:unknown[]):ShellInventory{
 const result:ShellInventory={entries:[],quarantined:0};
 for(let index=0;index<keys.length;index++){
  const key=keys[index],loginScope=typeof key==='string'&&/^login:[0-9a-f]{64}$/.test(key)?key.slice(6):null;
  if(!loginScope||!shellMetadata(values[index],loginScope)){result.quarantined++;continue;}
  result.entries.push({loginScope,metadata:values[index] as PendingShellMetadata});
 }
 return result;
}
export async function readPendingShellInventory(scope:string):Promise<ShellInventory>{
 const connection=await database(scope);
 return new Promise((resolve,reject)=>{
  const tx=connection.transaction(SHELL_STORE,'readonly'),store=tx.objectStore(SHELL_STORE),keys=store.getAllKeys(),values=store.getAll();
  tx.oncomplete=()=>{connection.close();resolve(shellInventory(keys.result,values.result));};
  tx.onabort=()=>{connection.close();reject(Error('OFFLINE_SHELL_INVENTORY_ABORTED'));};
 });
}
/** One atomic privacy fence for all known cached logins of this actor.
 * Originals and unknown metadata are never deleted or reassigned. */
export async function revokePendingShells(scope:string,unmarkedOnly=false,loginScope?:string):Promise<{loginScopes:string[];quarantined:number}>{
 if(loginScope!==undefined)shellKey(loginScope);
 const connection=await database(scope);
 return new Promise((resolve,reject)=>{
  const tx=connection.transaction([SHELL_STORE,DEVICE_STORE],'readwrite'),store=tx.objectStore(SHELL_STORE),keys=store.getAllKeys(),values=store.getAll();
  let keysReady=false,valuesReady=false,result:{loginScopes:string[];quarantined:number}={loginScopes:[],quarantined:0};
  const revoke=()=>{
   if(!keysReady||!valuesReady)return;
   if(unmarkedOnly&&hasCacheScopeMarker()){tx.abort();return;}
   const device=tx.objectStore(DEVICE_STORE);
   if(loginScope===undefined)device.clear();
   else{
    const requests=device.openCursor();
    requests.onsuccess=()=>{
     const cursor=requests.result;
     if(!cursor)return;
     if(cursor.value?.sourceLoginScope===loginScope)cursor.delete();
     cursor.continue();
    };
   }
   const inventory=shellInventory(keys.result,values.result);
   const targets=loginScope===undefined?inventory.entries:inventory.entries.filter(entry=>entry.loginScope===loginScope);
   result={loginScopes:targets.map(entry=>entry.loginScope),quarantined:inventory.quarantined};
   for(const entry of targets)if(entry.metadata.scope!==null)store.put({scope:null,cacheGeneration:Math.min(entry.metadata.cacheGeneration+1,Number.MAX_SAFE_INTEGER-1),updatedAt:new Date().toISOString()},shellKey(entry.loginScope));
  };
  keys.onsuccess=()=>{keysReady=true;revoke();};values.onsuccess=()=>{valuesReady=true;revoke();};
  tx.oncomplete=()=>{connection.close();resolve(result);};
  tx.onabort=()=>{connection.close();reject(Error('OFFLINE_SHELL_REVOCATION_ABORTED'));};
 });
}
/** Retry reading-state deletion before a new login; original stores are untouched. */
export async function revokeUnmarkedPendingDeviceReads():Promise<void>{
 if(hasCacheScopeMarker())throw Error('OFFLINE_CLEANUP_SCOPE_CHANGED');
 if(typeof indexedDB==='undefined'||typeof indexedDB.databases!=='function')throw Error('OFFLINE_DEVICE_INVENTORY_UNAVAILABLE');
 const databases=await indexedDB.databases();
 for(const entry of databases){
  const match=entry.name?.match(/^kreile-pending-originals-v1-([a-f0-9]{64})$/);
  if(!match)continue;
  if(hasCacheScopeMarker())throw Error('OFFLINE_CLEANUP_SCOPE_CHANGED');
  await revokePendingShells(match[1],true);
 }
}
async function transaction<T>(scope: string, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const connection = await database(scope);
  return new Promise((resolve, reject) => {
    const transaction = connection.transaction(STORE, mode);
    const request = work(transaction.objectStore(STORE));
    transaction.oncomplete = () => { connection.close(); if(mode==="readwrite")window.dispatchEvent(new Event("kreile-pending-changed")); resolve(request.result); };
    transaction.onerror = () => { connection.close(); reject(new Error("INTAKE_PENDING_STORAGE_FAILED")); };
    transaction.onabort = () => { connection.close(); reject(new Error("INTAKE_PENDING_STORAGE_ABORTED")); };
  });
}
export async function retainPendingOriginal(scope: string, original: PendingOriginal): Promise<void> {
 return retainOriginal(scope,original);
}
/** Same store and sequence as files/notes; the N5 key and original intent cannot change. */
export async function retainPendingWorkshopOriginal(scope:string,original:PendingWorkshopOriginal):Promise<void>{
 if(!isPendingWorkshopOriginal(original))throw Error('OFFLINE_WORKSHOP_ORIGINAL_INVALID');
 return retainOriginal(scope,original);
}
/** U291: claim and withdraw serialize on the original store. Once an attempt
 * starts, response loss cannot reopen the undo window or replace its N5 key. */
export async function claimPendingWorkshop(scope:string,id:string,flush=false):Promise<PendingWorkshopOriginal|null>{
 return changeDelayedWorkshop(scope,id,'claim',flush) as Promise<PendingWorkshopOriginal|null>;
}
export async function withdrawPendingWorkshop(scope:string,id:string):Promise<boolean>{
 return changeDelayedWorkshop(scope,id,'withdraw',false) as Promise<boolean>;
}
async function changeDelayedWorkshop(scope:string,id:string,mode:'claim'|'withdraw',flush:boolean):Promise<PendingWorkshopOriginal|null|boolean>{
 const db=await database(scope);
 const result=await sharedQueue.claimOrWithdraw(db,id,mode,flush,isPendingWorkshopOriginal);
 if(mode==='withdraw'&&result===true)window.dispatchEvent(new Event('kreile-pending-changed'));
 return result;
}
type RequiredDeviceStand={loginScope:string;cacheGeneration:number;serverReadAt:string};
async function retainOriginal(scope:string,original:PendingOriginal|PendingWorkshopOriginal,requiredStand?:RequiredDeviceStand):Promise<void>{
 if(original.kind==='file'&&original.customerVisible!==undefined&&typeof original.customerVisible!=='boolean')throw Error('EVIDENCE_CAPTURE_VISIBILITY_INVALID');
 const connection=await database(scope);
 return new Promise((resolve,reject)=>{
  const tx=connection.transaction(requiredStand?[STORE,SHELL_STORE,DEVICE_STORE]:STORE,"readwrite"),store=tx.objectStore(STORE);
  const shell=requiredStand?tx.objectStore(SHELL_STORE).get(shellKey(requiredStand.loginScope)):null;
  const stand=requiredStand?tx.objectStore(DEVICE_STORE).get(standKey(requiredStand.loginScope,requiredStand.cacheGeneration)):null;
  const read=store.get(original.id);let staleStand=false;
  read.onsuccess=()=>{const previous=read.result as PendingOriginal|PendingWorkshopOriginal|undefined;
   if(requiredStand){
    const age=new Date().getTime()-Date.parse(requiredStand.serverReadAt);
    if(readCacheScopeMarker()!==requiredStand.loginScope||!shellMetadata(shell?.result,requiredStand.loginScope)||shell?.result.scope!==requiredStand.loginScope||shell.result.cacheGeneration!==requiredStand.cacheGeneration||!completeDeviceStand(stand?.result,requiredStand.loginScope)||stand?.result.serverReadAt!==requiredStand.serverReadAt||!Number.isFinite(age)||age< -OFFLINE_CLOCK_TOLERANCE_MS||age>=24*60*60*1000){staleStand=true;tx.abort();return;}
   }
   if(original.kind==='workshop'&&previous){
    if(!isPendingWorkshopOriginal(previous)||previous.command!==original.command||canonicalJson(previous.input)!==canonicalJson(original.input)){tx.abort();return;}
    store.put(previous);return;
   }
   const same=original.kind==='file'?previous?.kind==='file':original.kind==='note'&&previous?.kind==='note'&&previous.textstand===original.textstand;
   const deviceCapturedAt=same?previous?.deviceCapturedAt:original.kind==='workshop'&&original.deviceCapturedAt?original.deviceCapturedAt:new Date().toISOString();
   const expectedVersion=same&&previous?.kind==='note'?previous.expectedVersion:original.kind==='note'?original.expectedVersion:undefined;
   if(previous&&previous.kind!==original.kind){tx.abort();return;}
   // The first file is the original. A retry must never replace its bytes or
   // provenance while it still awaits the server receipt.
   if(original.kind==='file'&&previous?.kind==='file'){store.put(previous);return;}
   const value={...original};delete value.deviceCapturedAt;
   if(value.kind==='file'&&value.customerVisible===undefined)delete value.customerVisible;
   if(value.kind==='note'&&previous?.kind==='note'&&previous.takeover){value.takeover=previous.takeover;value.takeoverSourceCanonical=previous.takeoverSourceCanonical;}
   if(value.kind==='note'){delete value.expectedVersion;if(expectedVersion!==undefined)value.expectedVersion=expectedVersion;}
   if(deviceCapturedAt)value.deviceCapturedAt=deviceCapturedAt;
   // Assign order in the same serialized IDB transaction as the original.
   // Device clocks can tie or move backwards; UUID order is not capture order.
   if(same){if(previous?.queueSequence!==undefined)value.queueSequence=previous.queueSequence;else delete value.queueSequence;store.put(value);return;}
   const queued=store.getAll();queued.onsuccess=()=>{
    const maximum=(queued.result as Array<{queueSequence?:unknown}>).reduce((max,row)=>typeof row.queueSequence==='number'&&Number.isSafeInteger(row.queueSequence)&&row.queueSequence>max?row.queueSequence:max,0);
    if(maximum>=Number.MAX_SAFE_INTEGER){tx.abort();return;}
    value.queueSequence=maximum+1;store.put(value);
   };};
  tx.oncomplete=()=>{connection.close();window.dispatchEvent(new Event("kreile-pending-changed"));resolve();};
  tx.onabort=()=>{connection.close();reject(new Error(staleStand?"OFFLINE_WORKSHOP_STAND_STALE":"INTAKE_PENDING_STORAGE_ABORTED"));};
 });
}
// IDB keys can be numbers, dates, binary values or arrays. An unknown legacy
// row must not make real originals in the same store unreadable.
function quarantineKey(key:unknown):string{
 if(typeof key==='string')return 'string:'+JSON.stringify(key);
 if(typeof key==='number'&&!Number.isNaN(key))return 'number:'+String(key);
 if(key instanceof Date&&Number.isFinite(key.getTime()))return 'date:'+key.toISOString();
 if(Array.isArray(key))return 'array:'+JSON.stringify(key.map(quarantineKey));
 if(key instanceof ArrayBuffer||ArrayBuffer.isView(key)){const bytes=key instanceof ArrayBuffer?new Uint8Array(key):new Uint8Array(key.buffer,key.byteOffset,key.byteLength);return 'binary:'+Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');}
 throw Error('INTAKE_PENDING_MALFORMED_KEY');
}
/** Explicit takeover preserves the raw quarantined row until its real capture
 * receipt. A double click reuses the already retained original and N5 key. */
function quarantineCanonical(value:unknown):string{
 return canonicalJson(JSON.parse(JSON.stringify(value,(_key,entry)=>typeof File!=='undefined'&&entry instanceof File?{name:entry.name,type:entry.type,size:entry.size,lastModified:entry.lastModified}:entry)));
}
function containsBinary(value:unknown,seen=new WeakSet<object>()):boolean{
 if(!value||typeof value!=='object'||seen.has(value))return false;seen.add(value);
 if(value instanceof Blob||value instanceof ArrayBuffer||ArrayBuffer.isView(value))return true;
 return Object.values(value).some(entry=>containsBinary(entry,seen));
}
function goodsPhotoContext(value:unknown):value is NonNullable<Extract<PendingOriginal,{kind:'file'}>['context']>{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const row=value as Record<string,unknown>,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
 return Object.keys(row).sort().join(',')==='clientKey,orderId,photoKind,receiptId'
  &&typeof row.orderId==='string'&&row.orderId.trim().length>0&&row.orderId.length<=128
  &&typeof row.receiptId==='string'&&uuid.test(row.receiptId)&&typeof row.clientKey==='string'&&uuid.test(row.clientKey)
  &&typeof row.photoKind==='string'&&['uebersicht','teile','abweichung'].includes(row.photoKind);
}

function pendingFileContext(value:unknown):value is IntakeFileContext {
 return value!==null&&typeof value==='object'&&!Array.isArray(value)&&
  ('auftragId' in value&&typeof value.auftragId==='string'||'kundeId' in value&&typeof value.kundeId==='string');
}
export async function adoptQuarantinedOriginal(scope:string,sourceId:string,deviceId:string,currentScope:()=>string|null=()=>scope){
 const login=readCacheScopeMarker();if(currentScope()!==scope)return {code:'SOURCE_INCOMPLETE' as const};
 const rows=await transaction<unknown[]>(scope,'readonly',store=>store.getAll());
 const isSource=(row:unknown):row is Record<string,unknown>=>!!row&&typeof row==='object'&&!Array.isArray(row)&&'id'in row&&'quarantine:'+quarantineKey(row.id)===sourceId;
 const raw=rows.find(isSource);if(!raw)return {code:'SOURCE_INCOMPLETE' as const};
 const wrapper=raw.kind==='quarantine'&&raw.payload&&typeof raw.payload==='object'?raw.payload as Record<string,unknown>:raw;
 let source=wrapper.original&&typeof wrapper.original==='object'&&!Array.isArray(wrapper.original)?wrapper.original as Record<string,unknown>:wrapper;
 if(source.text===undefined&&source.file===undefined&&source.payload&&typeof source.payload==='object'&&!Array.isArray(source.payload))source=source.payload as Record<string,unknown>;
 const file=typeof File!=='undefined'&&source.file instanceof File?source.file:null;
 if(file&&Object.hasOwn(source,'customerVisible')&&typeof source.customerVisible!=='boolean')return {code:'SOURCE_INCOMPLETE' as const};
 if(file&&Object.hasOwn(source,'kontext')&&!pendingFileContext(source.kontext))return {code:'SOURCE_INCOMPLETE' as const};
 const text=typeof source.text==='string'&&source.text.trim()?source.text:!file&&!containsBinary(source)?quarantineCanonical(source):null;
 if(!file&&(!text||text.length>20000))return {code:'SOURCE_INCOMPLETE' as const};
 const serialized=quarantineCanonical(raw);if(serialized.length>250000)return {code:'SOURCE_INCOMPLETE' as const};
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serialized))),byte=>byte.toString(16).padStart(2,'0')).join('');
 const capturedAt=typeof source.deviceCapturedAt==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(source.deviceCapturedAt)&&Number.isFinite(Date.parse(source.deviceCapturedAt))&&new Date(source.deviceCapturedAt).toISOString()===source.deviceCapturedAt?source.deviceCapturedAt:new Date().toISOString();
 const id=crypto.randomUUID(),metadata={takeover:{sourceId,deviceId,sha256:hash,originalRecord:serialized},takeoverSourceCanonical:serialized,deviceCapturedAt:capturedAt};
 const original:PendingOriginal=file?{...metadata,kind:'file',id,itemId:crypto.randomUUID(),file,deviceId,captureOrigin:source.captureOrigin==='warenfoto'?'warenfoto':'dokument',...(goodsPhotoContext(source.context)?{context:source.context}:{}),...(pendingFileContext(source.kontext)?{kontext:source.kontext}:{}),...(typeof source.customerVisible==='boolean'?{customerVisible:source.customerVisible}:{})}:{...metadata,kind:'note',id,itemId:id,text:text!,textstand:crypto.randomUUID(),dismissed:[],expectedVersion:0};
 const db=await database(scope);
 return new Promise<{code:'OK';original:PendingOriginal}|{code:'SOURCE_INCOMPLETE'}>((resolve,reject)=>{
  const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),read=store.getAll();let saved:PendingOriginal|undefined;
  read.onsuccess=()=>{
   if(currentScope()!==scope||readCacheScopeMarker()!==login)return;
   const values=read.result as unknown[],current=values.find(isSource);
   if(!current||quarantineCanonical(current)!==serialized)return;
   const previous=values.find(row=>!!row&&typeof row==='object'&&'takeover'in row&&(row as PendingOriginal).takeover?.sourceId===sourceId) as PendingOriginal|undefined;
   if(previous){if(previous.takeover?.sha256===hash)saved=previous;return;}
   const maximum=values.reduce<number>((max,row)=>{const sequence=row&&typeof row==='object'&&'queueSequence'in row?row.queueSequence:undefined;return typeof sequence==='number'&&Number.isSafeInteger(sequence)&&sequence>max?sequence:max;},0);
   if(maximum>=Number.MAX_SAFE_INTEGER){tx.abort();return;}
   original.queueSequence=maximum+1;store.put(original);saved=original;
  };
  tx.oncomplete=()=>{db.close();if(saved){window.dispatchEvent(new Event('kreile-pending-changed'));resolve({code:'OK',original:saved});}else resolve({code:'SOURCE_INCOMPLETE'});};
  tx.onabort=()=>{db.close();reject(Error('OFFLINE_TAKEOVER_STORAGE_ABORTED'));};
 });
}
export async function readPendingEntries(scope:string):Promise<PendingEntry[]> {
 const rows=await transaction<unknown[]>(scope,"readonly",store=>store.getAll());
 return rows.map(value=>{
  if(!value||typeof value!=="object"||Array.isArray(value)||!("id" in value))throw new Error("INTAKE_PENDING_MALFORMED_ENTRY");
  const row=value as Record<string,unknown>;
  const original=row as unknown as PendingOriginal;
  const projectedId="quarantine:"+quarantineKey(row.id);
  const isOriginal=typeof row.id==='string'&&typeof row.itemId==="string"&&(row.kind==="note"&&typeof row.text==="string"&&typeof row.textstand==="string"&&Array.isArray(row.dismissed)&&row.dismissed.every(item=>typeof item==="string")||row.kind==="file"&&typeof row.file==="object"&&row.file!==null&&typeof (row.file as File).arrayBuffer==="function"&&typeof (row.file as File).name==="string");
  const visibilityKnown=row.kind!=='file'||!Object.hasOwn(row,'customerVisible')||typeof row.customerVisible==='boolean';
  const contextKnown=row.kind!=='file'||!Object.hasOwn(row,'kontext')||pendingFileContext(row.kontext);
  if(isOriginal&&visibilityKnown&&contextKnown)return original;
  if(isPendingWorkshopOriginal(row)){
   if(!row.rejection||isWorkshopRejectionReceipt(scope,row,row.rejection))return row;
   return {id:projectedId,kind:'quarantine',capturedAt:'',payload:row};
  }
  if(row.kind==="quarantine"&&typeof row.capturedAt==="string"&&row.payload&&typeof row.payload==="object"&&!Array.isArray(row.payload))return {...row,id:projectedId} as unknown as PendingQuarantine;
  // Read-only quarantine projection: preserve the exact unknown record in its original store.
  return {id:projectedId,kind:"quarantine",capturedAt:"",payload:row};
 });
}
export async function retainQuarantinedPending(scope:string,entry:PendingQuarantine):Promise<void>{
 const db=await database(scope);return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),read=store.get(entry.id);read.onsuccess=()=>{if(read.result?.kind!=='quarantine')store.put(entry);};tx.oncomplete=()=>{db.close();window.dispatchEvent(new Event('kreile-pending-changed'));resolve();};tx.onabort=()=>{db.close();reject(Error('INTAKE_PENDING_STORAGE_ABORTED'));};});
}
export async function readPendingOriginals(scope: string): Promise<PendingOriginal[]> {return (await readPendingEntries(scope)).filter((entry):entry is PendingOriginal=>entry.kind==="file"||entry.kind==="note");}
export async function acknowledgePendingOriginal(scope: string, id: string, textstand?: string,takeoverProof?:Array<IntakeOriginalTakeover&{actorId:string}>): Promise<void> {
  const connection = await database(scope);
  return new Promise((resolve, reject) => {
    const transaction = connection.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    const request = store.get(id);
    request.onsuccess = () => {
      const original = request.result as PendingOriginal | undefined;
      if (!original || (original.kind!=="file"&&original.kind!=="note") || textstand && (original.kind !== "note" || original.textstand !== textstand)) return;
      if(original.takeover){
        const source=original.takeover;
        if(!takeoverProof?.some(proof=>proof.sourceId===source.sourceId&&proof.deviceId===source.deviceId&&proof.sha256===source.sha256&&proof.originalRecord===source.originalRecord&&typeof proof.actorId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(proof.actorId))){transaction.abort();return;}
        const sources=store.getAll();sources.onsuccess=()=>{for(const raw of sources.result as Array<Record<string,unknown>>)if('id'in raw&&'quarantine:'+quarantineKey(raw.id)===source.sourceId){if(quarantineCanonical(raw)!==original.takeoverSourceCanonical){transaction.abort();return;}store.delete(raw.id as IDBValidKey);}};
      }
      store.delete(id);
    };
    transaction.oncomplete = () => { connection.close(); window.dispatchEvent(new Event("kreile-pending-changed")); resolve(); };
    transaction.onerror = () => { connection.close(); reject(new Error("INTAKE_PENDING_ACK_FAILED")); };
    transaction.onabort = () => { connection.close(); reject(new Error("INTAKE_PENDING_ACK_ABORTED")); };
  });
}
/** One receipt predicate for the transport boundary and the actual queue ack. */
export function isPendingWorkshopReceipt(scope:string,entry:PendingWorkshopOriginal,value:unknown):value is PendingWorkshopReceipt{
 const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
 if(!isPendingWorkshopOriginal(entry)||!value||typeof value!=='object'||Array.isArray(value))return false;
 const receipt=value as Record<string,unknown>;
 return receipt.scope===scope&&receipt.clientEventId===entry.id&&typeof receipt.deviceCapturedAt==='string'&&receipt.deviceCapturedAt===entry.deviceCapturedAt&&typeof receipt.eventId==='string'&&uuid.test(receipt.eventId)&&typeof receipt.actorId==='string'&&uuid.test(receipt.actorId);
}
/** Preserving a physical original is not proof of a completed money command. */
export function isPendingWorkshopAcknowledgement(scope:string,entry:PendingWorkshopOriginal,value:unknown):boolean{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const result=value as Record<string,unknown>;
 if(entry.command==='mail.send')return sharedQueue.isMailAcknowledgement(scope,entry,result);
 if(entry.command==='shipment.handover'){
  const ack=result.offlineReceipt;
  if(result.code!=='OK'||result.shipmentCommand!==entry.command||!ack||typeof ack!=='object'||Array.isArray(ack)
   ||!isShipmentGroupReceipt(result.receipt,entry.input,(ack as Record<string,unknown>).actorId)
   ||result.receipt.eventId!==(ack as Record<string,unknown>).eventId||result.receipt.offlineOriginal?.deviceCapturedAt!==entry.deviceCapturedAt)return false;
 }else if(entry.command==='document.deliveryNote'){
  const ack=result.offlineReceipt;
  if(result.code!=='OK'||result.documentCommand!==entry.command||!ack||typeof ack!=='object'||Array.isArray(ack)
   ||!isDeliveryNoteReceipt(result.receipt,entry.input,(ack as Record<string,unknown>).actorId)
   ||result.receipt.eventId!==(ack as Record<string,unknown>).eventId)return false;
 }else if(entry.command==='order.handover'){
  const ack=result.offlineReceipt;
  if(result.code!=='OK'||result.handoverCommand!==entry.command||!ack||typeof ack!=='object'||Array.isArray(ack)
   ||!isManualHandoverCommandReceipt(result.receipt,entry.input,(ack as Record<string,unknown>).actorId)
   ||result.receipt.eventId!==(ack as Record<string,unknown>).eventId)return false;
 }else if(isPendingFinancialOriginal(entry)){
  if(result.code!=='OK'||result.financialCommand!==entry.command)return false;
  if(entry.command==='invoice.issue'){
   const receipt=result.receipt,proof=result.offlineReceipt;
   if(!receipt||typeof receipt!=='object'||Array.isArray(receipt)||!proof||typeof proof!=='object'||Array.isArray(proof))return false;
   const invoice=receipt as Record<string,unknown>,ack=proof as Record<string,unknown>;
   if(invoice.clientEventId!==entry.id||invoice.orderId!==entry.input.orderId||invoice.eventId!==ack.eventId||invoice.issuedBy!==ack.actorId
     ||typeof invoice.invoiceId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(invoice.invoiceId)
     ||typeof invoice.pdfSha256!=='string'||!/^[a-f0-9]{64}$/.test(invoice.pdfSha256))return false;
  }
  if(entry.command==='invoice.cancel'&&entry.input.reissueWithoutShipping){
   const record=(value:unknown):value is Record<string,unknown>=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
   const uuid=(value:unknown)=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
   const cancellation=result.receipt,replacement=result.replacementReceipt,ack=result.offlineReceipt,intent=entry.input.reissueWithoutShipping;
   if(!record(cancellation)||!record(replacement)||!record(ack)||!record(cancellation.reissueWithoutShipping)||!record(replacement.reissue))return false;
   const original=cancellation.reissueWithoutShipping,repaired=replacement.reissue;
   if(cancellation.status!=='cancelled'||replacement.status!=='issued'||cancellation.invoiceId!==entry.input.invoiceId||cancellation.clientEventId!==entry.id
    ||cancellation.eventId!==ack.eventId||cancellation.cancelledBy!==original.confirmedBy
    ||!uuid(cancellation.cancelledBy)||!uuid(replacement.issuedBy)||!uuid(replacement.eventId)||!uuid(replacement.invoiceId)||replacement.invoiceId===cancellation.invoiceId
    ||typeof cancellation.orderId!=='string'||!cancellation.orderId.trim()||cancellation.orderId.length>128
    ||typeof original.orderVersion!=='number'||!Number.isSafeInteger(original.orderVersion)||original.orderVersion<1
    ||original.handoverEventId!==intent.handoverEventId||original.replacementClientEventId!==intent.replacementClientEventId
    ||typeof cancellation.originalPdfSha256!=='string'||!/^[a-f0-9]{64}$/.test(cancellation.originalPdfSha256)||original.originalPdfSha256!==cancellation.originalPdfSha256
    ||replacement.clientEventId!==intent.replacementClientEventId||replacement.orderId!==cancellation.orderId
    ||typeof replacement.orderVersion!=='number'||!Number.isSafeInteger(replacement.orderVersion)||replacement.orderVersion<original.orderVersion
    ||repaired.cancellationEventId!==cancellation.eventId||repaired.confirmedBy!==cancellation.cancelledBy||repaired.repairActorId!==replacement.issuedBy
    ||typeof replacement.pdfSha256!=='string'||!/^[a-f0-9]{64}$/.test(replacement.pdfSha256))return false;
  }
 }else if(result.code!=='OK')return false;
 return isPendingWorkshopReceipt(scope,entry,result.offlineReceipt);
}
/** A command cannot be erased by the legacy file/note acknowledgement. */
export async function acknowledgePendingWorkshopOriginal(scope:string,entry:PendingWorkshopOriginal,receipt:PendingWorkshopReceipt):Promise<boolean>{
 if(entry.command==='mail.send')throw Error('OFFLINE_MAIL_ACKNOWLEDGEMENT_REQUIRED');
 if(!isPendingWorkshopReceipt(scope,entry,receipt))throw Error('OFFLINE_WORKSHOP_RECEIPT_REQUIRED');
 const db=await database(scope);
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),read=store.get(entry.id);let removed=false;
    read.onsuccess=()=>{const current=read.result;if(!isPendingWorkshopOriginal(current)||current.rejection||current.command!==entry.command||current.deviceCapturedAt!==entry.deviceCapturedAt||canonicalJson(current.input)!==canonicalJson(entry.input))return;store.delete(entry.id);removed=true;};
  tx.oncomplete=()=>{db.close();if(removed)window.dispatchEvent(new Event('kreile-pending-changed'));resolve(removed);};
  tx.onabort=()=>{db.close();reject(Error('OFFLINE_WORKSHOP_ACK_ABORTED'));};
 });
}

export async function acknowledgePendingMailOriginal(scope:string,entry:PendingWorkshopOriginal,result:unknown):Promise<boolean>{
 if(!sharedQueue.isMailAcknowledgement(scope,entry,result))return false;
 const removed=await sharedQueue.acknowledgeMail(await database(scope),entry);
 if(removed)window.dispatchEvent(new Event('kreile-pending-changed'));
 return removed;
}

/** PL14Nov10:20: retain the same original, mark a separately proved non-effect.
 * This never calls the business acknowledgement/deletion path. */
export async function retainRejectedWorkshopOriginal(scope:string,entry:PendingWorkshopOriginal,receipt:WorkshopRejectionReceipt):Promise<boolean>{
 if(!isWorkshopRejectionReceipt(scope,entry,receipt))throw Error('OFFLINE_WORKSHOP_REJECTION_PROOF_REQUIRED');
 const db=await database(scope);
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),read=store.get(entry.id);let retained=false;
  read.onsuccess=()=>{const current=read.result;if(!isPendingWorkshopOriginal(current)||current.command!==entry.command||current.deviceCapturedAt!==entry.deviceCapturedAt||canonicalJson(current.input)!==canonicalJson(entry.input))return;
   if(current.rejection&&canonicalJson(current.rejection)!==canonicalJson(receipt)){tx.abort();return;}
   store.put({...current,rejection:receipt});retained=true;};
  tx.oncomplete=()=>{db.close();if(retained)window.dispatchEvent(new Event('kreile-pending-changed'));resolve(retained);};
  tx.onabort=()=>{db.close();reject(Error('OFFLINE_WORKSHOP_REJECTION_STORE_ABORTED'));};
 });
}

/** Read projection only; the original stays under its original key in STORE. */
export function rejectedWorkshopProjection(entry:PendingWorkshopOriginal):PendingQuarantine|null{
 return entry.rejection?{id:'rejected:'+entry.id,kind:'quarantine',capturedAt:entry.deviceCapturedAt!,payload:{reason:'WORKSHOP_REJECTED_WITHOUT_EFFECT',original:entry}}:null;
}

/** PL11:01 producer gate. This is a device reading fence, never server authority.
 * A missing/expired/revoked device stand cannot start a new offline command. */
export async function capturePendingItemFinished(scope:string,enabled:boolean,input:Extract<PendingWorkshopCommand,{command:'item.finished'}>['input']){
 if(!enabled||(input.finished!==true&&!istOrderItemTeilmeldung(input.teilmeldung)
  &&!istOrderItemTeilmeldungKorrektur(input.teilmeldungKorrektur)))return {code:'NETWORK_REQUIRED' as const};
 const {readCacheScopeMarker}=await import('./cacheScopeMarker');
 const login=readCacheScopeMarker();if(!login)return {code:'NETWORK_REQUIRED' as const};
 let state:Awaited<ReturnType<typeof readPendingDeviceStand>>;
 try{state=await readPendingDeviceStand(scope,login);}
 catch{reportProtocolClientError('OFFLINE_WORKSHOP_STAND_UNAVAILABLE');return {code:'NETWORK_REQUIRED' as const};}
 const now=new Date();
 if(state.code!=='OK')return {code:'NETWORK_REQUIRED' as const};
 const age=now.getTime()-Date.parse(state.serverReadAt);
 if(!Number.isFinite(age)||age< -OFFLINE_CLOCK_TOLERANCE_MS||age>=24*60*60*1000||readCacheScopeMarker()!==login)return {code:'NETWORK_REQUIRED' as const};
 const original:PendingWorkshopOriginal={kind:'workshop',command:'item.finished',id:input.clientEventId,itemId:input.orderId,input,deviceCapturedAt:now.toISOString()};
 if(!isPendingWorkshopOriginal(original))throw Error('OFFLINE_WORKSHOP_ORIGINAL_INVALID');
 try{await retainOriginal(scope,original,{loginScope:login,cacheGeneration:state.cacheGeneration,serverReadAt:state.serverReadAt});}
 catch(error){if(error instanceof Error&&error.message==='OFFLINE_WORKSHOP_STAND_STALE')return {code:'NETWORK_REQUIRED' as const};throw error;}
 return {code:'QUEUED' as const};
}
