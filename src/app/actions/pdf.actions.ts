"use server";

import {observeAction,subjectForAction} from '@/modules/logging/server-public';
import {readLoggingSettings} from '@/modules/fundament/server-public';
import "server-only";

import { renderToBuffer } from "@react-pdf/renderer";
import { sql } from "drizzle-orm";
import QRCode from "qrcode";
import { headers } from "next/headers";
import { createOrderLabelPdfDocument } from "@/lib/pdf/OrderLabel";
import { normaliseOrderPositionUnit, orderPositionUnitLabel } from "@/lib/orderPositionContract";
import {createStorageLetterPdfDocument} from '@/lib/pdf/StorageLetterDocument';
import {createHash} from 'node:crypto';
import {COLLECTION_REMINDER_COPY} from '@/ui/situationCatalog';

export async function previewStorageLetterAction(input:unknown){
 return observeAction('previewStorageLetterAction',subjectForAction('previewStorageLetterAction',input),async()=>{
 const {storageLetterRequestValid,readStorageLetterPreview}=await import('@/lib/server/storageLetterRead');
 const {resolveAuthorization,hasAuthorizationArea}=await import('@/lib/server/authorization');
 const auth=await resolveAuthorization();if(!auth.ok)return {code:'UNAUTHENTICATED' as const,message:auth.message};
 if(!hasAuthorizationArea(auth.data,'auftraege')||!hasAuthorizationArea(auth.data,'mails'))return {code:'FORBIDDEN' as const,message:COLLECTION_REMINDER_COPY.forbidden};
 if(!storageLetterRequestValid(input))return {code:'VALIDATION_ERROR' as const,message:COLLECTION_REMINDER_COPY.invalid};
 try{
  const [{getOrdersDb},{readShippingSettings,readCompanyLetterSettings},{readCustomerProfile},{withPrivilegedTenantTransaction}]=await Promise.all([import('@/app/actions/orders.actions'),import('@/modules/fundament/server-public'),import('@/modules/customers/server-public'),import('@/lib/server/privilegedDb')]);
  const [orders,settings]=await Promise.all([getOrdersDb(),readShippingSettings({tenantId:auth.data.tenantId,actorId:auth.data.userId,canRead:true})]);
  if(!orders.ok||settings.code!=='OK')return {code:'UNAVAILABLE' as const,message:COLLECTION_REMINDER_COPY.unavailable};
  const preview=await readStorageLetterPreview(auth.data,input,orders.data,settings.settings,{readCustomer:()=>withPrivilegedTenantTransaction(auth.data,tx=>readCustomerProfile(tx,auth.data.tenantId,input.customerId)),readCompany:()=>readCompanyLetterSettings({tenantId:auth.data.tenantId,actorId:auth.data.userId,canRead:true})});if(preview.code!=='OK')return preview;
  const pdf=Buffer.from(await renderToBuffer(createStorageLetterPdfDocument(preview.data.snapshot)));
  if(!pdf.length)throw Error('STORAGE_LETTER_PDF_EMPTY');
  return {code:'OK' as const,data:{...preview.data,pdfBase64:pdf.toString('base64'),pdfSha256:createHash('sha256').update(pdf).digest('hex'),filename:'Lagerfrist-'+input.clientKey+'.pdf',sent:false as const}};
 }catch(error){console.error('[STORAGE_LETTER_PREVIEW_FAILED]',error instanceof Error?error.message:'UnknownError');return {code:'UNAVAILABLE' as const,message:COLLECTION_REMINDER_COPY.proofUnavailable};}

 },readLoggingSettings);
}
export async function prepareStoragePostalLetterAction(input:unknown){
 return observeAction('prepareStoragePostalLetterAction',subjectForAction('prepareStoragePostalLetterAction',input),async()=>{
 const [{storageLetterRequestValid},{readStoragePostalReceipt,prepareStoragePostalLetter},{customerCountryLabel}]=await Promise.all([
  import('@/lib/server/storageLetterRead'),import('@/lib/server/storagePostalPort'),import('@/modules/customers/public'),
 ]);
 const {resolveAuthorization,hasAuthorizationArea}=await import('@/lib/server/authorization');
 const auth=await resolveAuthorization();if(!auth.ok)return {code:'UNAUTHENTICATED' as const,message:auth.message};
 if(!hasAuthorizationArea(auth.data,'auftraege')||!hasAuthorizationArea(auth.data,'mails'))return {code:'FORBIDDEN' as const,message:COLLECTION_REMINDER_COPY.forbidden};
 if(!storageLetterRequestValid(input))return {code:'VALIDATION_ERROR' as const,message:COLLECTION_REMINDER_COPY.invalid};
 const prior=await readStoragePostalReceipt(auth.data,input);if(prior.code!=='NOT_FOUND')return prior;
 const preview=await previewStorageLetterAction(input);if(preview.code!=='OK')return preview;
 if(preview.data.channel!=='postal')return {code:'CONFLICT' as const,message:COLLECTION_REMINDER_COPY.postalMailPresent};
 try{
  const [{createOrderHandoverTask},{recordIntakeTaskEffect},{readCustomerProfile}]=await Promise.all([import('@/modules/tasks/server-public'),import('@/modules/eingang/server-public'),import('@/modules/customers/server-public')]);
  const data=preview.data,pdf=Buffer.from(await renderToBuffer(createStorageLetterPdfDocument(data.snapshot,false)));
  const meta:import('@/lib/server/collectionReminderPort').CollectionReminderMeta={stage:'E4',customerId:input.customerId,handover:input.handover,dueDate:data.snapshot.date,stageKey:data.clientKey,intent:createHash('sha256').update(JSON.stringify([data.clientKey,data.snapshot.body])).digest('hex'),orders:data.orders,storageDeadline:data.snapshot.deadline,storageOrigin:{callTaskId:data.callTaskId,appointmentEventId:data.appointmentEventId,replyEventId:data.replyEventId,freezes:data.freezes}};
  return prepareStoragePostalLetter(auth.data,input,meta,data.snapshot,pdf,data.settingsUpdatedAt,{customerCurrent:async tx=>{
   const customer=await readCustomerProfile(tx,auth.data.tenantId,input.customerId,true),r=data.snapshot.recipient;
   return !!customer&&!customer.email?.trim()&&customer.name===r.name&&[customer.street,customer.houseNumber].filter(Boolean).join(' ')===r.street&&customer.zipCode===r.zip&&customer.city===r.city&&customerCountryLabel(customer.country)===r.country;
  },createTask:(tx,value)=>createOrderHandoverTask(tx,auth.data,value,{effect:(writeTx,actor,effect)=>recordIntakeTaskEffect(writeTx,actor,effect,readCustomerProfile)})});
 }catch(error){console.error('[STORAGE_POSTAL_LETTER_PREPARE_FAILED]',error instanceof Error?error.message:'UnknownError');return {code:'UNAVAILABLE' as const,message:COLLECTION_REMINDER_COPY.proofUnavailable};}

 },readLoggingSettings);
}

