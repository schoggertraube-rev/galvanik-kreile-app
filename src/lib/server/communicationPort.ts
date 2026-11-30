import {readIntakeMailOriginal,storeGoodsOutNoticeOriginal,type IntakeMailOriginal} from './communicationOriginalPort';
import {reportObservedTechnical} from './actionObservation';
import {readCompletedComplaintMail} from './communicationComplaintPort';
import {quoteCommandContext} from './quoteAuthorization';
import {readIntakeConfirmationMailSource} from './intakeDraftEvents';
import {MAIL_RESEND_COPY} from '@/ui/situationCatalog';
import "server-only";

import { randomUUID,createHash } from "node:crypto";
import {InvoiceMailListChanged,InvoiceAlreadySent,appendCommunicationDocument,communicationDocumentBody,communicationDocumentIntent,readCommunicationDocumentReceipt,assertLegacyQuoteReplacement,type LegacyQuoteReplacement,type CommunicationDocument} from './communicationDocumentPort';
import { sql } from "drizzle-orm";
import type { AuthorizationSnapshot,AuthorizedReadContext } from "@/lib/server/authorization";
import {hasAuthorizationArea,canTransportInvoiceDocument} from '@/lib/server/authorization';
import {INVOICE_DELIVERY_COPY,MAIL_REQUEST_CONFLICT_COPY,COLLECTION_REMINDER_COPY} from '@/ui/situationCatalog';
import {withPrivilegedTenantTransaction,type PrivilegedTenantTransaction} from '@/lib/server/privilegedDb';
import {prepareCollectionReminder,applyCollectionReminderMailEffects,type CollectionReminderMeta} from './collectionReminderPort';
import {
  listMicrosoftGraphInbox,
  readMicrosoftGraphConfigurationStatus,
  sendMicrosoftGraphMail,
  readMicrosoftGraphSentMailByRequest,
  type GraphInboxMessage,
  type GraphMailAttachment,
} from "@/lib/server/microsoftGraph";

type TargetType = "CUSTOMER" | "ORDER";

/** A queued send can be removed only after its existing outgoing message and send event agree. */
export async function readQueuedMailSentEvent(auth:AuthorizationSnapshot,clientRequestId:string,receipt:{threadId:string;messageId:string}){
 const rows=await withPrivilegedTenantTransaction(auth,tx=>tx.execute<{id:string}>(sql`
  SELECT event.id::text
  FROM public.events event
  JOIN public.communication_threads thread ON thread.tenant_id=event.tenant_id AND thread.id::text=event.payload->>'threadId'
  JOIN public.communication_messages message ON message.tenant_id=thread.tenant_id AND message.thread_id=thread.id
  WHERE event.tenant_id=${auth.tenantId} AND event.correlation_id=${clientRequestId}::uuid
    AND event.event_type IN ('COMMUNICATION_MAIL_SENT_V1','COMMUNICATION_DOCUMENT_SENT_V1')
    AND event.status='success' AND event.event_schema_version=1 AND event.user_id::text=${auth.userId}
    AND thread.id::text=${receipt.threadId} AND thread.status='sent' AND thread.created_by=event.user_id
    AND message.id::text=${receipt.messageId} AND message.direction='outgoing' AND message.channel='email'
    AND message.created_by=event.user_id
    AND (event.event_type='COMMUNICATION_DOCUMENT_SENT_V1' OR event.payload->>'messageId'=message.id::text)
  LIMIT 2`));
 return rows.length===1?rows[0].id:null;
}

export type GoodsOutNoticeSource={
  orderId:string;
  goodsOutEventId:string;
  kind:'versandbescheid'|'abholbescheid';
};
type OutgoingMailIds={threadId:string;messageId:string};
type GoodsOutNoticeMailProof=OutgoingMailIds&{eventId:string;customerId:string;recordedAt:Date|string};

function goodsOutNoticeRequestId(tenantId:string,source:GoodsOutNoticeSource):string{
  const bytes=createHash('sha256').update(JSON.stringify([
    'goods-out-notice',tenantId,source.orderId,source.goodsOutEventId,source.kind,
  ])).digest();
  bytes[6]=(bytes[6]&15)|80;
  bytes[8]=(bytes[8]&63)|128;
  const hex=bytes.subarray(0,16).toString('hex');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

async function readGoodsOutNoticeMail(
  auth:AuthorizationSnapshot,source:GoodsOutNoticeSource,transaction?:PrivilegedTenantTransaction,
):Promise<{requestId:string;proof:GoodsOutNoticeMailProof|null}|null>{
  const read=async (tx:PrivilegedTenantTransaction)=>{
    const mode=source.kind==='versandbescheid'?'versand':source.kind==='abholbescheid'?'abholung':null;
    if(!mode)return null;
    const {readGoodsOutReceiptById}=await import('./commands/recordGoodsOutCommand');
    const release=await readGoodsOutReceiptById(tx,auth.tenantId,source.orderId,source.goodsOutEventId);
    if(release?.mode!==mode)return null;
    const requestId=goodsOutNoticeRequestId(auth.tenantId,source);
    const rows=await tx.execute<GoodsOutNoticeMailProof>(sql`
      SELECT event.id::text AS "eventId",thread.id::text AS "threadId",message.id::text AS "messageId",
        thread.customer_id::text AS "customerId",thread.created_at AS "recordedAt"
      FROM public.events event
      JOIN public.communication_threads thread ON thread.tenant_id=event.tenant_id
        AND thread.id::text=event.payload->>'threadId' AND thread.order_id=event.order_id
        AND thread.created_by=event.user_id AND thread.customer_id=event.payload->>'customerId'
      JOIN public.communication_messages message ON message.tenant_id=thread.tenant_id AND message.thread_id=thread.id
        AND message.id::text=event.payload->>'messageId' AND message.created_by=event.user_id
      WHERE event.tenant_id=${auth.tenantId} AND event.order_id=${source.orderId}
        AND event.correlation_id=${requestId}::uuid AND event.event_type='COMMUNICATION_MAIL_SENT_V1'
        AND event.status='success' AND event.event_schema_version=1
        AND event.payload->'goodsOutNotice'->>'goodsOutEventId'=${source.goodsOutEventId}
        AND event.payload->'goodsOutNotice'->>'kind'=${source.kind}
        AND thread.status='sent' AND thread.source=${'MS_GRAPH_OUT:'+requestId}
        AND message.direction='outgoing' AND message.channel='email'
      LIMIT 2
    `);
    return {requestId,proof:rows.length===1?rows[0]:null};
  };
  return transaction?read(transaction):withPrivilegedTenantTransaction(auth,read);
}

/** Closing a notice needs the original outbound proof, regardless of who handles the retry. */
export async function readGoodsOutNoticeMailEvent(
  auth:AuthorizationSnapshot,source:GoodsOutNoticeSource,receipt?:OutgoingMailIds,transaction?:PrivilegedTenantTransaction,
):Promise<string|null>{
  if(!canWrite(auth))return null;
  const result=await readGoodsOutNoticeMail(auth,source,transaction);
  const proof=result?.proof;
  if(!proof||receipt&&(proof.threadId!==receipt.threadId||proof.messageId!==receipt.messageId))return null;
  return proof.eventId;
}

async function readPreparedGoodsOutNotice(auth:AuthorizationSnapshot,source:GoodsOutNoticeSource,requestId:string){
  const rows=await withPrivilegedTenantTransaction(auth,tx=>tx.execute<{original:IntakeMailOriginal|null;contentSha256:string}>(sql`
    SELECT event.payload->'goodsOutNoticeOriginal' AS original,event.payload->>'contentSha256' AS "contentSha256"
    FROM public.events event JOIN public.communication_threads thread ON thread.tenant_id=event.tenant_id
      AND thread.id::text=event.payload->>'threadId' AND thread.order_id=event.order_id AND thread.created_by=event.user_id
    WHERE event.tenant_id=${auth.tenantId} AND event.order_id=${source.orderId} AND event.correlation_id=${requestId}::uuid
      AND event.event_type='COMMUNICATION_MAIL_PREPARED_V1' AND event.status='success'
      AND event.payload->'goodsOutNotice'=${JSON.stringify(source)}::jsonb AND thread.source=${'MS_GRAPH_OUT:'+requestId}
    LIMIT 2`));
  if(!rows.length)return null;
  const {original,contentSha256}=rows[0];
  if(rows.length!==1||!original||original.sha256!==contentSha256)throw Error('GOODS_OUT_NOTICE_ORIGINAL_UNAVAILABLE');
  return readIntakeMailOriginal(original);
}

/** The first send and every retry share a key tied to an immutable goods-out receipt. */
export async function sendGoodsOutNoticeMail(
  auth:AuthorizationSnapshot,input:GoodsOutNoticeSource&{subject:string;body:string;confirmedResend?:true},
  readGraphSettings?:import('./microsoftGraph').GraphReadSettingsSource,
):Promise<Result<CommunicationReceipt&OutgoingMailIds&{mailEventId:string}>>{
  if(!canWrite(auth))return {code:'FORBIDDEN',message:COLLECTION_REMINDER_COPY.forbidden};
  try{
    const source={orderId:input.orderId,goodsOutEventId:input.goodsOutEventId,kind:input.kind};
    const notice=await readGoodsOutNoticeMail(auth,source);
    if(!notice)return {code:'NOT_FOUND',message:COLLECTION_REMINDER_COPY.proofUnavailable};
    if(notice.proof){
      const {eventId,threadId,messageId,customerId,recordedAt}=notice.proof;
      return {code:'OK',data:{mailEventId:eventId,threadId,messageId,customerId,orderId:input.orderId,recordedAt:iso(recordedAt),replayed:true}};
    }
    const original=await readPreparedGoodsOutNotice(auth,source,notice.requestId);
    const message=original??{subject:input.subject,body:input.body};
    const result=await sendCommunicationMail(auth,{
      targetType:'ORDER',targetId:input.orderId,clientRequestId:notice.requestId,
      ...message,confirmedResend:input.confirmedResend,goodsOutNotice:source,
    },readGraphSettings);
    if(result.code!=='OK')return result;
    const {threadId,messageId}=result.data;
    if(!messageId)return {code:'UNAVAILABLE',message:COLLECTION_REMINDER_COPY.proofUnavailable};
    const eventId=await readGoodsOutNoticeMailEvent(auth,source,{threadId,messageId});
    return eventId
      ?{code:'OK',data:{...result.data,messageId,mailEventId:eventId}}
      :{code:'UNAVAILABLE',message:COLLECTION_REMINDER_COPY.proofUnavailable};
  }catch(error){
    logCommunicationFailure('GOODS_OUT_NOTICE_MAIL_FAILED',error);
    return {code:'UNAVAILABLE',message:COLLECTION_REMINDER_COPY.proofUnavailable};
  }
}

export async function readComplaintGoodsReminderContext(auth:AuthorizationSnapshot,orderId:string) {
  if(!hasAuthorizationArea(auth,'kunden'))return null;
  const rows=await withPrivilegedTenantTransaction(auth,tx=>tx.execute<{complaintId:string;version:number;orderId:string;number:string;customerName:string;complaintNumber:string}>(sql`SELECT complaint_id AS "complaintId",version,nacharbeit_auftrag_id AS "orderId",rework_order_number AS number,source_customer_name AS "customerName",nummer AS "complaintNumber" FROM public.v_complaint_rework_context_v1 WHERE tenant_id=${auth.tenantId} AND nacharbeit_auftrag_id=${orderId} AND stand='massnahme_nacharbeit' AND rework_ware='erwartet'`));
  return rows.length===1?rows[0]:null;
}
export async function readComplaintGoodsReminderDates(tx:import('./privilegedDb').PrivilegedTenantTransaction,auth:AuthorizedReadContext,ids:readonly string[]) {
  if(!ids.length||!auth.canReadArea('kunden'))return [];
  return tx.execute<{complaintId:string;sentAt:string}>(sql`SELECT complaint.complaint_id AS "complaintId",max(thread.updated_at)::text AS "sentAt"
    FROM public.v_complaint_rework_context_v1 complaint JOIN public.communication_threads thread ON thread.tenant_id=complaint.tenant_id AND thread.order_id=complaint.nacharbeit_auftrag_id AND thread.customer_id=complaint.customer_id
    JOIN public.communication_messages message ON message.tenant_id=thread.tenant_id AND message.thread_id=thread.id AND message.direction='outgoing' AND message.channel='email' AND message.summary='Reklamation '||complaint.complaint_id||' · Begleitschein'
    WHERE complaint.tenant_id=${auth.tenantId} AND complaint.complaint_id=ANY(ARRAY[${sql.join(ids.map(id=>sql`${id}`),sql`, `)}]::text[]) AND thread.status='sent' AND thread.updated_at>=complaint.rework_ware_since GROUP BY complaint.complaint_id`);
}
type Result<T> = { code: "OK"; data: T } | { code: "FORBIDDEN" | "NOT_FOUND" | "VALIDATION_ERROR" | "CONFLICT" | "IN_KLAERUNG" | "UNAVAILABLE"; message: string;resend?:{requestId:string;label:string};newPrepare?:{requestId:string;previousRequestId:string;checkedAt:string} };
type Target = { customerId: string; orderId: string | null; email: string; label: string;customerName:string };
type ThreadRow = { id: string; customer_id: string | null; order_id: string | null; status: string | null; created_at: Date | string | null;created_by?:string };
type LinkedMessageRow = {
  thread_id: string;
  source: string;
  subject: string | null;
  body: string | null;
  summary: string | null;
  received_at: Date | string | null;
};

function logCommunicationFailure(code: string, error: unknown) {
  console.error(`[${code}]`, error instanceof Error ? error.message : "UNKNOWN_ERROR");
}

export type CommunicationReceipt = { threadId: string; messageId: string | null; customerId: string; orderId: string | null; recordedAt: string; replayed: boolean;sourceRequestId?:string; attachmentsImported?: number; attachmentsSkipped?: number; attachmentWarning?: string };
function canRead(auth: AuthorizationSnapshot) {
  return auth.areas?.includes("mails") === true;
}

function canWrite(auth: AuthorizationSnapshot) {
  return auth.areas?.includes("mails") === true;
}

function validTarget(type: unknown, id: unknown): type is TargetType {
  return (type === "CUSTOMER" || type === "ORDER") && typeof id === "string" && id.trim() === id && id.length >= 1 && id.length <= 128;
}

function iso(value: Date | string | null) {
  const date = value instanceof Date ? value : new Date(value ?? "");
  if (!Number.isFinite(date.getTime())) throw new Error("COMMUNICATION_TIME_INVALID");
  return date.toISOString();
}

async function resolveTarget(auth:AuthorizationSnapshot,type:TargetType,id:string):Promise<Target|null>{return withPrivilegedTenantTransaction(auth,tx=>readCommunicationTargetInTransaction(tx,auth,type,id));}
export async function readCommunicationTargetInTransaction(tx:PrivilegedTenantTransaction,auth:AuthorizationSnapshot,type:TargetType,id:string):Promise<Target|null>{
 if(!validTarget(type,id))return null;
  const rows = type === "CUSTOMER"
      ? await tx.execute<{ customer_id: string; order_id: null; email: string | null; label: string;customer_name:string }>(sql`
          SELECT id AS customer_id, NULL::text AS order_id, email, name AS label,name AS customer_name
          FROM public.customers WHERE tenant_id=${auth.tenantId} AND id=${id} LIMIT 2
        `)
      : await tx.execute<{ customer_id: string; order_id: string; email: string | null; label: string;customer_name:string }>(sql`
          SELECT customer.id AS customer_id, orders.id AS order_id, customer.email,customer.name AS customer_name,
                 concat(orders.order_number, ' · ', customer.name) AS label
          FROM public.orders orders
          JOIN public.customers customer ON customer.id=orders.customer_id AND customer.tenant_id=orders.tenant_id
          WHERE orders.tenant_id=${auth.tenantId} AND orders.id=${id} LIMIT 2
        `);
    if (rows.length !== 1 || !rows[0]) return null;
    const email = rows[0].email?.trim().toLowerCase() ?? "";
    return { customerId: rows[0].customer_id, orderId: rows[0].order_id, email, label: rows[0].label,customerName:rows[0].customer_name };
}
/** Historical correspondence is projected into the intake once, without changing its target. */
export async function readCommunicationImportContext(tx:PrivilegedTenantTransaction,auth:AuthorizationSnapshot,graphId:string){
 const rows=await tx.execute<{customerId:string|null;orderId:string|null}>(sql`SELECT thread.customer_id AS "customerId",thread.order_id AS "orderId" FROM public.communication_threads thread WHERE thread.tenant_id=${auth.tenantId} AND thread.source=${'MS_GRAPH_IN:'+graphId}`);
 if(rows.length>1)throw Error('COMMUNICATION_SOURCE_AMBIGUOUS');
 const previous=rows[0];if(!previous||!previous.customerId&&!previous.orderId)return null;
 const target=await readCommunicationTargetInTransaction(tx,auth,previous.orderId?'ORDER':'CUSTOMER',previous.orderId??previous.customerId!);
 if(!target||previous.customerId&&previous.customerId!==target.customerId)throw Error('COMMUNICATION_LEGACY_TARGET_INVALID');
 return {customerId:target.customerId,orderId:target.orderId};
}

export async function readCommunicationInbox(auth: AuthorizationSnapshot): Promise<Result<GraphInboxMessage[]>> {
  if (!canRead(auth)) return { code: "FORBIDDEN", message: "Der Outlook-Eingang ist für diese Rolle nicht freigegeben." };
  return listMicrosoftGraphInbox();
}

export async function readLinkedCommunicationMessages(
  auth: AuthorizationSnapshot,
  input: { targetType: TargetType; targetId: string },
): Promise<Result<GraphInboxMessage[]>> {
  if (!validTarget(input?.targetType, input?.targetId)) {
    return { code: "VALIDATION_ERROR", message: "Mail-Zuordnung ist ungültig." };
  }
  if (!canRead(auth)) {
    return { code: "FORBIDDEN", message: "Der Outlook-Eingang ist für diese Rolle nicht freigegeben." };
  }
  const target = await resolveTarget(auth, input.targetType, input.targetId).catch((error) => {
    logCommunicationFailure("COMMUNICATION_LINKED_TARGET_READ_FAILED", error);
    return null;
  });
  if (!target) return { code: "NOT_FOUND", message: "Kunde oder Auftrag ist nicht verfügbar." };
  try {
    const rows = await withPrivilegedTenantTransaction(auth, (tx) => tx.execute<LinkedMessageRow>(sql`
      SELECT thread.id::text AS thread_id, thread.source, thread.subject,
        message.body, message.summary, message.created_at AS received_at
      FROM public.communication_threads thread
      JOIN LATERAL (
        SELECT stored.body, stored.summary, stored.created_at
        FROM public.communication_messages stored
        WHERE stored.tenant_id = thread.tenant_id
          AND stored.thread_id = thread.id
          AND stored.direction = 'incoming'
          AND stored.channel = 'email'
        ORDER BY stored.created_at DESC, stored.id DESC
        LIMIT 1
      ) message ON true
      WHERE thread.tenant_id = ${auth.tenantId}
        AND thread.source LIKE 'MS_GRAPH_IN:%'
        AND NOT EXISTS(SELECT 1 FROM public.intake_item canonical WHERE canonical.tenant_id=thread.tenant_id AND canonical.graph_message_id=substring(thread.source FROM 13) AND canonical.kunde_id IS NOT NULL)
        AND ((${input.targetType} = 'ORDER' AND thread.order_id = ${target.orderId})
          OR (${input.targetType} = 'CUSTOMER' AND thread.customer_id = ${target.customerId}))
      ORDER BY message.created_at DESC, thread.id DESC
      LIMIT 25
    `));
    const data = rows.map((row) => {
      const graphMessageId = row.source.slice("MS_GRAPH_IN:".length);
      if (!/^[0-9a-f-]{36}$/i.test(row.thread_id) || !graphMessageId || graphMessageId.length > 1024) {
        throw new Error("COMMUNICATION_LINKED_ROW_INVALID");
      }
      const sender = /^(.+?)\s+<([^<>\s]+)>$/.exec(row.summary?.trim() ?? "");
      const body = row.body?.trim() || "fehlt";
      return {
        id: graphMessageId,
        internetMessageId: null,
        subject: row.subject?.trim() || "fehlt",
        body,
        preview: body,
        senderName: sender?.[1]?.trim() || "fehlt",
        senderAddress: sender?.[2]?.trim() || "fehlt",
        receivedAt: iso(row.received_at),
        hasAttachments: null,
      };
    });
    return { code: "OK", data };
  } catch (error) {
    logCommunicationFailure("COMMUNICATION_LINKED_READ_FAILED", error);
    return { code: "UNAVAILABLE", message: "Zugeordnete Mails konnten nicht sicher geladen werden." };
  }
}

export async function attachInboxMessage(
  auth: AuthorizationSnapshot,
  input: { targetType: TargetType; targetId: string; graphMessageId: string },
  persistedMessage:GraphInboxMessage,
): Promise<Result<CommunicationReceipt>> {
  if (!validTarget(input?.targetType, input?.targetId) || typeof input.graphMessageId !== "string" || input.graphMessageId.length < 1 || input.graphMessageId.length > 1024) {
    return { code: "VALIDATION_ERROR", message: "Mail oder Zuordnung ist ungültig." };
  }
  if (!canWrite(auth)) return { code: "FORBIDDEN", message: "Mails dürfen für diese Rolle nicht zugeordnet werden." };
  const target = await resolveTarget(auth, input.targetType, input.targetId).catch((error) => {
    logCommunicationFailure("COMMUNICATION_TARGET_READ_FAILED", error);
    return null;
  });
  if (!target) return { code: "NOT_FOUND", message: "Kunde oder Auftrag ist nicht verfügbar." };
  const graph = {code:'OK' as const,data:persistedMessage};
  const source = `MS_GRAPH_IN:${graph.data.id}`;
  try {
    const stored = await withPrivilegedTenantTransaction(auth, async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${auth.tenantId}:${source}`}, 0))`);
      const existing = await tx.execute<ThreadRow>(sql`
        SELECT id, customer_id, order_id, status, created_at FROM public.communication_threads
        WHERE tenant_id=${auth.tenantId} AND source=${source} LIMIT 2 FOR UPDATE
      `);
      if (existing.length > 1) throw new Error("COMMUNICATION_SOURCE_AMBIGUOUS");
      if (existing[0]) {
        if (existing[0].customer_id !== target.customerId || existing[0].order_id !== target.orderId) {
          // The app action has already authorized and committed the canonical intake binding.
          // This historical correspondence row is only its projection, never another decision.
          await tx.execute(sql`UPDATE public.communication_threads SET customer_id=${target.customerId},order_id=${target.orderId},updated_at=statement_timestamp() WHERE tenant_id=${auth.tenantId} AND id=${existing[0].id}`);
        }
        return { code: "OK" as const, data: { threadId: existing[0].id, messageId: null, customerId: target.customerId, orderId: target.orderId, recordedAt: iso(existing[0].created_at), replayed: true } };
      }
      const threadId = randomUUID();
      const messageId = randomUUID();
      const threads = await tx.execute<ThreadRow>(sql`
        INSERT INTO public.communication_threads (id, tenant_id, customer_id, order_id, source, subject, status, priority, category, created_by)
        VALUES (${threadId}, ${auth.tenantId}, ${target.customerId}, ${target.orderId}, ${source}, ${graph.data.subject}, 'received', 'normal', 'email', ${auth.userId})
        RETURNING id, customer_id, order_id, status, created_at
      `);
      if (threads.length !== 1 || !threads[0]) throw new Error("COMMUNICATION_THREAD_INSERT_FAILED");
      const messages = await tx.execute<{ id: string }>(sql`
        INSERT INTO public.communication_messages (id, tenant_id, thread_id, direction, channel, body, summary, created_by)
        VALUES (${messageId}, ${auth.tenantId}, ${threadId}, 'incoming', 'email', ${graph.data.body || graph.data.preview}, ${`${graph.data.senderName} <${graph.data.senderAddress}>`}, ${auth.userId})
        RETURNING id
      `);
      if (messages.length !== 1 || messages[0]?.id !== messageId) throw new Error("COMMUNICATION_MESSAGE_INSERT_FAILED");
      return { code: "OK" as const, data: { threadId, messageId, customerId: target.customerId, orderId: target.orderId, recordedAt: iso(threads[0].created_at), replayed: false } };
    });
    if (stored.code !== "OK") return stored;
    return stored;
  } catch (error) {
    logCommunicationFailure("COMMUNICATION_ATTACH_FAILED", error);
    return { code: "UNAVAILABLE", message: "Die Mail konnte nicht sicher am Vorgang abgelegt werden." };
  }
}