type OrderLabelRow = {
  id: string;
  order_number: string;
  customer_name: string;
  customer_number: string | null;
  due_date: string | null;
  intake_date: string | null;
  positions: unknown;
};

type LabelPosition = { id?: string; quantity: string | number; unit: string | null };

function singleOrderId(orderIds: string | string[]): string {
  const values = Array.isArray(orderIds) ? orderIds : [orderIds];
  if (values.length !== 1 || typeof values[0] !== "string" || !values[0].trim() || values[0] !== values[0].trim() || values[0].length > 128) {
    throw new Error("LABEL_INPUT_INVALID");
  }
  return values[0];
}

function labelPositions(value: unknown, selectedId?:string) {
  let positions = value;
  if (typeof positions === "string") {
    try {
      positions = JSON.parse(positions);
    } catch (cause) {
      console.error("[ORDER_LABEL_POSITION_PARSE_FAILED]", { code: cause instanceof Error ? cause.message : "LABEL_POSITION_INVALID" });
      throw new Error("LABEL_POSITION_INVALID");
    }
  }
  if (!Array.isArray(positions)) throw new Error("LABEL_POSITION_INVALID");
  const ids = new Set<string>();
  const totals = new Map<string, number>();
  for (const entry of positions) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("LABEL_POSITION_INVALID");
    const position = entry as Partial<LabelPosition>;
    if (typeof position.id === "string" && position.id) ids.add(position.id);
    const quantity = Number(String(position.quantity ?? "").replace(",", "."));
    const unit = normaliseOrderPositionUnit(position.unit);
    if (!Number.isFinite(quantity) || quantity <= 0 || !unit) throw new Error("LABEL_POSITION_INVALID");
    if (selectedId===undefined || position.id===selectedId) totals.set(unit, (totals.get(unit) ?? 0) + quantity);
  }
  const summary = [...totals.entries()]
    .map(([unit, quantity]) => `${Number.isInteger(quantity) ? quantity : quantity.toLocaleString("de-DE", { maximumFractionDigits: 3 })} ${orderPositionUnitLabel(unit)}`)
    .join(" · ");
  return { summary: summary || "fehlt", ids, onlyId: positions.length === 1 ? ids.values().next().value : undefined };
}