export async function sendCommunicationMail(
  auth: AuthorizationSnapshot,
  input: { targetType: TargetType; targetId: string; clientRequestId: string; subject: string; body: string; confirmedResend?:true; allowResend?:boolean;legacyReplaces?:LegacyQuoteReplacement; attachment?: GraphMailAttachment; additionalAttachments?:GraphMailAttachment[]; document?:CommunicationDocument; reconcileInvoice?:(tx:PrivilegedTenantTransaction,threadId:string)=>Promise<void>; collectionReminder?:CollectionReminderMeta; beforePrepare?:(tx:PrivilegedTenantTransaction,recipient:string)=>Promise<boolean>; complaintResult?:{complaintId:string;version:number;kind?:'reminder'};intakeConfirmation?:{outboxId:string;sourceClientEventId:string;original:IntakeMailOriginal};goodsOutNotice?:GoodsOutNoticeSource },
  readGraphSettings?:import('./microsoftGraph').GraphReadSettingsSource,
): Promise<Result<CommunicationReceipt>> {
  if (input?.confirmedResend!==undefined&&input.confirmedResend!==true || !validTarget(input?.targetType, input?.targetId) || typeof input.clientRequestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.clientRequestId) || typeof input.subject !== 'string' || typeof input.body !== 'string' || input.subject.trim().length < 1 || input.subject.length > 500 || input.body.trim().length < 1 || input.body.length > 20_000) {
    return { code: "VALIDATION_ERROR", message: "Empfänger, Betreff oder Nachricht ist ungültig." };
  }
  // The bound 4.8 result mail requires Kunden. It grants no inbox or arbitrary
  // mail access: target, state and version are read from the complaint itself.
  const reminder=input.complaintResult?.kind==='reminder';
  const complaintSummary=input.complaintResult?'Reklamation '+input.complaintResult.complaintId+(reminder?' · Begleitschein':' · Ergebnis'):null;
  let legacyOriginalRecovery=false;
  if(input.document?.kind==='QUOTE'&&!input.attachment&&input.allowResend===false){
    const source=await readCommunicationDocumentReceipt(auth,input,input.document.id);
    legacyOriginalRecovery=source.code==='PENDING'&&source.document.kind==='QUOTE'&&!source.document.original&&source.originalRequestId===input.clientRequestId&&source.document.sha256===input.document.sha256;
  }
  if(input.document&&(!input.attachment&&!legacyOriginalRecovery||!['QUOTE','INVOICE'].includes(input.document.kind)||!Number.isSafeInteger(input.document.version)||input.document.version<1||input.document.kind==='QUOTE'&&(!Number.isSafeInteger(input.document.edition)||input.document.edition<1)||input.attachment&&input.document.sha256!==createHash('sha256').update(input.attachment.bytes).digest('hex')))return {code:'VALIDATION_ERROR',message:'Belegfassung oder PDF-Nachweis ist ungültig.'};
  const bundle=input.document?.kind==='INVOICE'?input.document.bundle??[]:[];
  if(bundle.length!==(input.additionalAttachments?.length??0)||bundle.some((doc,index)=>doc.sha256!==createHash('sha256').update(input.additionalAttachments![index].bytes).digest('hex')))return {code:'VALIDATION_ERROR',message:'Sammel-Belege passen nicht zu den Original-PDFs.'};
  if(input.document?.kind==='INVOICE')input={...input,document:{...input.document,bundle:input.document.bundle??[]}};
  if(input.document?.kind==='INVOICE'&&!canTransportInvoiceDocument(auth)||input.collectionReminder&&input.collectionReminder.moneyRequired!==false&&!hasAuthorizationArea(auth,'zahlungen'))return {code:'FORBIDDEN',message:COLLECTION_REMINDER_COPY.forbidden};
  if(input.document)input={...input,body:communicationDocumentBody(input.body,input.document)};
  let intakeRecipient:string|undefined;
  let intakeSourceActorId=auth.userId;
  let intakeRecoveryAuthorized=false;
  if(input.intakeConfirmation){
    if(hasAuthorizationArea(auth,'mails')){
     const originals=await withPrivilegedTenantTransaction(auth,tx=>tx.execute<{actor:string}>(sql`SELECT prepared.user_id::text AS actor FROM public.events prepared JOIN public.communication_threads thread ON thread.tenant_id=prepared.tenant_id AND thread.id::text=prepared.payload->>'threadId' AND thread.created_by=prepared.user_id
      WHERE prepared.tenant_id=${auth.tenantId} AND prepared.event_type='COMMUNICATION_MAIL_PREPARED_V1' AND prepared.correlation_id=${input.clientRequestId}::uuid AND prepared.payload->'intakeConfirmation'=${JSON.stringify(input.intakeConfirmation)}::jsonb AND prepared.payload->>'targetId'=${input.targetId}`));
     if(originals.length===1){intakeSourceActorId=originals[0].actor;intakeRecoveryAuthorized=true;}
    }
    if(!hasAuthorizationArea(auth,'eingang')&&!intakeRecoveryAuthorized||input.targetType!=='ORDER'||input.document||input.complaintResult||input.collectionReminder||input.clientRequestId!==input.intakeConfirmation.outboxId)return {code:'FORBIDDEN',message:'E-Mails dürfen für diese Rolle nicht versendet werden.'};
    const source=await withPrivilegedTenantTransaction(auth,tx=>readIntakeConfirmationMailSource(tx,{tenantId:auth.tenantId,userId:intakeSourceActorId},{...input.intakeConfirmation!,orderId:input.targetId}));
    if(!source)return {code:'FORBIDDEN',message:'E-Mails dürfen für diese Rolle nicht versendet werden.'};
    const original=await readIntakeMailOriginal(input.intakeConfirmation.original);
    if(original.subject!==input.subject.trim()||original.body!==input.body.trim())return {code:'CONFLICT',message:MAIL_REQUEST_CONFLICT_COPY};
    intakeRecipient=source.recipient.trim().toLowerCase();
  }else if(input.complaintResult){
    const recovery=hasAuthorizationArea(auth,'mails')?await withPrivilegedTenantTransaction(auth,tx=>tx.execute(sql`SELECT prepared.id FROM public.events prepared JOIN public.communication_threads thread ON thread.tenant_id=prepared.tenant_id AND thread.id::text=prepared.payload->>'threadId' AND thread.created_by=prepared.user_id
      WHERE prepared.tenant_id=${auth.tenantId} AND prepared.event_type='COMMUNICATION_MAIL_PREPARED_V1' AND prepared.payload->'complaintResult'=${JSON.stringify(input.complaintResult)}::jsonb AND prepared.payload->>'targetId'=${input.targetId}`)):[];
    if(!hasAuthorizationArea(auth,'kunden')&&recovery.length!==1||input.targetType!=='ORDER')return {code:'FORBIDDEN',message:'Kunde informieren erfordert Kunden.'};
    if(!reminder){try{const sent=await readCompletedComplaintMail(auth,{...input.complaintResult,orderId:input.targetId,subject:input.subject,body:input.body});if(sent)return {code:'OK',data:sent};}catch(error){logCommunicationFailure('COMPLAINT_MAIL_REPLAY_FAILED',error);return error instanceof Error&&error.message==='COMMUNICATION_REPLAY_INTENT_MISMATCH'?{code:'CONFLICT',message:MAIL_REQUEST_CONFLICT_COPY}:{code:'UNAVAILABLE',message:'Reklamationsstand konnte nicht geprüft werden.'};}}
    const context=await withPrivilegedTenantTransaction(auth,tx=>tx.execute(sql`SELECT complaint_id FROM public.v_complaint_rework_context_v1 complaint WHERE tenant_id=${auth.tenantId} AND complaint_id=${input.complaintResult!.complaintId} AND ${reminder?sql`nacharbeit_auftrag_id=${input.targetId}`:sql`source_order_id=${input.targetId}`} AND (
      version=${input.complaintResult!.version} AND ${reminder?sql`stand='massnahme_nacharbeit' AND rework_ware='erwartet'`:sql`stand='kunde_informieren'`} OR EXISTS(
        SELECT 1 FROM public.communication_threads thread JOIN public.communication_messages message ON message.tenant_id=thread.tenant_id AND message.thread_id=thread.id
        WHERE thread.tenant_id=${auth.tenantId} AND thread.source='MS_GRAPH_OUT:'||${input.clientRequestId} AND thread.status='sent' AND thread.order_id=${input.targetId} AND thread.customer_id=complaint.customer_id
        AND message.direction='outgoing' AND message.channel='email' AND message.summary=${complaintSummary}))`)).catch(error=>{logCommunicationFailure('COMPLAINT_MAIL_CONTEXT_FAILED',error);return null;});
    if(!context)return {code:'UNAVAILABLE',message:'Reklamationsstand konnte nicht geprüft werden.'};
    if(context.length!==1)return {code:'CONFLICT',message:'Die Reklamation wurde inzwischen geändert.'};
  } else if (!canWrite(auth)) {
    // PL05:15: Geld authorizes reconciliation of an existing invoice original,
    // never composition of an arbitrary new mail or access to the PDF viewer.
    const invoiceTransport=input.document?.kind==='INVOICE'&&canTransportInvoiceDocument(auth);
    const reminderTransport=input.collectionReminder?.moneyRequired===true&&hasAuthorizationArea(auth,'zahlungen');
    if(!invoiceTransport&&!reminderTransport)return {code:'FORBIDDEN',message:'E-Mails dürfen für diese Rolle nicht versendet werden.'};
    // KORR-RECHTE E3: prices authorizes the first invoice send as well. The root
    // supplies the actual immutable invoice; the existing writer still persists
    // its PREPARE and validates the original under lock before Graph.
    if(!invoiceTransport){
    const prepared=await withPrivilegedTenantTransaction(auth,tx=>tx.execute(sql`SELECT prepared.id FROM public.events prepared
      JOIN public.communication_threads thread ON thread.tenant_id=prepared.tenant_id AND thread.id::text=prepared.payload->>'threadId' AND thread.created_by=prepared.user_id
      WHERE prepared.tenant_id=${auth.tenantId} AND prepared.correlation_id=${input.clientRequestId}::uuid AND ${input.document?sql`prepared.event_type='COMMUNICATION_DOCUMENT_PREPARED_V1'
       AND prepared.payload->'document'=${JSON.stringify(input.document)}::jsonb AND prepared.payload->>'targetType'=${input.targetType} AND prepared.payload->>'targetId'=${input.targetId}`:sql`prepared.event_type='ORDER_COLLECTION_REMINDER_PREPARED_V1' AND prepared.payload->'meta'=${JSON.stringify(input.collectionReminder)}::jsonb AND thread.customer_id=${input.targetId} AND thread.order_id IS NULL`}`));
    if(prepared.length!==1)return {code:'FORBIDDEN',message:'E-Mails dürfen für diese Rolle nicht versendet werden.'};
    }
  }
  if(!input.complaintResult&&readMicrosoftGraphConfigurationStatus().code!=='READY')return {code:'IN_KLAERUNG',message:'Microsoft 365 ist noch nicht für die Preview verbunden.'};
  const target = await resolveTarget(auth, input.targetType, input.targetId).catch((error) => {
    logCommunicationFailure("COMMUNICATION_TARGET_READ_FAILED", error);
    return null;
  });
  if (!target) return { code: "NOT_FOUND", message: "Kunde oder Auftrag ist nicht verfügbar." };
  const currentRecipient=target.email;
  if(intakeRecipient)target.email=intakeRecipient;
  // A physical-mail reconciliation checks the address reserved before Graph,
  // even when the customer record has since been corrected.
  const transport=await withPrivilegedTenantTransaction(auth,tx=>tx.execute<{recipient:string}>(sql`SELECT payload->>'recipient' AS recipient FROM public.events
   WHERE tenant_id=${auth.tenantId} AND event_type='COMMUNICATION_MAIL_PREPARED_V1' AND correlation_id=${input.clientRequestId}::uuid
    AND payload->>'customerId'=${target.customerId}
    AND payload->>'targetType'=${input.targetType} AND payload->>'targetId'=${input.targetId}`));
  if(transport.length>1)return {code:'UNAVAILABLE',message:COLLECTION_REMINDER_COPY.proofUnavailable};
  if(transport.length===1)target.email=transport[0].recipient;
  if (!/^\S+@\S+\.\S+$/.test(target.email)) return { code: "VALIDATION_ERROR", message: "Beim Kunden ist keine gültige E-Mail-Adresse hinterlegt." };
  // PL23:01: reserve the external intent independently of a composer UUID.
  // The body remains outside the business log; its hash binds a same-key retry.
  const originals=input.document?[{id:input.document.id,sha256:input.document.sha256},...bundle.map(document=>({id:document.id,sha256:document.sha256}))]:[input.attachment,...input.additionalAttachments??[]].filter((attachment):attachment is GraphMailAttachment=>!!attachment).map(attachment=>({id:null,sha256:createHash('sha256').update(attachment.bytes).digest('hex')}));
  originals.sort((a,b)=>String(a.id??a.sha256).localeCompare(String(b.id??b.sha256)));
  const intentHash=createHash('sha256').update(JSON.stringify([target.email.trim().toLowerCase(),input.subject.trim(),input.targetType,input.targetId,target.customerId,target.orderId,originals,...(input.complaintResult?[[input.complaintResult.complaintId,input.complaintResult.version,input.complaintResult.kind??'result']]:[]),...(input.intakeConfirmation?[[input.intakeConfirmation.outboxId,input.intakeConfirmation.sourceClientEventId]]:[]),...(input.goodsOutNotice?[['goods-out-notice',input.clientRequestId]]:[])])).digest('hex');
  const contentSha256=createHash('sha256').update(JSON.stringify([input.subject.trim(),input.body.trim()])).digest('hex');
  const source = `MS_GRAPH_OUT:${input.clientRequestId}`;
  let pending: { threadId: string; recordedAt: string; replay?: CommunicationReceipt; recovery?:true;prepareActorId?:string };
  try {
    pending = await withPrivilegedTenantTransaction(auth, async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${auth.tenantId}:mail-intent:${intentHash}`},0))`);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${auth.tenantId}:${source}`}, 0))`);
      const existing = await tx.execute<ThreadRow>(sql`
        SELECT id, customer_id, order_id, status, created_at,created_by::text FROM public.communication_threads
        WHERE tenant_id=${auth.tenantId} AND source=${source} LIMIT 2 FOR UPDATE
      `);
      if (existing.length > 1) throw new Error("COMMUNICATION_SOURCE_AMBIGUOUS");
      if (existing[0]) {
        if (existing[0].customer_id !== target.customerId || existing[0].order_id !== target.orderId) throw new Error("COMMUNICATION_TARGET_MISMATCH");
        const prepared=await tx.execute<{user_id:string;intent:string;content:string}>(sql`SELECT user_id::text,payload->>'intentHash' AS intent,payload->>'contentSha256' AS content FROM public.events
          WHERE tenant_id=${auth.tenantId} AND event_type='COMMUNICATION_MAIL_PREPARED_V1' AND payload->>'threadId'=${existing[0].id} AND correlation_id=${input.clientRequestId}::uuid`);
        if(prepared.length>1||prepared.length===1&&(prepared[0].user_id!==existing[0].created_by||prepared[0].intent!==intentHash||prepared[0].content!==contentSha256))throw Error('COMMUNICATION_REPLAY_INTENT_MISMATCH');
        if (existing[0].status !== "sent") {
          if(prepared.length!==1)throw new Error("COMMUNICATION_OUTCOME_UNCLEAR");
          return {threadId:existing[0].id,recordedAt:iso(existing[0].created_at),recovery:true as const,prepareActorId:prepared[0].user_id};
        }
        if(input.collectionReminder){
         const proof=await tx.execute(sql`SELECT id FROM public.events WHERE tenant_id=${auth.tenantId} AND event_type='ORDER_COLLECTION_REMINDER_SENT_V1' AND user_id=${existing[0].created_by}::uuid AND payload->>'threadId'=${existing[0].id} AND payload->>'intent'=${input.collectionReminder.intent}`);
         if(proof.length!==1)throw Error('COMMUNICATION_REPLAY_INTENT_MISMATCH');
        }
        if(input.document){const proof=await tx.execute(sql`SELECT id FROM public.events WHERE tenant_id=${auth.tenantId} AND event_type='COMMUNICATION_DOCUMENT_SENT_V1' AND payload->>'threadId'=${existing[0].id} AND payload->>'intent'=${communicationDocumentIntent(input,input.document)}`);if(proof.length!==1)throw Error('COMMUNICATION_DOCUMENT_REPLAY_INTENT_MISMATCH');}
        {
          const confirmed=await tx.execute<{id:string}>(sql`SELECT message.id FROM public.communication_messages message JOIN public.communication_threads thread ON thread.tenant_id=message.tenant_id AND thread.id=message.thread_id
            WHERE message.tenant_id=${auth.tenantId} AND message.thread_id=${existing[0].id} AND message.direction='outgoing' AND message.channel='email'
            AND (${complaintSummary===null} OR message.summary=${complaintSummary}) AND message.body=${input.body.trim()} AND thread.subject=${input.subject.trim()}`);
          if(confirmed.length!==1)throw Error('COMMUNICATION_REPLAY_INTENT_MISMATCH');
          return { threadId: existing[0].id, recordedAt: iso(existing[0].created_at), replay: { threadId: existing[0].id, messageId: confirmed[0].id, customerId: target.customerId, orderId: target.orderId, recordedAt: iso(existing[0].created_at), replayed: true } };
        }
      }
      if(input.legacyReplaces){if(!input.document)throw Error('LEGACY_QUOTE_REPLACEMENT_INVALID');await assertLegacyQuoteReplacement(tx,auth,input,input.document,input.legacyReplaces);}
      if(input.complaintResult&&input.complaintResult.kind!=='reminder'){
        const purpose=input.complaintResult;
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('complaint-result-mail:'||${auth.tenantId}||':'||${purpose.complaintId}||':'||${purpose.version}::text,0))`);
        const reserved=await tx.execute<{actor:string;intent:string;content:string;status:string}>(sql`SELECT prepared.user_id::text AS actor,prepared.payload->>'intentHash' AS intent,prepared.payload->>'contentSha256' AS content,thread.status
          FROM public.events prepared JOIN public.communication_threads thread ON thread.tenant_id=prepared.tenant_id AND thread.id::text=prepared.payload->>'threadId'
          WHERE prepared.tenant_id=${auth.tenantId} AND prepared.event_type='COMMUNICATION_MAIL_PREPARED_V1'
           AND prepared.payload->'complaintResult'->>'complaintId'=${purpose.complaintId} AND prepared.payload->'complaintResult'->>'version'=${String(purpose.version)}
           AND coalesce(prepared.payload->'complaintResult'->>'kind','result')='result' LIMIT 2`);
        if(reserved.length&&(reserved.length!==1||reserved[0].actor!==auth.userId&&!hasAuthorizationArea(auth,'mails')||reserved[0].intent!==intentHash||reserved[0].content!==contentSha256||reserved[0].status==='sent'))throw Error('COMMUNICATION_REPLAY_INTENT_MISMATCH');
      }
      const unresolved=await tx.execute<{id:string;actor:string;request_id:string;content:string;thread_id:string;created_at:Date}>(sql`SELECT prepared.id,prepared.user_id::text AS actor,prepared.correlation_id::text AS request_id,prepared.payload->>'contentSha256' AS content,thread.id::text AS thread_id,thread.created_at FROM public.events prepared
        LEFT JOIN public.communication_threads thread ON thread.tenant_id=prepared.tenant_id AND thread.id::text=prepared.payload->>'threadId'
        WHERE prepared.tenant_id=${auth.tenantId} AND prepared.event_type='COMMUNICATION_MAIL_PREPARED_V1' AND prepared.payload->>'intentHash'=${intentHash} AND prepared.correlation_id::text IS DISTINCT FROM ${input.legacyReplaces?.requestId??null}
          AND (thread.status IS DISTINCT FROM 'sent' OR NOT EXISTS(SELECT 1 FROM public.events sent
            WHERE sent.tenant_id=prepared.tenant_id AND sent.event_type IN('COMMUNICATION_MAIL_SENT_V1','COMMUNICATION_DOCUMENT_SENT_V1')
              AND sent.user_id=prepared.user_id AND sent.payload->>'threadId'=prepared.payload->>'threadId')) LIMIT 2`);
      if(unresolved.length){
        const prior=unresolved[0];
        if(unresolved.length!==1||prior.content!==contentSha256||!prior.thread_id||input.document||input.collectionReminder||input.goodsOutNotice)throw Error('COMMUNICATION_OUTCOME_UNCLEAR');
        if(input.confirmedResend&&input.clientRequestId!==prior.request_id)throw Error('COMMUNICATION_REPLAY_INTENT_MISMATCH');
        input={...input,clientRequestId:prior.request_id};
        return {threadId:prior.thread_id,recordedAt:iso(prior.created_at),recovery:true as const,prepareActorId:prior.actor};
      }
      if(input.confirmedResend)throw Error('COMMUNICATION_REPLAY_INTENT_MISMATCH');
      if(input.intakeConfirmation&&!await readIntakeConfirmationMailSource(tx,{tenantId:auth.tenantId,userId:intakeSourceActorId},{...input.intakeConfirmation,orderId:input.targetId},true))throw Error('COMMUNICATION_REPLAY_INTENT_MISMATCH');
      if(readMicrosoftGraphConfigurationStatus().code!=='READY')throw Error('COMMUNICATION_NOT_CONFIGURED');
      if((input.document&&!input.beforePrepare)||(input.beforePrepare&&!await input.beforePrepare(tx,target.email)))throw Error('COMMUNICATION_DOCUMENT_SNAPSHOT_CHANGED');
      const threadId = randomUUID();
      const rows = await tx.execute<ThreadRow>(sql`
        INSERT INTO public.communication_threads (id, tenant_id, customer_id, order_id, source, subject, status, priority, category, created_by)
        VALUES (${threadId}, ${auth.tenantId}, ${target.customerId}, ${target.orderId}, ${source}, ${input.subject.trim()}, 'pending', 'normal', 'email', ${auth.userId})
        RETURNING id, customer_id, order_id, status, created_at
      `);
      if (rows.length !== 1 || !rows[0]) throw new Error("COMMUNICATION_THREAD_INSERT_FAILED");
      const goodsOutNoticeOriginal=input.goodsOutNotice
        ?await storeGoodsOutNoticeOriginal(auth,input.clientRequestId,input)
        :undefined;
      const prepBytes=createHash('sha256').update('communication-mail-prepared:'+auth.tenantId+':'+input.clientRequestId).digest();prepBytes[6]=(prepBytes[6]&15)|80;prepBytes[8]=(prepBytes[8]&63)|128;
      const hex=prepBytes.subarray(0,16).toString('hex'),prepareKey=`${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
      const proof=await tx.execute(sql`INSERT INTO public.events(id,tenant_id,order_id,event_type,description,payload,status,user_id,client_event_id,correlation_id,event_schema_version,created_at)
        VALUES(${randomUUID()},${auth.tenantId},${target.orderId},'COMMUNICATION_MAIL_PREPARED_V1','COMMUNICATION_MAIL_PREPARED_V1',${JSON.stringify({threadId,clientRequestId:input.clientRequestId.toLowerCase(),targetType:input.targetType,targetId:input.targetId,customerId:target.customerId,orderId:target.orderId,recipient:target.email,intentHash,contentSha256,documents:originals,...(input.complaintResult?{complaintResult:input.complaintResult}:{}),...(input.intakeConfirmation?{intakeConfirmation:input.intakeConfirmation}:{}),...(input.legacyReplaces?{legacyReplaces:input.legacyReplaces}:{}),...(input.goodsOutNotice?{goodsOutNotice:input.goodsOutNotice,goodsOutNoticeOriginal}:{})})}::jsonb,'success',${auth.userId}::uuid,${prepareKey}::uuid,${input.clientRequestId}::uuid,1,statement_timestamp() AT TIME ZONE 'UTC') RETURNING id`);
      if(proof.length!==1)throw Error('COMMUNICATION_MAIL_PREPARE_PROOF_MISSING');
      if(input.document)await appendCommunicationDocument(tx,auth,input,input.document,threadId,'prepared');
      if(input.collectionReminder)await prepareCollectionReminder(tx,auth,input.collectionReminder,{threadId,clientRequestId:input.clientRequestId,body:input.body});
      return { threadId, recordedAt: iso(rows[0].created_at) };
    });
  } catch (error) {
    logCommunicationFailure("COMMUNICATION_SEND_PREPARE_FAILED", error);
    if(error instanceof Error&&error.message==='INVOICE_EXPECTED_LIST_INVALID'&&input.document?.kind==='INVOICE')return {code:'VALIDATION_ERROR',message:INVOICE_DELIVERY_COPY.expectedListMissing(input.document.number)};
    if(error instanceof InvoiceMailListChanged)return {code:'VALIDATION_ERROR',message:INVOICE_DELIVERY_COPY.listChanged(error.number,error.added)};
    if(error instanceof InvoiceAlreadySent)return {code:'CONFLICT',message:error.delivery==='manual_handover'?INVOICE_DELIVERY_COPY.alreadyHandedOver(error.number,error.sentOn):INVOICE_DELIVERY_COPY.alreadySent(error.number,error.sentOn)};
    if(error instanceof Error&&error.message==='COMMUNICATION_DOCUMENT_SNAPSHOT_CHANGED')return {code:'VALIDATION_ERROR',message:'Beleg oder Auftragsstand wurde seit der PDF-Erstellung geändert. Es wurde nichts gesendet. Aktuellen Beleg erneut wählen.'};
    if(error instanceof Error&&error.message==='COMMUNICATION_NOT_CONFIGURED')return {code:'IN_KLAERUNG',message:'Microsoft 365 ist noch nicht für die Preview verbunden.'};
    if(error instanceof Error&&error.message==='COMMUNICATION_REPLAY_INTENT_MISMATCH')return {code:'CONFLICT',message:MAIL_REQUEST_CONFLICT_COPY};
    if(error instanceof Error&&error.message.startsWith('COLLECTION_REMINDER_'))return {code:'CONFLICT',message:COLLECTION_REMINDER_COPY.preparedConflict};
    return { code: error instanceof Error && error.message === "COMMUNICATION_OUTCOME_UNCLEAR" ? "CONFLICT" : "UNAVAILABLE", message: error instanceof Error && error.message === "COMMUNICATION_OUTCOME_UNCLEAR" ? "Der Ausgang dieses Versands ist ungeklärt. Nicht erneut senden; zuerst im Outlook-Ausgang prüfen." : "Der Mailversand konnte nicht sicher vorbereitet werden." };
  }
  if (pending.replay) return { code: "OK", data: pending.replay };
  let sentItemsEvidence:{graphMessageId:string;internetMessageId:string;clientRequestId:string|null;sentAt:string}|undefined;
  let resendConfirmationId:string|undefined;
  if(pending.recovery){
    const proof=await readMicrosoftGraphSentMailByRequest({clientRequestId:input.clientRequestId,recipient:target.email,preparedAt:pending.recordedAt},undefined,undefined,readGraphSettings);
    if(proof.code!=='OK')return {code:'CONFLICT',message:COLLECTION_REMINDER_COPY.unclear};
    if('notFound'in proof.data){
      const confirmation=await withPrivilegedTenantTransaction(auth,async tx=>{
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${auth.tenantId}:mail-intent:${intentHash}`},0))`);
        const state=await tx.execute<{eligible:boolean;attempts:number;checked_at:string}>(sql`SELECT statement_timestamp()::text AS checked_at,
         statement_timestamp()>=(coalesce(resends.last_at,prepared.created_at) AT TIME ZONE 'UTC')+interval '10 minutes' AS eligible,resends.attempts
         FROM public.events prepared JOIN public.communication_threads thread ON thread.tenant_id=prepared.tenant_id AND thread.id::text=prepared.payload->>'threadId'
         CROSS JOIN LATERAL (SELECT count(*)::integer AS attempts,max(confirmed.created_at) AS last_at FROM public.events confirmed WHERE confirmed.tenant_id=prepared.tenant_id AND confirmed.event_type='COMMUNICATION_MAIL_RESEND_CONFIRMED_V1' AND confirmed.correlation_id=prepared.correlation_id) resends
         WHERE prepared.tenant_id=${auth.tenantId} AND prepared.event_type='COMMUNICATION_MAIL_PREPARED_V1' AND prepared.correlation_id=${input.clientRequestId}::uuid
          AND prepared.user_id=thread.created_by AND prepared.user_id=${pending.prepareActorId??auth.userId}::uuid AND prepared.payload->>'intentHash'=${intentHash} AND prepared.payload->>'contentSha256'=${contentSha256}
          AND thread.status IN('pending','failed') AND thread.id=${pending.threadId} FOR UPDATE OF thread`);
        if(state.length!==1||!state[0].eligible)return {available:false};
        if(input.allowResend===false)return {available:false,...(legacyOriginalRecovery&&quoteCommandContext(auth).capabilities.canReadQuote?{newPrepare:{requestId:randomUUID(),previousRequestId:input.clientRequestId,checkedAt:state[0].checked_at}}:{})};
        const recipientChanged=target.email!==currentRecipient;
        // A confirmed invoice retry must report a recorded paper handover even if the address changed.
        if(recipientChanged&&!(input.confirmedResend&&input.document?.kind==='INVOICE'))return {available:false};
        if(input.document?.kind==='INVOICE'){
          for(const invoice of [input.document,...input.document.bundle??[]].sort((a,b)=>a.id.localeCompare(b.id))){
            const [current]=await tx.execute<{status:string}>(sql`SELECT status FROM public.invoices WHERE tenant_id=${auth.tenantId} AND id=${invoice.id}::uuid FOR UPDATE`);
            if(current?.status==='cancelled')return {available:false,canceled:invoice.number};
          }
        }
        if(input.document?.kind==='INVOICE'&&!canTransportInvoiceDocument(auth))return {available:false};
        try{
          if((input.document||input.collectionReminder)&&(!input.beforePrepare||!await input.beforePrepare(tx,target.email)))return {available:false};
        }catch(error){
          if(error instanceof InvoiceAlreadySent&&error.delivery==='manual_handover'){
            return {available:false,handedOver:{number:error.number,sentOn:error.sentOn}};
          }
          throw error;
        }
        if(recipientChanged)return {available:false};
        if(!input.confirmedResend)return {available:true};
        const rows=await tx.execute<{id:string}>(sql`INSERT INTO public.events(id,tenant_id,order_id,event_type,description,payload,status,user_id,client_event_id,correlation_id,event_schema_version,created_at)
          VALUES(${randomUUID()},${auth.tenantId},${target.orderId},'COMMUNICATION_MAIL_RESEND_CONFIRMED_V1','Versand unklar',${JSON.stringify({threadId:pending.threadId,originalRequestId:input.clientRequestId,intentHash,attempt:state[0].attempts+1,prepareActorId:pending.prepareActorId??auth.userId,clickedBy:auth.userId,reason:'nicht_im_postausgang_gefunden'})}::jsonb,'success',${auth.userId}::uuid,${randomUUID()}::uuid,${input.clientRequestId}::uuid,1,statement_timestamp() AT TIME ZONE 'UTC') RETURNING id`);
        if(rows.length!==1)throw Error('COMMUNICATION_RESEND_CONFIRMATION_NOT_SAVED');
        const changed=await tx.execute(sql`UPDATE public.communication_threads SET status='pending' WHERE tenant_id=${auth.tenantId} AND id=${pending.threadId} AND status IN('pending','failed') RETURNING id`);
        if(changed.length!==1)throw Error('COMMUNICATION_RESEND_STATE_CHANGED');
        return {available:true,id:rows[0].id};
      });
      if(confirmation.handedOver)return {code:'CONFLICT',message:INVOICE_DELIVERY_COPY.alreadyHandedOver(confirmation.handedOver.number,confirmation.handedOver.sentOn)};
      if(!confirmation.id)return {code:'CONFLICT',message:confirmation.canceled?MAIL_RESEND_COPY.canceled(confirmation.canceled):COLLECTION_REMINDER_COPY.unclear,...(confirmation.available?{resend:{requestId:input.clientRequestId,label:MAIL_RESEND_COPY.confirm(target.customerName)}}:{}),...('newPrepare'in confirmation&&confirmation.newPrepare?{newPrepare:confirmation.newPrepare}:{})};
      resendConfirmationId=confirmation.id;
    }else sentItemsEvidence=proof.data;
  }
  if(!pending.recovery||resendConfirmationId){
  const sent = await sendMicrosoftGraphMail({ to: target.email, subject: input.subject.trim(), body: input.body.trim(), attachment: input.attachment,additionalAttachments:input.additionalAttachments, replyToMessageId: input.document?.source?.graphMessageId,clientRequestId:input.clientRequestId });
  // PREPARE has committed the exact content hash before Graph is called. A lost
  // provider response is unknown, never a claim that the physical mail failed.
  if(sent.code==='OK'||sent.code==='UNAVAILABLE')await reportObservedTechnical({type:'external',command:'sendCommunicationMail',subject:{type:target.orderId?'order':'customer',id:target.orderId??target.customerId},dienst:'microsoft365',ergebnis:sent.code==='OK'?'ok':'unklar',original:{ref:pending.threadId,sha256:contentSha256}});
  if (sent.code !== "OK") {
    await withPrivilegedTenantTransaction(auth, (tx) => tx.execute(sql`
      UPDATE public.communication_threads SET status='failed', updated_at=statement_timestamp()
      WHERE tenant_id=${auth.tenantId} AND id=${pending.threadId} AND status='pending'
    `)).catch((error) => {
      logCommunicationFailure("COMMUNICATION_SEND_FAILURE_STATUS_WRITE_FAILED", error);
      return undefined;
    });
    return sent;
  }
  }
  try {
    const messageId = randomUUID();
    const originalActorId=pending.prepareActorId??auth.userId;
    await withPrivilegedTenantTransaction(auth, async (tx) => {
      const updated = await tx.execute<{ id: string }>(sql`
        UPDATE public.communication_threads SET status='sent', updated_at=statement_timestamp()
        WHERE tenant_id=${auth.tenantId} AND id=${pending.threadId} AND (status='pending' OR ${pending.recovery===true} AND status='failed') RETURNING id
      `);
      if (updated.length !== 1) throw new Error("COMMUNICATION_THREAD_FINALIZE_FAILED");
      const messages = await tx.execute<{ id: string }>(sql`
        INSERT INTO public.communication_messages (id, tenant_id, thread_id, direction, channel, body, summary, created_by)
        VALUES (${messageId}, ${auth.tenantId}, ${pending.threadId}, 'outgoing', 'email', ${input.body.trim()}, ${complaintSummary??(input.attachment ? `Anhang: ${input.attachment.filename}` : 'Ohne Anhang')}, ${pending.prepareActorId??auth.userId}) RETURNING id
      `);
      if (messages.length !== 1 || messages[0]?.id !== messageId) throw new Error("COMMUNICATION_MESSAGE_INSERT_FAILED");
      const recoveredInvoice=input.document?.kind==='INVOICE';
      if(input.document&&!recoveredInvoice)await appendCommunicationDocument(tx,auth,input,input.document,pending.threadId,'sent',undefined,pending.prepareActorId??auth.userId);
      else{
        const bytes=createHash('sha256').update('communication-mail-sent:'+auth.tenantId+':'+input.clientRequestId).digest();
        bytes[6]=(bytes[6]&15)|80;bytes[8]=(bytes[8]&63)|128;
        const h=bytes.subarray(0,16).toString('hex'),key=`${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
        const sentReceipt=await tx.execute<{id:string}>(sql`INSERT INTO public.events(id,tenant_id,order_id,event_type,description,payload,status,user_id,client_event_id,correlation_id,event_schema_version,created_at)
          VALUES(${randomUUID()},${auth.tenantId},${target.orderId},'COMMUNICATION_MAIL_SENT_V1','E-Mail versendet',${JSON.stringify({threadId:pending.threadId,messageId,prepareActorId:pending.prepareActorId??auth.userId,clickedBy:auth.userId,customerId:target.customerId,orderId:target.orderId,...(input.goodsOutNotice?{goodsOutNotice:input.goodsOutNotice}:{}),...(sentItemsEvidence?{sentItemsEvidence}:{}),...(resendConfirmationId?{resendConfirmationId}:{}),...(recoveredInvoice?{documentReconciliation:{originalDocument:input.document},...(!sentItemsEvidence?{graphAcceptedRequestId:input.clientRequestId}:{})}:{}),contentSha256:createHash('sha256').update(JSON.stringify([input.subject.trim(),input.body.trim()])).digest('hex')})}::jsonb,'success',${originalActorId},${key}::uuid,${input.clientRequestId}::uuid,1,statement_timestamp() AT TIME ZONE 'UTC') RETURNING id`);
        if(sentReceipt.length!==1)throw Error('COMMUNICATION_SENT_RECEIPT_NOT_SAVED');
      }
      if(recoveredInvoice){if(!input.reconcileInvoice)throw Error('COMMUNICATION_RECONCILIATION_COMPOSER_MISSING');await input.reconcileInvoice(tx,pending.threadId);}
      if(input.collectionReminder)await applyCollectionReminderMailEffects(tx,auth,input.collectionReminder,pending.threadId,messageId,input.clientRequestId);
    });
    return { code: "OK", data: { threadId: pending.threadId, messageId, customerId: target.customerId, orderId: target.orderId, recordedAt: pending.recordedAt, replayed: pending.recovery===true&&!resendConfirmationId,...(input.complaintResult?{sourceRequestId:input.clientRequestId}:{}) } };
  } catch (error) {
    logCommunicationFailure("COMMUNICATION_SEND_FINALIZE_FAILED", error);
    return { code: "UNAVAILABLE", message: "Microsoft 365 hat die Mail angenommen, die lokale Vorgangskopie ist aber noch nicht sicher bestätigt. Nicht erneut senden." };
  }
}