async function orderLabelTarget(row: OrderLabelRow, positionId?: string) {
  if (!positionId) return `KREILE:${row.order_number}`;
  const request = await headers();
  const origin = new URL(request.get("origin") ?? "");
  if (!["https:", "http:"].includes(origin.protocol) ||
      ![request.get("host"), request.get("x-forwarded-host")?.split(",")[0].trim()].includes(origin.host)) {
    throw new Error("LABEL_ORIGIN_INVALID");
  }
  const url = new URL(`/orders/${encodeURIComponent(row.id)}`, origin.origin);
  url.searchParams.set("pos", positionId);
  return url.href;
}

export async function generateOrderLabel(orderIds: string | string[], positionId?: string): Promise<string> {
  const orderId = singleOrderId(orderIds);
  // Server ports are loaded only when this action is invoked. Importing this action from
  // an interactive order view must not require a database connection during render.
  const { hasAuthorizationArea, resolveAuthorization } = await import("@/lib/server/authorization");
  const { withPrivilegedTenantTransaction } = await import("@/lib/server/privilegedDb");
  const authorization = await resolveAuthorization();
  if (!authorization.ok) {
    if (authorization.reason === "AUTHORIZATION_UNAVAILABLE") console.error("[ORDER_LABEL_AUTHORIZATION_UNAVAILABLE]", { orderId, reason: authorization.reason });
    throw new Error(authorization.reason === "AUTHORIZATION_UNAVAILABLE" ? "LABEL_AUTHORIZATION_UNAVAILABLE" : "LABEL_UNAUTHENTICATED");
  }
  if (!hasAuthorizationArea(authorization.data, "eingang") && !hasAuthorizationArea(authorization.data, "auftraege")) {
    throw new Error("LABEL_FORBIDDEN");
  }

  try {
    const rows = await withPrivilegedTenantTransaction(authorization.data, (tx) => tx.execute<OrderLabelRow>(sql`
      SELECT
        orders.id::text,
        orders.order_number,
        customer.name AS customer_name,
        customer.customer_number,
        orders.due_date::date::text AS due_date,
        orders.intake_date::date::text AS intake_date,
        COALESCE(
          jsonb_agg(
            jsonb_build_object('id', item.id::text, 'quantity', item.quantity::text, 'unit', item.unit)
            ORDER BY item.id
          ) FILTER (WHERE item.id IS NOT NULL),
          '[]'::jsonb
        ) AS positions
      FROM public.orders orders
      JOIN public.customers customer
        ON customer.tenant_id = orders.tenant_id
       AND customer.id = orders.customer_id
      LEFT JOIN public.items item
        ON item.tenant_id = orders.tenant_id
       AND item.order_id = orders.id
      WHERE orders.tenant_id = ${authorization.data.tenantId}
        AND orders.id = ${orderId}
      GROUP BY orders.id, customer.name, customer.customer_number
      LIMIT 2
    `));
    if (rows.length !== 1) throw new Error("LABEL_NOT_FOUND");
    const row = rows[0];
    const positions = labelPositions(row.positions,positionId);
    if (positionId !== undefined && !positions.ids.has(positionId)) throw new Error("LABEL_POSITION_INVALID");
    const qrCodeDataUrl = await QRCode.toDataURL(await orderLabelTarget(row, positionId ?? positions.onlyId), {
      errorCorrectionLevel: "M",
      margin: 0,
      width: 256,
    });
    const pdf = await renderToBuffer(createOrderLabelPdfDocument({
      orderNumber: row.order_number,
      customerName: row.customer_name,
      customerNumber: row.customer_number,
      partSummary: positions.summary,
      dueDate: row.due_date,
      intakeDate: row.intake_date,
      qrCodeDataUrl,
    }));
    if (pdf.byteLength === 0) throw new Error("LABEL_RENDER_EMPTY");
    return Buffer.from(pdf).toString("base64");
  } catch (cause) {
    console.error("[ORDER_LABEL_GENERATION_FAILED]", {
      orderId,
      code: cause instanceof Error ? cause.message : "LABEL_GENERATION_FAILED",
    });
    throw cause;
  }
}

export async function generateDeliveryNote(orderIds:string|string[]):Promise<string>;
export async function generateDeliveryNote(orderIds:string|string[], options:{withResult:true}):Promise<import('@/lib/domain/deliveryNoteContract').DeliveryNoteResult>;
export async function generateDeliveryNote(input:import('@/lib/domain/deliveryNoteContract').DeliveryNoteInput):Promise<import('@/lib/domain/deliveryNoteContract').DeliveryNoteResult>;
export async function generateDeliveryNote(input:string|string[]|import('@/lib/domain/deliveryNoteContract').DeliveryNoteInput, options?:{withResult:true}):Promise<string|import('@/lib/domain/deliveryNoteContract').DeliveryNoteResult>{
 return observeAction('generateDeliveryNote',subjectForAction('generateDeliveryNote',input),async()=>{
 const legacy=(typeof input==='string'||Array.isArray(input))&&options?.withResult!==true;
 const {resolveAuthorization,hasAuthorizationArea}=await import('@/lib/server/authorization');
 const {LEGACY_ACTION_ACCESS_COPY}=await import('@/ui/situationCatalog');
 const auth=await resolveAuthorization();
 if(!auth.ok){if(legacy)throw Error(auth.message);return {code:auth.reason==='AUTHORIZATION_UNAVAILABLE'?'UNAVAILABLE':'UNAUTHENTICATED',message:auth.message};}
 if(!hasAuthorizationArea(auth.data,'auftraege')){
  if(legacy)throw Error(LEGACY_ACTION_ACCESS_COPY.forbidden);
  return {code:'FORBIDDEN',message:LEGACY_ACTION_ACCESS_COPY.forbidden};
 }
 const [{generatePaidDeliveryNote},{readCompanyLetterSettings},{readCustomerProfile},{readInvoiceVat},{createDeliveryNotePdfDocument}]=await Promise.all([
  import('@/lib/server/deliveryNotePort'),import('@/modules/fundament/server-public'),import('@/modules/customers/server-public'),import('@/modules/accounting/server-public'),import('@/lib/pdf/DeliveryNote')
 ]);
 const result=await generatePaidDeliveryNote(auth.data,input,{readVat:readInvoiceVat,readCustomer:readCustomerProfile,
  readCompany:()=>readCompanyLetterSettings({tenantId:auth.data.tenantId,actorId:auth.data.userId,canRead:true,includeDeliveryNoteIdentity:true}),
  render:async snapshot=>new Uint8Array(await renderToBuffer(await createDeliveryNotePdfDocument(snapshot)))});
 if(!legacy)return result;
 if(result.code!=='OK')throw Error(result.message);
 return result.pdfBase64;

 },readLoggingSettings);
}
