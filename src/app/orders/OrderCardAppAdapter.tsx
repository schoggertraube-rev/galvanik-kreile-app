"use client";
import {captureDeviceReadFence,readDevicePortResponse,retainDevicePortResponse} from '@/lib/offline/devicePortRead';
import {capturePendingItemFinished,type PendingDeviceRead} from '@/lib/offline/pendingStore';
import {deviceOrderCardData} from '@/lib/offline/collectDeviceLists';
import {readCacheScopeMarker} from '@/lib/offline/cacheScopeMarker';
import { ORDER_CARD_NETWORK_COPY, ORDER_CARD_TEMPLATE_COPY, ORDER_CONTENT_COPY } from '@/ui/ordersCopy';
import {readDeviceFirst,readServerReachability,subscribeServerReachability} from '@/lib/offline/serverReachability';
import {invoiceSettingsCorrection} from '@/lib/client/invoiceSourceCorrection';
import {berlinCalendarDay} from '@/lib/domain/workingDays';
import {E_INVOICE_CORRECTION_COPY} from '@/ui/situationCatalog';
import {INVOICE_DELIVERY_COPY} from '@/ui/situationCatalog';
import type {InvoiceElectronicSourceLocation} from '@/lib/domain/invoiceElectronicFields';
import {releaseRejectedWorkshopRequest} from '@/lib/offline/workshopRejectionContract';
import type {WorkshopAcknowledgement} from '@/lib/offline/syncPendingFiles';
import {OFFLINE_ITEM_FINISHED_COPY,OFFLINE_RECONCILIATION_COPY,ACTOR_COPY} from "@/ui/situationCatalog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import type { leseLagerBestandAction } from "@/app/actions/lager.actions";
import type { leseAuftragsmaterial } from "@/app/actions/lager-material.actions";
import { hasLagerCapability, isAppRole } from "@/lib/auth/authorizationContract";
import { Lagerkarten } from "@/ui/kr/design-final/Lagerkarte";
import { Icon } from "@/ui/kr/Icon";
import orderStyles from "@/ui/kr/design-final/Lagerkarte.module.css";
import { useOrderPartPhoto, useOrderPartPhotoState } from "@/components/attachments/useOrderPartPhoto";
import { Fotobetrachter } from "@/ui/kr/design-final/Fotobetrachter";
import type { OrderPartPhoto } from "@/lib/types/operationalOrder";
import {
  issueInvoiceAction,
  getInvoiceReceiptAction,
  setInvoiceItemPricesAction,
} from "@/app/actions/invoices.actions";
import { recordGoodsOutAction } from "@/app/actions/goodsOut.actions";
import type { ShipmentGroupInput } from "@/lib/domain/shipmentGroupContract";
import { DELIVERY_NOTE_COPY, MANUAL_SHIPPING_COPY, PICKUP_APPOINTMENT_COPY, SHIPMENT_GROUP_COPY } from "@/ui/ausgangCopy";
import { generateDeliveryNote, generateOrderLabel } from "@/app/actions/pdf.actions";
import { getActiveCatalogAction } from "@/app/actions/catalog.actions";
import {
  setOrderPickupAppointmentAction,
  assignOrderTaskAction,
  bookWorkTimeAction,
  changeOrderContentAction,
  changeOrderItemExtraWorkAction,
  changeOrderPromisedDueDateAction,
  freezeOrderAction,
  reopenFrozenOrderAction,
  getExtraWorkMasterDataAction,
  getOrderWorkshopToolsAction,
  meldeAusschussAction,
  getLiveOrderCardAction,
  getManualShippingAction,
  getOrderFrozenReceiptAction,
  setOrderItemFinishedAction,
  recordOrderLabelPrintAction,
  saveManualTrackingAction,
  transitionWareneingangToGalvanikAction,
} from "@/app/actions/orders.actions";
import {
  confirmPaymentAction,
  getOrderPaymentStateAction,
} from "@/app/actions/payments.actions";
import {
  revokeCustomerAgreementAction,
  saveCustomerAgreementAction,
} from "@/app/actions/customers.actions";
import {getOrderStationReceiptAction} from "@/app/warendurchlauf/actions";
import {createOrderIntakeAction} from "@/app/actions/eingang.actions";
import {leseVorgangsakteAction} from "@/app/actions/logging.actions";
import {useGalvanikHandoffAttachmentPorts} from "@/app/warendurchlauf/galvanik/GalvanikHandoffAttachmentAppAdapter";
import { DomainAttachmentPanel, leseOriginalBestaetigung, uploadContextOriginal } from "@/components/attachments/DomainAttachmentPanel";
import { CommunicationPanel } from "@/components/communication/CommunicationPanel";
import {ComplaintPanel} from '@/modules/orders/public';
import {getComplaints} from '@/app/actions/complaints.actions';
import { requestGlobalCreate } from "@/components/layout/GlobalCreateFlow";
import { usePermissions } from "@/lib/auth/PermissionsContext";
import { manualShipmentStorageKey } from "@/lib/offline/logoutReadState";
import { useOverlayStore, type OrderOverlayFocus } from "@/lib/overlayStore";
import type {
  ExtraWorkMasterData,
  LiveOrderCard,
} from "@/lib/server/orderCardRead";
import type { EvidenceReadRecord } from "@/lib/server/evidenceRead";
import type { OrderPaymentState } from "@/lib/server/paymentContract";
import {
  CustomerAgreementDialog,
  goodsOutAgreementReceiptText,
  OrderCardView,
  InvoiceSourceCorrectionDialog,
  OrderStationAttachmentPanel,
  PickupAppointmentForm,
  type OrderCardActionFeedback,
  type OrderCardActionPorts,
  type OrderCardGoodsOutAgreement,
  type CustomerAgreementRecord,
  type OrderCardModel,
  type OrderCardPaymentContext,
  type OrderCardState,
  type OrderExtraWorkSave,
  type OrderRecordRead,
  type OrderTemplateToolsModel,
  type OrderWorkTimeBook,
  type PickupValues,
} from "@/modules/orders/public";

type Snapshot = {
  pickup?:{eventId:string}&PickupValues|null;
  card: LiveOrderCard;
  master: ExtraWorkMasterData | null;
  payment: OrderPaymentState | null;
  catalog: NonNullable<OrderCardModel["catalog"]>;
  extraWorkReceipts?: {id:string;version:number;receiptId:string}[];
  workshop: Extract<Awaited<ReturnType<typeof getOrderWorkshopToolsAction>>, {code:"OK"}>["data"] | null;
};
type OnlineOrderRead=Awaited<ReturnType<typeof getLiveOrderCardAction>>;
type SavedOrderRead=Extract<PendingDeviceRead,{port:'order.u2'}>;
type LoadedOrderState = OrderCardState & {
  snapshot?: Snapshot;
  detailsError?: string;
  device?: { scope: string; read: SavedOrderRead; invoiceId?: string };
};
type DeviceCardSync = { active: () => boolean; showingDevice: boolean };
type TeilmengenAbsicht = Pick<Parameters<typeof setOrderItemFinishedAction>[0], "teilmeldung" | "teilmeldungKorrektur">;

function teilmengeAnfrageschluessel(itemId: string, absicht: TeilmengenAbsicht) {
  return absicht.teilmeldungKorrektur
    ? `teilmenge:${itemId}:ruecknahme:${absicht.teilmeldungKorrektur.meldungId}`
    : `teilmenge:${itemId}`;
}
type ManualShippingPort = NonNullable<OrderCardActionPorts["manualShipping"]>;
type PendingManualShipment = {
  key: string;
  input: Parameters<ManualShippingPort["send"]>[0];
  shipmentId: string;
  trackingClientEventId: string;
  trackingSaved: boolean;
  confirmation?: ShipmentGroupInput | "order";
};

type OrderCardLoadCode =
  | "ORDER_CARD_ACTION_FAILED"
  | "ORDER_CARD_EXTRA_WORK_ACTION_FAILED"
  | "ORDER_CARD_PAYMENT_ACTION_FAILED"
  | "ORDER_CARD_CATALOG_ACTION_FAILED"
  | "ORDER_CARD_WORKSHOP_ACTION_FAILED";

class OrderCardLoadError extends Error {
  constructor(readonly code: OrderCardLoadCode) {
    super(code);
    this.name = "OrderCardLoadError";
  }
}

const ORDER_CARD_RESPONSE_TIMEOUT_MS = 10_000;
const ORDER_CARD_RECONCILIATION_RETRY_MS = 1_000;
const ORDER_CARD_RECONCILIATION_MAX_RETRY_MS = 30_000;
class OrderCardResponseTimeout extends Error {}

type ConfirmedCardRequest = { key: string; clientEventId: string };

async function waitForOrderCardResponse<T>(
  action: () => Promise<T>,
  onLateSettlement?: (result: PromiseSettledResult<T>) => void | Promise<void>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const response = Promise.resolve().then(action);
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new OrderCardResponseTimeout());
      if (onLateSettlement) void response.then(
        (value) => onLateSettlement({ status: "fulfilled", value }),
        (reason: unknown) => onLateSettlement({ status: "rejected", reason }),
      );
    }, ORDER_CARD_RESPONSE_TIMEOUT_MS);
  });
  return await Promise.race([response, deadline]).finally(() => clearTimeout(timer));
}

async function invokeOrderCardLoadStep<T>(
  code: OrderCardLoadCode,
  action: () => Promise<T>,
  onLateRead?: () => void,
): Promise<T> {
  try {
    return await waitForOrderCardResponse(action, onLateRead);
  } catch {
    throw new OrderCardLoadError(code);
  }
}

function failure(result: {
  code: string;
  message: string;
}): Exclude<OrderCardState, { kind: "loading" | "data" }> {
  const kind =
    result.code === "FORBIDDEN" || result.code === "UNAUTHENTICATED"
      ? "denied"
      : result.code === "NOT_FOUND"
        ? "not-found"
        : result.code === "VALIDATION_ERROR"
          ? "conflict"
          : "error";
  return { kind, message: result.message };
}
function paymentContext(
  result: { code: "OK"; data: OrderPaymentState }
    | Exclude<Awaited<ReturnType<typeof getOrderPaymentStateAction>>, { code: "OK" }>,
  card: LiveOrderCard,
): OrderCardPaymentContext | { conflict: string } {
  if (result.code !== "OK")
    return result.code === "FORBIDDEN"
      ? {
          kind: "restricted",
          message: "Zahlungsdetails sind für diese Rolle nicht freigegeben.",
        }
      : { kind: "unavailable", message: result.message };
  if (
    result.data.orderId !== card.id ||
    result.data.orderNumber !== card.orderNumber ||
    result.data.orderVersion !== card.version ||
    result.data.physicalStatus !== card.station
  )
    return {
      conflict:
        "Auftrags-, Zahlungs- und Ausgangsstand stimmen nicht überein. Bitte neu laden.",
    };
  const v = result.data;
  return {
    kind: "available",
    value: {
      mode: v.mode,
      invoiceState: v.invoiceState,
      invoiceId: v.payment?.invoiceId ?? null,
      invoiceNumber: v.payment?.invoiceNumber ?? null,
      status: v.payment?.status ?? null,
      openAmountCents: v.payment?.openAmountCents ?? null,
      goodsOutAllowed: v.goodsOutAllowed,
      paymentEvent:
        v.payment?.eventId &&
        v.payment.method &&
        v.payment.paidAt &&
        v.paymentActorId
          ? {
              eventId: v.payment.eventId,
              actorId: v.paymentActorId,
              occurredAt: v.payment.paidAt,
              method: v.payment.method,
            }
          : null,
      goodsOut: v.goodsOut
        ? {
            eventId: v.goodsOut.eventId,
            actorId: v.goodsOut.actorId,
            occurredAt: v.goodsOut.occurredAt,
            mode: v.goodsOut.mode,
          }
        : null,
    },
  };
}
function mapCard(
  card: LiveOrderCard,
  evidence: EvidenceReadRecord[],
  payment: OrderCardPaymentContext,
  catalog: NonNullable<OrderCardModel["catalog"]>,
  intakePhotoParts: OrderCardModel["intakePhotoParts"],
): OrderCardModel {
  return {
    actors:card.actors,
    actorReadError:card.actorReadError,
    id: card.id,
    version: card.version,
    orderNumber: card.orderNumber,
    customerId: card.customerId,
    customerName: card.customerName,
    customerPhone: card.customerPhone,
    title: card.title,
    note: card.note,
    station: card.station,
    status: card.status,
    cancellation:card.cancellation,
    dueAt: card.dueAt,
    terminAnzeige: card.terminAnzeige,
    intakeAt: card.intakeAt,
    assignedTo: card.assignment?.assignedToName ?? null,
    dueDateChanges: card.dueDateChanges,
    labelPrints: card.labelPrints,
    items: card.items.map((item) => ({
      id: item.id,
      position: item.position,
      name: item.name,
      quantity: item.quantity,
      material: item.material,
      surface: item.surfaceRequested,
      ...(item.surfaceAssignmentRequired?{surfaceAssignmentRequired:item.surfaceAssignmentRequired}:{}),
      catalogServiceId: item.catalogServiceId,
      unit: item.unit,
      unitPriceCents: item.unitPriceCents,
      vatRateBasisPoints: item.vatRateBasisPoints,
      finished: item.finished,
      extraWork: item.extraWork.map((line) => ({
        lineId: line.lineId,
        name: line.catalogPositionName,
        minutes: line.minutes,
        amountCents: line.amountCents,
        frozen: line.frozen,
      })),
    })),
    intakePhotoParts,
    evidence: evidence.map((record) => ({
      key: record.evidenceKey,
      source: record.source,
      state: record.original.state,
      recordedAt: record.recordedAt,
      itemIds: record.targets
        .filter((target) => target.targetType === "ORDER_ITEM")
        .map((target) => target.targetId),
    })),
    frozenAt: card.freeze?.frozenAt ?? null,
    totalAmountCents: card.freeze?.totalAmountCents ?? null,
    agreement: card.agreement,
    agreementHint: card.agreementHint,
    handoverMode: card.handoverMode,
    shippingService:card.shippingService,
    shippingServiceError:card.shippingServiceError,
    handoverNotice:card.handoverNotice,
    payment,
    catalog,
  };
}
function availability(
  visible: boolean,
  enabled: boolean,
  reason: string | null = null,
) {
  return { visible, enabled, reason };
}

async function openOrderPdfWindow(
  target: Window,
  title: string,
  readPdf: () => Promise<string>,
): Promise<void> {
  target.opener = null;
  target.document.title = `${title}.pdf`;
  target.document.body.replaceChildren();
  target.document.body.style.margin = "0";
  const base64 = await waitForOrderCardResponse(readPdf);
  if (!base64) throw new Error("LABEL_PDF_EMPTY");
  const frame = target.document.createElement("iframe");
  frame.title = title;
  frame.style.border = "0";
  frame.style.width = "100%";
  frame.style.height = "100vh";
  const loaded = new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error("LABEL_PDF_LOAD_TIMEOUT")), 10_000);
    frame.addEventListener("load", () => {
      window.clearTimeout(timeout);
      resolve();
    }, { once: true });
    frame.addEventListener("error", () => {
      window.clearTimeout(timeout);
      reject(new Error("LABEL_PDF_LOAD_FAILED"));
    }, { once: true });
  });
  frame.src = `data:application/pdf;base64,${base64}`;
  target.document.body.append(frame);
  await loaded;
  target.focus();
}

type MaterialArticle = Extract<Awaited<ReturnType<typeof leseLagerBestandAction>>, {ok:true}>["data"][number];
type MaterialReceipt = Extract<Awaited<ReturnType<typeof leseAuftragsmaterial>>, {ok:true}>["data"][number];
type MaterialRequest = { befehlId: string; fachzeit: string; key: string };

function OrderMaterialPanel({orderId, orderNumber, extraLineId, pending, bookable, booking = false}: {
  orderId: string; orderNumber: string; extraLineId?: string; pending: Map<string, MaterialRequest>; bookable: boolean; booking?: boolean;
}) {
  const [articles,setArticles] = useState<MaterialArticle[]>([]);
  const [entries,setEntries] = useState<MaterialReceipt[]>([]);
  const [selected,setSelected] = useState<MaterialArticle | null>(null);
  const [place,setPlace] = useState("");
  const [amount,setAmount] = useState("1");
  const [pricing,setPricing] = useState("");
  const [reload,setReload] = useState(0);
  const [loading,setLoading] = useState(true);
  const [working,setWorking] = useState(false);
  const lock = useRef(false);
  const alive = useRef(true);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  useEffect(()=>{alive.current=true;return ()=>{alive.current=false;};},[]);
  useEffect(()=>{
    let current=true;
    void (async()=>{
      const {leseAuftragsmaterial}=await import("@/app/actions/lager-material.actions");
      const history=await leseAuftragsmaterial(orderId);
      if(!current)return;
      if(!history.ok){setError(history.message);return;}
      setEntries(history.data);
      if(!booking)return;
      const {leseLagerBestandAction}=await import("@/app/actions/lager.actions");
      const result=await leseLagerBestandAction();
      if(!current)return;
      if(result.ok)setArticles(result.data);else setError(result.message);
    })().catch(()=>{if(current)setError("Material konnte nicht geladen werden.");}).finally(()=>{if(current)setLoading(false);});
    return ()=>{current=false;};
  },[orderId,booking,reload]);
  async function choose(article:MaterialArticle) {
    if(lock.current)return;
    lock.current=true;setWorking(true);setSelected(null);setError("");setNotice("");
    try {
      const {leseLagerBestandAction}=await import("@/app/actions/lager.actions");
      const result=await leseLagerBestandAction(article.id,true);
      if(!alive.current)return;
      if(!result.ok){setError(result.message);return;}
      const detail=result.data.find(row=>row.id===article.id);
      if(!detail?.entnahme){setError("Die Entnahmedaten zu diesem Artikel fehlen.");return;}
      setSelected(detail);setAmount("1");setPricing("");setPlace(detail.entnahme.orte.length===1?detail.entnahme.orte[0].id:"");
    } catch { if(alive.current)setError("Die Entnahmedaten konnten nicht geladen werden."); }
    finally { lock.current=false;if(alive.current)setWorking(false); }
  }
  async function book() {
    if(lock.current||!bookable||!selected?.entnahme||!place||!pricing||!Number.isFinite(Number(amount))||Number(amount)<=0)return;
    const key=JSON.stringify([orderId,extraLineId,selected.id,selected.entnahme.revision,place,amount,pricing]);
    const request=pending.get(orderId)??{key,befehlId:crypto.randomUUID(),fachzeit:new Date().toISOString()};
    if(request.key!==key){setError("Für die vorige Eingabe fehlt die Buchungsbestätigung. Wiederhole diese Eingabe.");return;}
    pending.set(orderId,request);lock.current=true;setWorking(true);setError("");setNotice("");
    try {
      const {bucheAuftragsverbrauchAction}=await import("@/app/actions/lager.actions");
      const result=await bucheAuftragsverbrauchAction({befehlId:request.befehlId,fachzeit:request.fachzeit,orderId,inventoryItemId:selected.id,
        revision:selected.entnahme.revision,ortId:place,einheit:selected.entnahme.einheit,quantity:amount,
        movementType:"consumption",geschaeftsgrund:"verbrauch",mengenqualitaet:"exakt",imPreisEnthalten:pricing==="enthalten",
        ...(extraLineId?{mehrarbeitBelegId:extraLineId}:{})});
      if(!result.ok){
        if(!["DB_ERROR","NETWORK_ERROR","UNKNOWN"].includes(result.error))pending.delete(orderId);
        if(alive.current)setError(result.message);
        return;
      }
      if(result.data.befehlId!==request.befehlId||result.data.orderId!==orderId)throw new Error("LAGER_BELEG_UNKLAR");
      pending.delete(orderId);
      if(alive.current){setNotice(selected.name+" · "+amount+" "+selected.entnahme.einheit+" am Auftrag gebucht.");setSelected(null);setReload(n=>n+1);}
    } catch {if(alive.current)setError("Die Buchungsbestätigung fehlt. Wiederhole die Buchung mit derselben Eingabe.");}
    finally {lock.current=false;if(alive.current)setWorking(false);}
  }
  const copy=ORDER_CARD_TEMPLATE_COPY.materialBooking;
  const retry=()=>{setLoading(true);setError("");setReload(n=>n+1);};
  return <div className={orderStyles.materialDesk} aria-busy={loading||working}>
    {booking&&<p className={orderStyles.materialContext}><Icon name="layers"/>{copy.forExtra(orderNumber)}</p>}
    {booking&&!extraLineId&&<p role="status">{copy.saveExtra}</p>}
    {error&&<div role="alert">{error} <button type="button" disabled={working} onClick={retry}>{copy.retry}</button></div>}
    {notice&&<p role="status">{notice}</p>}
    {loading?<p role="status">{copy.loading}</p>:<>
      {booking&&!error&&<Lagerkarten label="Material entnehmen" leer={<p>{copy.empty}</p>} artikel={articles.map(article=>{
        const bestand=article.availableStock;
        const knapp=bestand!=null && article.minStock!=null && bestand<article.minStock;
        const zustand=bestand==null ? copy.unknownStock : bestand<=0 ? copy.emptyStock : knapp ? copy.lowStock : copy.availableStock;
        return {
          id:article.id,titel:article.name,ausgewaehlt:article.id===selected?.id,
          bestand:{menge:bestand==null?"—":String(bestand),einheit:article.unit??"",zustand,knapp:knapp || bestand===0},
          entnehmen:{menge:"Entnehmen",text:"Menge wählen",gesperrt:!bookable||working||bestand==null||bestand<=0,onEntnehmen:()=>void choose(article)}
        };
      })}/>}
      {selected?.entnahme&&<form className={orderStyles.materialFields} onSubmit={event=>{event.preventDefault();void book();}}>
        <h3>{selected.name}</h3>
        <label>{copy.location}<select value={place} onChange={event=>setPlace(event.target.value)} required disabled={working}>
          <option value="">{copy.chooseLocation}</option>{selected.entnahme.orte.map(ort=><option key={ort.id} value={ort.id}>{[ort.stockwerk,ort.bereich].filter(Boolean).join(" · ")}</option>)}</select></label>
        <label>{copy.quantity(selected.entnahme.einheit)}<input type="number" min={["stk","paar"].includes(selected.entnahme.einheit)?1:0.001}
          step={["stk","paar"].includes(selected.entnahme.einheit)?1:0.001} max={selected.availableStock??undefined} value={amount} onChange={e=>setAmount(e.target.value)} disabled={working} required/></label>
        <label>{copy.pricing}<select required value={pricing} onChange={event=>setPricing(event.target.value)} disabled={working}>
          <option value="">{copy.choosePricing}</option><option value="enthalten">{copy.included}</option><option value="extra">{copy.extra}</option></select></label>
        <button type="submit" className={orderStyles.primaryReport} disabled={working||!place||!pricing||Number(amount)<=0}>{copy.book}</button>
      </form>}
      {!error&&<section><h3>{copy.journal}</h3>{entries.length?<ul>{entries.map(row=><li key={row.eventIds.join("/")}><strong>{row.artikel}</strong> · {row.menge} {row.einheit}</li>)}</ul>:<p>{copy.emptyJournal}</p>}</section>}
    </>}
  </div>;
}

function PartImage({ photo }: { photo: OrderPartPhoto }) {
  const src = useOrderPartPhoto(photo);
  return src ? <Image src={src} alt={photo.part} width={360} height={240} unoptimized referrerPolicy="no-referrer" /> : null;
}

export function OrderCardAppAdapter({
  orderId,
  onOpenCustomer,
  onClose,
  fallbackHref,
  initialFocus,
  initialItemId,
}: {
  orderId: string;
  onOpenCustomer?: (id: string) => void;
  onClose?: () => void;
  fallbackHref?: "/orders" | "/warendurchlauf";
  initialFocus?: OrderOverlayFocus;
  initialItemId?:string;
}) {
  const router = useRouter();
  const storeCustomer = useOverlayStore((s) => s.openCustomer);
  const openInvoice = useOverlayStore((s) => s.openInvoice);
  const storeClose = useOverlayStore((s) => s.pop);
  const { canAction, hasArea, hasPermission, offlineScope, offline24h, status:authStatus, role, areas, packageSwitches } = usePermissions();
  const lagerAuth = authStatus==="authenticated" && isAppRole(role) && packageSwitches?.p4_lager && hasArea("auftraege")
    ? {role,areas,active:true} : null;
  const mayReadStock = Boolean(lagerAuth && hasLagerCapability(lagerAuth,"lager.lesen"));
  const mayBookStock = Boolean(lagerAuth && hasLagerCapability(lagerAuth,"lager.buchen"));
  const mayReadOrder=hasPermission('perm_view_leitstand');
  const mayReadPrices=hasPermission('perm_view_prices');
  const canUseSavedOrder=useCallback((read:SavedOrderRead)=>{
    const card=read.data?.card;
    return mayReadOrder&&read.sourceLoginScope===readCacheScopeMarker()&&card?.id===orderId&&(
      mayReadPrices||!card.commercialQuote&&card.freeze?.totalAmountCents==null&&card.freeze?.hourlyRateCents==null&&
      card.items.every(item=>item.unitPriceCents==null&&item.vatRateBasisPoints==null&&item.extraWork.every(line=>line.amountCents==null&&line.hourlyRateCents==null))
    );
  },[mayReadOrder,mayReadPrices,orderId]);
  const [loaded, setState] = useState<LoadedOrderState>({ kind: "loading" });
  const state:LoadedOrderState=loaded.kind==='data'&&(
    loaded.card.id!==orderId||loaded.device&&(!offline24h||loaded.device.scope!==offlineScope||!canUseSavedOrder(loaded.device.read))
  )?{kind:'loading'}:loaded;
  const savedRead=state.device?.read;
  const snapshot = state.snapshot ?? null;
  const contactPhone = state.kind === "data" ? state.card.customerPhone : null;
  const cardRead = useRef(0);
  const [feedback, setFeedback] = useState<OrderCardActionFeedback>({
    kind: "idle",
    message: "",
  });
  const [agreementDialog, setAgreementDialog] = useState<{
    mode: "new" | "edit" | "revoke";
    agreement: CustomerAgreementRecord | null;
  } | null>(null);
  const [agreementMessage, setAgreementMessage] = useState<string | null>(null);
  type CardRequest = { clientEventId: string; expectedVersion: number };
  const requests = useRef<Record<string, Record<string, CardRequest>>>({});
  const requestId = useCallback((action: string, version = 0) => {
    const cardRequests = requests.current[orderId] ??= {};
    if (cardRequests[action]) return cardRequests[action];
    const key = "karte:" + action + ":" + orderId;
    let request: CardRequest = { clientEventId: crypto.randomUUID(), expectedVersion: version };
    try {
      const stored = JSON.parse(sessionStorage.getItem(key) ?? "null") as CardRequest | null;
      if (stored && typeof stored.clientEventId === "string" && Number.isSafeInteger(stored.expectedVersion)) request = stored;
      sessionStorage.setItem(key, JSON.stringify(request));
    } catch {
      console.error("[ORDER_CARD_REQUEST_STORAGE_UNAVAILABLE]", { orderId, action });
    }
    cardRequests[action] = request;
    return request;
  }, [orderId]);
  const forgetRequest = useCallback((action: string, id = requests.current[orderId]?.[action]?.clientEventId) => {
    const cardRequests = requests.current[orderId];
    if (cardRequests && cardRequests[action]?.clientEventId === id) delete cardRequests[action];
    try {
      const key = "karte:" + action + ":" + orderId;
      const stored = JSON.parse(sessionStorage.getItem(key) ?? "null") as CardRequest | null;
      if (stored?.clientEventId === id) sessionStorage.removeItem(key);
    } catch {
      console.error("[ORDER_CARD_REQUEST_STORAGE_UNAVAILABLE]", { orderId, action });
    }
  }, [orderId]);
  const pendingManualShipment = useRef<PendingManualShipment | null>(null);
  const [invoiceCorrectionDialog,setInvoiceCorrectionDialog]=useState<{orderId:string;expectedVersion:number;orderNumber:string}|null>(null);
  const invoiceCorrectionInFlight=useRef(false);
  const labelPrintInFlight = useRef(false);
  const deliveryNoteInFlight = useRef(false);
  const load = useCallback(
    async (preserve = false, onLateRead?: () => void, sync?: DeviceCardSync): Promise<Snapshot | null> => {
      const read = ++cardRead.current;
      const active = () => sync?.active() !== false;
      const current = () => active() && read === cardRead.current;
      if (!preserve) setState({ kind: "loading" });
      if (!preserve) setFeedback({ kind: "idle", message: "" });
      try {
        const readFence=offlineScope?await captureDeviceReadFence(offlineScope,offline24h):null;
        const online=()=>invokeOrderCardLoadStep(
          "ORDER_CARD_ACTION_FAILED",
          () => getLiveOrderCardAction({ orderId }),
          onLateRead,
        );
        const device=async():Promise<{code:'DEVICE';read:SavedOrderRead}|null>=>{
          if(!offlineScope)return null;
          const found=await readDevicePortResponse(offlineScope,offline24h,{port:'order.u2',objectId:orderId});
          return found.code==='OK'&&found.value.port==='order.u2'&&canUseSavedOrder(found.value)?{code:'DEVICE',read:found.value}:null;
        };
        let paymentRead: ReturnType<typeof getOrderPaymentStateAction> | undefined;
        const readPayment = () => paymentRead ??= invokeOrderCardLoadStep(
          "ORDER_CARD_PAYMENT_ACTION_FAILED",
          () => getOrderPaymentStateAction({ orderId }),
          onLateRead,
        );
        const readDeviceInvoice = () => {
          if (!mayReadPrices || !readServerReachability()) return;
          void readPayment().then(result => {
            if (!current() || !sync?.showingDevice) return;
            const invoiceId = result.code === "OK" && result.data.orderId === orderId && result.data.invoiceState === "issued"
              ? result.data.payment?.invoiceId ?? undefined : undefined;
            setState(current => current.kind === "data" && current.card.id === orderId && current.device
              ? { ...current, device: { ...current.device, invoiceId } } : current);
          }, () => {});
        };
        if (sync?.showingDevice) readDeviceInvoice();
        const showDevice=(saved:OnlineOrderRead|Awaited<ReturnType<typeof device>>)=>{
          if(saved?.code!=='DEVICE'||!offlineScope||!sync||!current()||sync.showingDevice)return;
          const card=saved.read.data?.card;
          if(!card||!canUseSavedOrder(saved.read))return;
          sync.showingDevice = true;
          setState({
            kind:'data',
            card:mapCard(card,[],{kind:'unavailable',message:''},[],null),
            device:{scope:offlineScope,read:saved.read},
          });
          readDeviceInvoice();
        };
        const {value:result}=await readDeviceFirst<OnlineOrderRead|Awaited<ReturnType<typeof device>>>(
          online,device,Boolean(sync&&!preserve&&offline24h&&offlineScope&&mayReadOrder),showDevice,
        );
        if(!active())return null;
        if(!result)throw new OrderCardLoadError('ORDER_CARD_ACTION_FAILED');
        if(result.code==='DEVICE'){
          showDevice(result);
          return null;
        }
        if (result.code !== "OK") {
          if (sync?.showingDevice && result.code === "UNAVAILABLE") return null;
          if (sync) sync.showingDevice = false;
          if (current()) setState(failure(result));
          return null;
        }
        const { card, evidence, intakePhotoParts, partPhotos, scrapReports, teilmeldungsstaende, customerInformed } = result.data;
        const coreCard: OrderCardModel = {
          ...mapCard(card, evidence, { kind: "loading" }, [], intakePhotoParts),
          partPhotos,
          scrapReports,
          teilmeldungsstaende,
          invoiceMailWaiting: customerInformed?.code === "OK" && customerInformed.invoiceMailQueued === true
            ? INVOICE_DELIVERY_COPY.queued(card.customerName)
            : undefined,
        };
        if (current() && !preserve && !sync?.showingDevice) setState({ kind: "data", card: coreCard });

        if(offline24h&&offlineScope){
          if(result.data.serverReadAt&&result.data.cacheLoginScope&&result.data.nextActionRule){
            await retainDevicePortResponse(offlineScope,true,{port:'order.u2',portVersion:1,objectId:card.id,serverReadAt:result.data.serverReadAt,sourceLoginScope:result.data.cacheLoginScope,response:result.data.nextActionRule,data:deviceOrderCardData(result.data)},readFence);
          }else console.error('[OFFLINE_ORDER_U2_SOURCE_INCOMPLETE]');
        }
        const [masterResult, paymentResult, catalogResult, workshopResult] = await Promise.all([
          invokeOrderCardLoadStep(
            "ORDER_CARD_EXTRA_WORK_ACTION_FAILED",
            getExtraWorkMasterDataAction,
            onLateRead,
          ),
          readPayment(),
          invokeOrderCardLoadStep(
            "ORDER_CARD_CATALOG_ACTION_FAILED",
            getActiveCatalogAction,
            onLateRead,
          ),
          invokeOrderCardLoadStep(
            "ORDER_CARD_WORKSHOP_ACTION_FAILED",
            () => getOrderWorkshopToolsAction({ orderId: card.id, itemIds: card.items.map(item => item.id), station: card.station }),
            onLateRead,
          ),
        ]);
        if(!active())return null;
        if (sync?.showingDevice && paymentResult.code === "UNAVAILABLE") return null;
        const expiredSession = [masterResult, paymentResult, catalogResult, workshopResult]
          .find(result => result.code === "UNAUTHENTICATED");
        if (expiredSession) {
          if (sync) sync.showingDevice = false;
          if (current()) setState(failure(expiredSession));
          return null;
        }
        const context = paymentContext(paymentResult, card);
        if ("conflict" in context) {
          if (sync?.showingDevice) return null;
          if (current()) setState({ kind: "conflict", message: context.conflict });
          return null;
        }
        const next = {
          pickup: result.data.pickupAppointment?.code==="OK"?result.data.pickupAppointment.appointment:undefined,
          card,
          master: masterResult.code === "OK" ? masterResult.data : null,
          payment: paymentResult.code === "OK" ? paymentResult.data : null,
          catalog: catalogResult.code === "OK" ? catalogResult.services : [],
          extraWorkReceipts:result.data.extraWorkReceipts,
          workshop: workshopResult.code === "OK" ? workshopResult.data : null,
        };
        if (sync) sync.showingDevice = false;
        if (current()) {
          setState({
            kind: "data",
            card: { ...coreCard, payment: context, catalog: next.catalog },
            snapshot: next,
          });
        }
        return next;
      } catch (error) {
        if (!current()) return null;
        const code = error instanceof OrderCardLoadError
          ? error.code
          : "ORDER_CARD_LOAD_UNEXPECTED";
        console.error("[ORDER_CARD_LOAD_ERROR]", { code, orderId });
        if (sync?.showingDevice) return null;
        setState(current => {
          if (current.kind === "data" && current.card.id === orderId && (current.card.payment.kind === "loading" || current.detailsError)) {
            const detailsError = `Zusatzdaten zum Auftrag konnten nicht geladen werden. Fehlercode: ${code}.`;
            return {
              kind: "data",
              card: {
                ...current.card,
                payment: { kind: "unavailable", message: detailsError },
              },
              detailsError,
            };
          }
          return preserve ? current : {
            kind: "error",
            message: `Auftragskarte konnte nicht sicher geladen werden. Fehlercode: ${code}.`,
          };
        });
        return null;
      }
    },
    [orderId,offline24h,offlineScope,mayReadOrder,mayReadPrices,canUseSavedOrder],
  );
  useEffect(() => {
    let active = true;
    let reading = false;
    let timer: number | undefined;
    let retryDelay = ORDER_CARD_RECONCILIATION_RETRY_MS;
    const sync: DeviceCardSync = { active: () => active, showingDevice: false };
    const refresh = async (initial: boolean) => {
      if (!active || reading || (!initial && (!sync.showingDevice || !readServerReachability()))) return;
      window.clearTimeout(timer);
      reading = true;
      await load(!initial, undefined, sync);
      reading = false;
      if (!active || !sync.showingDevice || !readServerReachability()) return;
      timer = window.setTimeout(() => void refresh(false), retryDelay);
      retryDelay = Math.min(retryDelay * 2, ORDER_CARD_RECONCILIATION_MAX_RETRY_MS);
    };
    const unsubscribe = subscribeServerReachability(() => void refresh(false));
    timer = window.setTimeout(() => void refresh(true), 0);
    return () => { active = false; window.clearTimeout(timer); unsubscribe(); };
  }, [load]);
  const showingDevice = Boolean(savedRead);
  const interruption = useRef<{
    pending: boolean;
    reloading: boolean;
    confirmed: ConfirmedCardRequest[];
    retried: boolean;
    retryTimer?: number;
  } | null>(null);
  const reloadAfterInterruption = useCallback(async function reconcile() {
    const refresh = interruption.current;
    if (!refresh?.pending || refresh.reloading || !readServerReachability()) return;
    window.clearTimeout(refresh.retryTimer);
    refresh.retryTimer = undefined;
    refresh.reloading = true;
    do {
      refresh.pending = false;
      const confirmed = refresh.confirmed.splice(0);
      const loaded = await load(true, () => {
        if (interruption.current !== refresh) return;
        refresh.pending = true;
        void reconcile();
      });
      if (loaded && interruption.current === refresh) {
        for (const { key, clientEventId } of confirmed) forgetRequest(key, clientEventId);
      } else {
        refresh.confirmed.unshift(...confirmed);
      }
      if (!refresh.pending) {
        refresh.pending = !loaded;
        if (!loaded && interruption.current === refresh && readServerReachability() && !refresh.retried) {
          refresh.retried = true;
          refresh.retryTimer = window.setTimeout(() => void reconcile(), ORDER_CARD_RECONCILIATION_RETRY_MS);
        }
        break;
      }
    } while (interruption.current === refresh && readServerReachability());
    refresh.reloading = false;
  }, [forgetRequest, load]);
  useEffect(() => {
    const refresh: NonNullable<typeof interruption.current> = { pending: false, reloading: false, confirmed: [], retried: false };
    interruption.current = refresh;
    const unsubscribe = subscribeServerReachability(() => void reloadAfterInterruption());
    return () => {
      window.clearTimeout(refresh.retryTimer);
      interruption.current = null;
      unsubscribe();
    };
  }, [reloadAfterInterruption]);
  const submit = useCallback(async <T,>(action: () => Promise<T>, options?: {
    operation?: "responsibility";
    requestKeys?: readonly string[];
    afterWrite?: boolean;
    queueOffline?: () => Promise<void>;
  }): Promise<T | undefined> => {
    const operation = options?.operation;
    const refresh = interruption.current;
    const sentRequests = options?.requestKeys?.flatMap((key) => {
      const request = requests.current[orderId]?.[key];
      return request ? [{ key, clientEventId: request.clientEventId }] : [];
    }) ?? [];
    const requestReload = () => {
      if (!refresh || interruption.current !== refresh) return;
      refresh.pending = true;
      refresh.retried = false;
      void reloadAfterInterruption();
    };
    const interrupted = () => {
      setFeedback({ kind: "error", message: ORDER_CARD_NETWORK_COPY.unknown, operation });
      requestReload();
    };
    if (!readServerReachability()) {
      if (options?.afterWrite) interrupted();
      else setFeedback({ kind: "error", message: ORDER_CARD_NETWORK_COPY.notSent, operation });
      return;
    }
    try {
      return await waitForOrderCardResponse(action, async (result) => {
        if (result.status === "rejected" && options?.queueOffline && !readServerReachability()) {
          await options.queueOffline();
          return;
        }
        if (refresh && result.status === "fulfilled" && result.value && typeof result.value === "object" &&
            "code" in result.value && result.value.code === "OK") {
          refresh.confirmed.push(...sentRequests);
        }
        requestReload();
      });
    } catch (error) {
      if (options?.queueOffline && !readServerReachability() && !(error instanceof OrderCardResponseTimeout)) {
        await options.queueOffline();
        return;
      }
      interrupted();
    }
  }, [orderId, reloadAfterInterruption]);
  const fail = useCallback(
    async (result: { code: string; message: string;source?:InvoiceElectronicSourceLocation }, options?: { operation?: "responsibility"; requestKey?: string }) => {
      const { operation, requestKey } = options ?? {};
      if (requestKey && (result.code === "CONFLICT" || result.code === "VALIDATION_ERROR")) forgetRequest(requestKey);
      if (result.code === "CONFLICT") await load(true);
      setFeedback({
        kind: result.code === "CONFLICT" ? "conflict" : "error",
        operation,
        code:result.code,
        correction:result.code!=='VALIDATION_ERROR'?undefined:result.source?.kind==='settings'&&hasArea('einstellungen')?invoiceSettingsCorrection(result.source,orderId):result.source?.kind==='customer'&&hasArea('kunden')&&snapshot?.card.customerId?{label:E_INVOICE_CORRECTION_COPY.customerAction(result.source.field),customer:{id:snapshot.card.customerId,field:result.source.field,codePoint:result.source.codePoint}}:result.source?.kind==='order'&&result.source.objectId===orderId&&Number.isSafeInteger(result.source.orderVersion)&&hasPermission('perm_op_status')&&snapshot?.card.orderNumber?{label:E_INVOICE_CORRECTION_COPY.action(snapshot.card.orderNumber),reopen:{orderId,expectedVersion:result.source.orderVersion!,orderNumber:snapshot.card.orderNumber}}:undefined,
        message:
          operation === "responsibility" ? ACTOR_COPY.assignmentError(result.code) : result.code === "CONFLICT"
            ? `${result.message} Der Auftrag wurde neu geladen.`
            : result.message,
      });
    },
    [load,hasArea,hasPermission,orderId,snapshot,forgetRequest],
  );
  const success = useCallback(
    (
      kind:
        "handoff" | "evidence" | "freeze" | "invoice" | "payment" | "goods-out" | "due-date" | "content" | "item-finished" | "duplicate" | "label" | "responsibility",
      receipt: {
        actorId: string;
        occurredAt: string;
        eventId: string;
        receiptId: string;
      },
      message: string,
    ) => {
      forgetRequest(kind);
      setFeedback({ kind: "success", message, receipt: { kind, ...receipt } });
    },
    [forgetRequest],
  );
  const takeInFlight=useRef(false);
  const confirmInvoiceCorrection=async()=>{
    const target=invoiceCorrectionDialog;if(!target||invoiceCorrectionInFlight.current)return;
    invoiceCorrectionInFlight.current=true;
    const key='invoice-correction:'+target.orderId+':'+target.expectedVersion;
    const clientEventId=requestId(key).clientEventId;
    const correction={label:E_INVOICE_CORRECTION_COPY.action(target.orderNumber),reopen:target};
    setFeedback({kind:'submitting',message:E_INVOICE_CORRECTION_COPY.busy});
    try{
      const result = await submit(() => reopenFrozenOrderAction({orderId:target.orderId,expectedVersion:target.expectedVersion,clientEventId,reason:E_INVOICE_CORRECTION_COPY.reason}), { requestKeys: [key] });
      if (!result) return;
      if(result.code!=='OK'){setFeedback({kind:result.code==='CONFLICT'?'conflict':'error',code:result.code,message:result.message,correction});return;}
      const fresh=await load(true),receipt=result.receipt;
      if(receipt.orderId!==target.orderId||receipt.clientEventId!==clientEventId||receipt.toStation!=='galvanik'||!fresh||fresh.card.version<receipt.aggregateVersion||fresh.card.station!=='galvanik'){
        setFeedback({kind:'error',message:E_INVOICE_CORRECTION_COPY.failed,correction});return;
      }
      forgetRequest(key);forgetRequest("invoice");
      setFeedback({kind:'success',message:E_INVOICE_CORRECTION_COPY.done(target.orderNumber),receipt:{kind:'invoice-correction',actorId:receipt.actorId,occurredAt:receipt.occurredAt,eventId:receipt.eventId,receiptId:'freeze-correction://'+receipt.correctionId}});
      setInvoiceCorrectionDialog(null);
    }catch(error){
      console.error('[INVOICE_SOURCE_CORRECTION_FAILED]',{name:error instanceof Error?error.name:'UnknownError'});
      setFeedback({kind:'error',message:E_INVOICE_CORRECTION_COPY.failed,correction});
    }finally{invoiceCorrectionInFlight.current=false;}
  };
  const onTakeResponsibility=useCallback(async()=>{
    const actors = snapshot?.card.actors;
    if(takeInFlight.current||!snapshot||!actors)return;
    takeInFlight.current=true;setFeedback({kind:'submitting',message:ACTOR_COPY.saving,operation:'responsibility'});
    const request = requestId("responsibility", snapshot.card.version);
    try{
      const result = await submit(() => assignOrderTaskAction({orderId,assigneeUserId:actors.currentLoginId,...request}), { operation: "responsibility", requestKeys: ["responsibility"] });
      if (!result) return;
      if(result.code!=='OK'){await fail(result, { operation: "responsibility", requestKey: "responsibility" });return;}
      await load(true);success('responsibility',{actorId:result.receipt.actorId,occurredAt:result.receipt.occurredAt,eventId:result.receipt.eventId,receiptId:result.receipt.assignmentStateId},ACTOR_COPY.taken);router.refresh();
    }catch(error){console.error('[ORDER_RESPONSIBILITY_FAILED]',error);setFeedback({kind:'error',message:ACTOR_COPY.failed,operation:'responsibility'});}finally{takeInFlight.current=false;}
  },[snapshot,orderId,fail,load,router,success,requestId,submit]);
  const onChangeDueDate = useCallback(async (dueDate: string, reason: string) => {
    if (!snapshot) return;
    setFeedback({
      kind: "submitting",
      message: "Liefertermin und Grund werden sicher gespeichert.",
    });
    const request = requestId("due-date", snapshot.card.version);
    const result = await submit(() => changeOrderPromisedDueDateAction({ orderId, dueDate, reason, ...request }), { requestKeys: ["due-date"] });
    if (!result) return;
    if (result.code !== "OK") {
      await fail(result, { requestKey: "due-date" });
      return;
    }
    const fresh = await load(true);
    if (
      fresh?.card.version !== result.receipt.aggregateVersion
      || fresh.card.dueAt?.slice(0, 10) !== result.receipt.dueDate
      || fresh.card.dueDateChanges[0]?.eventId !== result.receipt.eventId
    ) {
      setFeedback({
        kind: "error",
        message: "Die Terminänderung konnte nicht sicher bestätigt werden. Bitte neu laden.",
      });
      return;
    }
    success(
      "due-date",
      {
        actorId: result.receipt.actorId,
        occurredAt: result.receipt.occurredAt,
        eventId: result.receipt.eventId,
        receiptId: `due-date://${orderId}/${result.receipt.aggregateVersion}`,
      },
      "Liefertermin und Grund wurden gespeichert.",
    );
    window.dispatchEvent(new Event('kreile-sync-orders'));
  }, [fail, load, orderId, snapshot, success, requestId, submit]);
  const onHandoff = useCallback(async () => {
    if (!snapshot) return;
    setFeedback({
      kind: "submitting",
      message: "Übergabe an die Galvanik wird sicher gespeichert.",
    });
    const request = requestId("handoff", snapshot.card.version);
    const result = await submit(() => transitionWareneingangToGalvanikAction({
      orderId,
      ...request,
    }), { requestKeys: ["handoff"] });
    if (!result) return;
    if (result.code !== "OK") {
      await fail(result, { requestKey: "handoff" });
      return;
    }
    const [receipt, fresh] = await Promise.all([
      submit(() => getOrderStationReceiptAction({ orderId, clientEventId: request.clientEventId }), { afterWrite: true }),
      load(true),
    ]);
    if (!receipt) return;
    if (
      !receipt.ok ||
      !receipt.data ||
      receipt.data.eventId !== result.receipt.eventId ||
      fresh?.card.station !== "galvanik" ||
      fresh.card.version !== result.receipt.aggregateVersion
    ) {
      setFeedback({
        kind: "error",
        message:
          "Die Übergabe konnte nicht sicher bestätigt werden. Bitte den Auftragsstand neu laden.",
      });
      return;
    }
    success(
      "handoff",
      {
        actorId: result.receipt.actorId,
        occurredAt: result.receipt.occurredAt,
        eventId: result.receipt.eventId,
        receiptId: `station://${orderId}/${result.receipt.aggregateVersion}`,
      },
      "Übergabe an die Galvanik bestätigt.",
    );
  }, [fail, load, orderId, snapshot, success, requestId, submit]);
  const previewPaper = async (itemId: string) => {
    const target = window.open("", "_blank");
    if (!target) { setFeedback({kind:"error",message:"Das Fenster für das Durchlaufpapier konnte nicht geöffnet werden."});return; }
    try { await openOrderPdfWindow(target,"Durchlaufpapier",()=>generateOrderLabel(orderId,itemId)); }
    catch { target.close();setFeedback({kind:"error",message:"Das Durchlaufpapier konnte nicht geladen werden."}); }
  };

  const onPrintLabel = useCallback(async () => {
    if (!snapshot || labelPrintInFlight.current) return;
    labelPrintInFlight.current = true;
    const target = window.open("", "_blank");
    if (!target) {
      labelPrintInFlight.current = false;
      setFeedback({ kind: "error", message: "Laufzettel nicht erzeugt · Erneut. Fehlercode: LABEL_PRINT_WINDOW_BLOCKED." });
      return;
    }
    const clientEventId = requestId("label").clientEventId;
    setFeedback({ kind: "submitting", message: "Laufzettel wird gedruckt." });
    const onAfterPrint = () => {
      void (async () => {
        try {
          const result = await submit(() => recordOrderLabelPrintAction({ orderId, clientEventId }), { requestKeys: ["label"] });
          if (!result) return;
          if (result.code !== "OK") {
            await fail(result);
            return;
          }
          const fresh = await load(true);
          if (!fresh?.card.labelPrints.some((entry) => entry.eventId === result.receipt.eventId)) {
            setFeedback({ kind: "error", message: "Laufzettel: Druck aufgerufen, aber der Verlauf konnte nicht sicher nachgelesen werden." });
            return;
          }
          success(
            "label",
            {
              actorId: result.receipt.actorId,
              occurredAt: result.receipt.occurredAt,
              eventId: result.receipt.eventId,
              receiptId: `label://${orderId}/${result.receipt.eventId}`,
            },
            "Laufzettel: Druck aufgerufen",
          );
        } catch (error) {
          console.error("[ORDER_LABEL_PRINT_AFTERPRINT_FAILED]", {
            orderId,
            code: error instanceof Error ? error.message : "ORDER_LABEL_PRINT_AFTERPRINT_FAILED",
          });
          setFeedback({ kind: "error", message: "Laufzettel: Druck aufgerufen, aber der Verlauf konnte nicht gespeichert werden." });
        } finally {
          labelPrintInFlight.current = false;
          target.close();
        }
      })();
    };
    try {
      const position = snapshot.card.items.find(item => item.id === initialItemId);
      await openOrderPdfWindow(target, "Laufzettel", () =>
        position ? generateOrderLabel(orderId, position.id) : generateOrderLabel(orderId));
      target.addEventListener("afterprint", onAfterPrint, { once: true });
      target.print();
    } catch (error) {
      console.error("[ORDER_LABEL_PRINT_OPEN_FAILED]", {
        orderId,
        code: error instanceof Error ? error.message : "ORDER_LABEL_PRINT_OPEN_FAILED",
      });
      forgetRequest("label");
      labelPrintInFlight.current = false;
      target.close();
      setFeedback({
        kind: "error",
        message: `Laufzettel nicht erzeugt · Erneut. Fehlercode: ${error instanceof Error ? error.message : "LABEL_PRINT_FAILED"}.`,
      });
    }
  }, [fail, load, orderId, initialItemId, snapshot, success, requestId, submit, forgetRequest]);
  const onPrintDeliveryNote = useCallback(async () => {
    if (deliveryNoteInFlight.current) return;

    const target = window.open("", "_blank");
    if (!target) {
      setFeedback({ kind: "error", message: DELIVERY_NOTE_COPY.popupBlocked });
      return;
    }

    deliveryNoteInFlight.current = true;
    setFeedback({ kind: "idle", message: "" });
    try {
      const result = await submit(() => generateDeliveryNote(orderId, { withResult: true }));
      if (!result) {
        target.close();
        return;
      }
      if (result.code !== "OK") {
        target.close();
        setFeedback({ kind: "error", message: result.message });
        return;
      }
      await openOrderPdfWindow(target, DELIVERY_NOTE_COPY.title, async () => result.pdfBase64);
    } catch {
      target.close();
      setFeedback({ kind: "error", message: DELIVERY_NOTE_COPY.unavailable });
    } finally {
      deliveryNoteInFlight.current = false;
    }
  }, [orderId, submit]);
  const onFreeze = useCallback(async () => {
    if (!snapshot) return;
    setFeedback({
      kind: "submitting",
      message: "Fertigstellung wird sicher gespeichert.",
    });
    const request = requestId("freeze", snapshot.card.version);
    const freezeId = requestId("freeze-id").clientEventId;
    const result = await submit(() => freezeOrderAction({
      orderId,
      ...request,
      freezeId,
    }), { requestKeys: ["freeze", "freeze-id"] });
    if (!result) return;
    if (result.code !== "OK") {
      await fail(result, { requestKey: "freeze" });
      return;
    }
    const [receipt, fresh] = await Promise.all([
      submit(() => getOrderFrozenReceiptAction({ orderId, clientEventId: request.clientEventId }), { afterWrite: true }),
      load(true),
    ]);
    if (!receipt) return;
    if (
      receipt.code !== "OK" ||
      !receipt.data ||
      receipt.data.eventId !== result.receipt.eventId ||
      fresh?.card.station !== "fertig" ||
      fresh.card.version !== result.receipt.aggregateVersion ||
      fresh.card.freeze?.freezeId !== result.receipt.freezeId
    ) {
      setFeedback({
        kind: "error",
        message:
          "Die Fertigstellung konnte nicht sicher bestätigt werden. Bitte den Auftragsstand neu laden.",
      });
      return;
    }
    forgetRequest("freeze-id");
    success(
      "freeze",
      {
        actorId: result.receipt.actorId,
        occurredAt: result.receipt.occurredAt,
        eventId: result.receipt.eventId,
        receiptId: `freeze://${result.receipt.freezeId}`,
      },
      "Fertigstellung und Freeze bestätigt.",
    );
  }, [fail, load, orderId, snapshot, success, requestId, submit, forgetRequest]);
  const onIssueInvoice = useCallback(async (
    prices: Array<{ itemId: string; unitPriceCents: number }> = [],
  ) => {
    if (!snapshot) return;
    setFeedback({
      kind: "submitting",
      message: prices.length
        ? "Preise werden gespeichert und die Rechnung wird ausgestellt."
        : "Rechnung wird sicher ausgestellt.",
    });
    let expectedVersion = snapshot.card.version;
    if (prices.length > 0) {
      const priceRequest = requestId("invoice-prices", expectedVersion);
      const priceResult = await submit(() => setInvoiceItemPricesAction({
        orderId,
        ...priceRequest,
        prices,
      }), { requestKeys: ["invoice-prices"] });
      if (!priceResult) return;
      if (priceResult.code !== "OK") {
        await fail(priceResult, { requestKey: "invoice-prices" });
        return;
      }
      expectedVersion = priceResult.receipt.aggregateVersion;
      forgetRequest("invoice-prices");
    }
    const request = requestId("invoice", expectedVersion);
    const result = await submit(() => issueInvoiceAction({
      orderId,
      ...request,
    }), { requestKeys: ["invoice"] });
    if (!result) return;
    if (result.code !== "OK") {
      if (prices.length > 0) await load(true);
      await fail(result, { requestKey: "invoice" });
      return;
    }
    const [receipt, fresh] = await Promise.all([
      submit(() => getInvoiceReceiptAction({ orderId, clientEventId: request.clientEventId }), { afterWrite: true }),
      load(true),
    ]);
    if (!receipt) return;
    const confirmed =
      result.receipt.eventSchemaVersion === 1
        ? receipt.code === "OK" &&
          receipt.data?.eventId === result.receipt.eventId
        : fresh?.payment?.invoiceState === "issued" &&
          fresh.payment.payment?.invoiceId === result.receipt.invoiceId;
    if (!confirmed) {
      setFeedback({
        kind: "error",
        message:
          "Die Rechnung konnte nicht sicher bestätigt werden. Bitte den Auftragsstand neu laden.",
      });
      return;
    }
    success(
      "invoice",
      {
        actorId: result.receipt.issuedBy,
        occurredAt: result.receipt.issuedAt,
        eventId: result.receipt.eventId,
        receiptId: `invoice://${result.receipt.invoiceId}/${result.receipt.aggregateVersion}`,
      },
      `Rechnung ${result.receipt.invoiceNumber} wurde unveränderlich ausgestellt.`,
    );
  }, [fail, load, orderId, snapshot, success, requestId, submit, forgetRequest]);
  const paymentInFlight = useRef(false);
  const onConfirmPayment = useCallback(async (method: "bar" | "ueberweisung" | "karte"): Promise<boolean> => {
    const invoice = snapshot?.payment?.payment;
    if (!invoice || invoice.openAmountCents <= 0 || paymentInFlight.current) return false;
    paymentInFlight.current = true;
    try {
      setFeedback({ kind: "submitting", message: "Zahlung wird sicher bestätigt." });
      const request = requestId("payment", invoice.paymentVersion);
      const result = await submit(() => confirmPaymentAction({
        invoiceId: invoice.invoiceId,
        amount: invoice.openAmountCents,
        method,
        ...request,
        expectedOpenAmountCents: invoice.openAmountCents,
      }), { requestKeys: ["payment"] });
      if (!result) return false;
      if (result.code !== "OK") {
        await fail(result, { requestKey: "payment" });
        return false;
      }

      const receipt = result.receipt;
      if (receipt.invoiceId !== invoice.invoiceId || receipt.orderId !== invoice.orderId
        || receipt.clientEventId !== request.clientEventId || receipt.expectedVersion !== request.expectedVersion
        || receipt.paymentVersion !== request.expectedVersion + 1 || !receipt.eventId || !receipt.receiptId) {
        setFeedback({
          kind: "error",
          message: "Die Zahlungsquittung passt nicht zur Rechnung. Lade den Zahlungsstand neu und versuche es erneut.",
        });
        return false;
      }

      setState(current => {
        const currentSnapshot = current.snapshot;
        const latest = currentSnapshot?.payment;
        const payment = latest?.payment;
        if (current.kind !== "data" || current.card.id !== orderId || !currentSnapshot || !latest || !payment
          || payment.invoiceId !== receipt.invoiceId || payment.paymentVersion > receipt.paymentVersion) return current;
        const confirmed: OrderPaymentState = {
          ...latest,
          paymentActorId: receipt.confirmedBy,
          // Die Zahlungsquittung bestätigt die Zahlung. Die Ausgabefreigabe liest der Server separat.
          goodsOutAllowed: false,
          payment: {
            ...payment,
            goodsOutAllowed: false,
            status: receipt.paymentStatus,
            paidAmountCents: receipt.paidAmountCents,
            openAmountCents: receipt.openAmountCents,
            method: receipt.method,
            paidAt: receipt.confirmedAt,
            eventId: receipt.eventId,
            receiptId: receipt.receiptId,
            correlationId: receipt.correlationId,
            paymentVersion: receipt.paymentVersion,
          },
        };
        const context = paymentContext({ code: "OK", data: confirmed }, currentSnapshot.card);
        if ("conflict" in context) return current;
        return {
          ...current,
          snapshot: { ...currentSnapshot, payment: confirmed },
          card: { ...current.card, payment: context },
        };
      });
      success("payment", {
        actorId: receipt.confirmedBy,
        occurredAt: receipt.confirmedAt,
        eventId: receipt.eventId,
        receiptId: receipt.receiptId,
      }, "Zahlung wurde sicher bestätigt.");
      void load(true);
      return true;
    } finally {
      paymentInFlight.current = false;
    }
  }, [fail, load, orderId, snapshot, success, requestId, submit]);
  const onRecordGoodsOut = useCallback(
    async (
      mode: "versand" | "abholung",
      agreement?: OrderCardGoodsOutAgreement,
    ): Promise<boolean> => {
      if (!snapshot) return false;
      setFeedback({
        kind: "submitting",
        message: "Warenausgang wird sicher gebucht.",
      });
      const request = requestId("goods-out", snapshot.card.version);
      const result = await submit(() => recordGoodsOutAction({
        orderId,
        ...request,
        mode,
        ...(agreement ? {
          agreement: {
            id: agreement.id,
            type: agreement.type,
            version: agreement.version,
          },
        } : {}),
      }), { requestKeys: ["goods-out"] });
      if (!result) return false;
      if (result.code !== "OK") {
        await fail(result, { requestKey: "goods-out" });
        if (agreement && result.code === "VALIDATION_ERROR" && result.message === "Zahlung fehlt.") {
          await load(true);
        }
        return false;
      }
      const fresh = await load(true);
      if (
        fresh?.card.station !== "abgeholt" ||
        fresh.card.version !== result.receipt.orderVersion ||
        fresh.payment?.goodsOut?.eventId !== result.receipt.eventId
      ) {
        setFeedback({
          kind: "error",
          message:
            "Der Warenausgang konnte nicht sicher bestätigt werden. Bitte den Auftragsstand neu laden.",
        });
        return false;
      }
      success(
        "goods-out",
        {
          actorId: result.receipt.actorId,
          occurredAt: result.receipt.occurredAt,
          eventId: result.receipt.eventId,
          receiptId: `goods-out://${orderId}/${result.receipt.orderVersion}`,
        },
        `${snapshot.card.orderNumber} übergeben · ${agreement
          ? goodsOutAgreementReceiptText(agreement, mode)
          : mode === "versand" ? "Versendet" : "Abholung bestätigt"}`,
      );
      return true;
    },
    [fail, load, orderId, snapshot, success, requestId, submit],
  );
  const readManualShipment = useCallback<ManualShippingPort["read"]>(async () => {
    try {
      const result = await getManualShippingAction({ orderId });
      return result.code === "OK" ? result : { code: "ERROR", message: result.message };
    } catch {
      return { code: "ERROR", message: MANUAL_SHIPPING_COPY.MANUAL_SHIPPING_READ_FAILED };
    }
  }, [orderId]);

  const sendManualShipment = useCallback<ManualShippingPort["send"]>(async (input, agreement) => {
    const storageKey = manualShipmentStorageKey(orderId, offlineScope);
    const unavailable = { code: "ERROR", message: SHIPMENT_GROUP_COPY.unavailable } as const;
    if (authStatus !== "authenticated" || !storageKey) return unavailable;
    const sameLogin = () => manualShipmentStorageKey(orderId, offlineScope) === storageKey;
    const key = JSON.stringify([storageKey, input.trackingNumber, agreement?.id, agreement?.version, agreement?.type]);
    const noResponse = (startedOnline: boolean) => ({
      code: "ERROR" as const,
      message: startedOnline ? ORDER_CARD_NETWORK_COPY.unknown : ORDER_CARD_NETWORK_COPY.notSent,
    });
    try {
      let stored = pendingManualShipment.current;
      if (stored?.key !== key) {
        try { stored = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as PendingManualShipment | null; }
        catch { console.error("[ORDER_CARD_REQUEST_STORAGE_UNAVAILABLE]", { orderId, action: "versand" }); }
      }
      const remembered = stored?.key === key && stored.input
        && (!input.shipmentId || stored.shipmentId === input.shipmentId)
        && (!input.groupId || !stored.input.groupId || stored.input.groupId === input.groupId) ? stored : null;
      const trackingClientEventId = remembered?.trackingClientEventId ?? crypto.randomUUID();
      const pending: PendingManualShipment = remembered ?? {
        key, input, shipmentId: input.shipmentId ?? trackingClientEventId, trackingClientEventId, trackingSaved: false,
      };
      pendingManualShipment.current = pending;
      const retain = (starting = false) => {
        if (pendingManualShipment.current !== pending || !sameLogin()) return;
        try {
          const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as PendingManualShipment | null;
          if (starting || saved?.trackingClientEventId === pending.trackingClientEventId) {
            sessionStorage.setItem(storageKey, JSON.stringify(pending));
          }
        } catch { console.error("[ORDER_CARD_REQUEST_STORAGE_UNAVAILABLE]", { orderId, action: "versand" }); }
      };
      const finish = () => {
        if (pendingManualShipment.current !== pending) return;
        pendingManualShipment.current = null;
        try {
          const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as PendingManualShipment | null;
          if (saved?.trackingClientEventId === pending.trackingClientEventId) sessionStorage.removeItem(storageKey);
        } catch { console.error("[ORDER_CARD_REQUEST_STORAGE_UNAVAILABLE]", { orderId, action: "versand" }); }
      };
      const started = pending.input;
      retain(!remembered);
      if (!pending.trackingSaved && started.trackingNumber !== started.storedTrackingNumber) {
        const startedOnline = readServerReachability();
        const saved = await submit(() => saveManualTrackingAction({
          orderId,
          shipmentId: pending.shipmentId,
          expectedUpdatedAt: started.expectedUpdatedAt,
          trackingNumber: started.trackingNumber,
          reason: started.reason,
          allowFormatMismatch: started.allowFormatMismatch,
          clientEventId: pending.trackingClientEventId,
        }));
        if (!sameLogin()) { finish(); return unavailable; }
        if (!saved) return noResponse(startedOnline);
        if (saved.code !== "OK") {
          const format = "reason" in saved && saved.reason === "TRACKING_FORMAT_CONFIRMATION_REQUIRED";
          if (format || saved.code === "CONFLICT" || saved.code === "VALIDATION_ERROR") finish();
          return { code: format ? "FORMAT" : "ERROR", message: saved.message };
        }
      }
      pending.trackingSaved = true;
      retain();

      if (!pending.confirmation) {
        const fresh = await readManualShipment();
        if (!sameLogin()) { finish(); return unavailable; }
        if (fresh.code !== "OK") return fresh;
        const group = fresh.data.shipmentGroups.find((candidate) =>
          candidate.members.some((row) => row.shipmentId === pending.shipmentId && row.orderId === orderId),
        );
        if (!group || (started.groupId && group.id !== started.groupId)) {
          finish();
          return { code: "ERROR", message: SHIPMENT_GROUP_COPY.changed };
        }

        const orders = new Map(group.members.map((row) => [row.orderId, row.orderVersion]));
        const matchesOrderSet = orders.size === Object.keys(started.groupOrderVersions).length
          && [...orders].every(([memberId, version]) => started.groupOrderVersions[memberId] === version);
        const hasNumber = group.members.some((row) => row.trackingNumber === started.trackingNumber);
        const conflictingNumber = group.members.some((row) => row.trackingNumber && row.trackingNumber !== started.trackingNumber);
        if (!matchesOrderSet || !hasNumber || conflictingNumber) {
          finish();
          return { code: "ERROR", message: SHIPMENT_GROUP_COPY.changed };
        }

        const openParcels = fresh.data.shipments.filter((row) => row.status === "pending" || row.status === "created");
        pending.confirmation = orders.size === 1 && openParcels.length === 1 && group.members.every((row) => !row.sendungId) ? "order" : {
          orderId,
          groupId: group.id,
          expectedGroupVersion: group.version,
          clientEventId: crypto.randomUUID(),
          members: [...orders].map(([memberId, expectedVersion]) => ({
            orderId: memberId,
            expectedVersion,
            ...(memberId === orderId && agreement ? { agreement: { id: agreement.id, version: agreement.version, type: agreement.type } } : {}),
          })),
        };
        retain();
      }

      if (pending.confirmation === "order") {
        const completed = await onRecordGoodsOut("versand", agreement);
        if (!sameLogin()) { finish(); return unavailable; }
        if (!completed) return { code: "ERROR", message: SHIPMENT_GROUP_COPY.unavailable };
        finish();
        return { code: "OK", completed };
      }

      const confirmation = pending.confirmation;
      const startedOnline = readServerReachability();
      const result = await submit(() => recordGoodsOutAction(confirmation));
      if (!sameLogin()) { finish(); return unavailable; }
      if (!result) return noResponse(startedOnline);
      if (result.code !== "OK") {
        if (result.code === "CONFLICT" || result.code === "VALIDATION_ERROR") finish();
        return { code: "ERROR", message: result.message };
      }
      const completed = result.receipt.shipments.some((row) => row.orderId === orderId && row.goodsOutEventId !== null);
      finish();
      await load(true);
      return { code: "OK", completed };
    } catch {
      return unavailable;
    }
  }, [authStatus, load, offlineScope, onRecordGoodsOut, orderId, readManualShipment, submit]);

  const onSaveContent = useCallback(async (input: Parameters<NonNullable<OrderCardActionPorts["onSaveContent"]>>[0]) => {
    if (!snapshot) return;
    setFeedback({ kind: "submitting", message: "Auftragsinhalt wird sicher gespeichert." });
    const request = requestId("content", snapshot.card.version);
    const result = await submit(() => changeOrderContentAction({ orderId, ...input, ...request }), { requestKeys: ["content"] });
    if (!result) return;
    if (result.code !== "OK") { await fail(result, { requestKey: "content" }); return; }
    const fresh = await load(true);
    if (fresh?.card.version !== result.receipt.aggregateVersion) {
      setFeedback({ kind: "error", message: "Die Änderung konnte nicht sicher bestätigt werden. Bitte neu laden." });
      return;
    }
    success("content", { ...result.receipt, receiptId: `order-content://${orderId}/${result.receipt.aggregateVersion}` }, "Auftragsinhalt wurde gespeichert.");
  }, [fail, load, orderId, snapshot, success, requestId, submit]);
  useEffect(()=>{
    let active=true;
    const acknowledged=(event:Event)=>{const proof=(event as CustomEvent<WorkshopAcknowledgement>).detail;
      if(!proof||proof.scope!==offlineScope||proof.entry.command!=='item.finished'||proof.entry.input.orderId!==orderId)return;
      const entry=proof.entry,result=proof.result;
      const mengenbefehl=Boolean(entry.input.teilmeldung||entry.input.teilmeldungKorrektur);
      if(!mengenbefehl&&!entry.input.finished)return;
      if('financialCommand'in result||'handoverCommand'in result||'documentCommand'in result||'shipmentCommand'in result)return;
      void (async()=>{const fresh=await load(true);if(!active||!fresh)return;
        if(result.code==='OK'&&mengenbefehl&&fresh.card.version>=result.receipt.aggregateVersion){
          const copy=ORDER_CARD_TEMPLATE_COPY.positionReport;
          forgetRequest(teilmengeAnfrageschluessel(entry.input.itemId,entry.input),entry.input.clientEventId);
          success('item-finished',{...result.receipt,receiptId:`order-item://${entry.input.itemId}/${result.receipt.aggregateVersion}`},
            entry.input.teilmeldungKorrektur?copy.quantityReverseSaved:copy.quantitySaved);
        }else if(result.code==='OK'&&fresh.card.version===result.receipt.aggregateVersion&&fresh.card.items.some(item=>item.id===entry.input.itemId&&item.finished)){
          forgetRequest(`item:${entry.input.itemId}:true`);
          success('item-finished',{...result.receipt,receiptId:`order-item://${entry.input.itemId}/${result.receipt.aggregateVersion}`},'Teil ist fertig.');
        }else if(result.code==='PRESERVED')setFeedback({kind:'conflict',message:OFFLINE_RECONCILIATION_COPY.reason});
      })();
    };
    const rejected=(event:Event)=>{
      const proof=(event as CustomEvent<WorkshopAcknowledgement>).detail;
      if(!active||authStatus!=='authenticated'||!offlineScope||!proof||proof.scope!==offlineScope||proof.entry?.command!=='item.finished'||proof.entry.input.orderId!==orderId||!('rejectionReceipt'in proof.result))return;
      const input=proof.entry.input;
      const mengenbefehl=Boolean(input.teilmeldung||input.teilmeldungKorrektur);
      if(!mengenbefehl&&!input.finished)return;
      const key = mengenbefehl ? teilmengeAnfrageschluessel(input.itemId,input) : `item:${input.itemId}:true`;
      const request = requests.current[orderId]?.[key];
      if(!request||!releaseRejectedWorkshopRequest(offlineScope,proof.entry,proof.result.rejectionReceipt,{[key]:request.clientEventId},key))return;
      forgetRequest(key, proof.entry.input.clientEventId);
      const message = proof.result.rejectionReceipt.rejection === 'CONFLICT' && typeof proof.result.message === 'string'
        ? proof.result.message
        : OFFLINE_RECONCILIATION_COPY.reason;
      setFeedback({kind:'conflict',message});
      void load(true);
    };
    window.addEventListener('kreile-workshop-acknowledged',acknowledged);
    window.addEventListener('kreile-workshop-rejected',rejected);
    return()=>{active=false;window.removeEventListener('kreile-workshop-acknowledged',acknowledged);window.removeEventListener('kreile-workshop-rejected',rejected);};
  },[offlineScope,orderId,load,success,authStatus,forgetRequest]);
  const onToggleItemFinished = useCallback(async (itemId: string, finished: boolean) => {
    if (!snapshot || (finished && snapshot.card.station !== "galvanik")) return;
    setFeedback({ kind: "submitting", message: finished ? "Teil wird fertig gemeldet." : "Teil wird wieder geöffnet." });
    const key = `item:${itemId}:${finished}`;
    const request = requestId(key, snapshot.card.version);
    const queueOriginal=async()=>{
      try{
        if(!offlineScope||authStatus!=='authenticated'){setFeedback({kind:'error',message:OFFLINE_ITEM_FINISHED_COPY.networkRequired});return;}
        const held=await capturePendingItemFinished(offlineScope,offline24h&&hasPermission('perm_op_status'),{orderId,itemId,...request,finished});
        if(held.code!=='QUEUED'){setFeedback({kind:'error',message:OFFLINE_ITEM_FINISHED_COPY.networkRequired});return;}
        setFeedback({kind:'pending',message:OFFLINE_ITEM_FINISHED_COPY.pending(snapshot.card.items.find(item=>item.id===itemId)?.name??itemId)});
      }catch{setFeedback({kind:'error',message:OFFLINE_ITEM_FINISHED_COPY.notSaved});}
    };
    if(!readServerReachability()){await queueOriginal();return;}
    const result = await submit(() => setOrderItemFinishedAction({ orderId, itemId, ...request, finished }), { queueOffline: queueOriginal, requestKeys: [key] });
    if (!result) return;
    if (result.code !== "OK") { await fail(result, { requestKey: key }); return; }
    const fresh = await load(true);
    if (fresh?.card.version !== result.receipt.aggregateVersion) {
      setFeedback({ kind: "error", message: "Der Teilstatus konnte nicht sicher bestätigt werden. Bitte neu laden." });
      return;
    }
    forgetRequest(key);
    success("item-finished", { ...result.receipt, receiptId: `order-item://${itemId}/${result.receipt.aggregateVersion}` }, finished ? "Teil ist fertig." : "Teil ist wieder offen.");
  }, [fail, load, orderId, snapshot, success,offlineScope,offline24h,authStatus,hasPermission, requestId, submit, forgetRequest]);
  const speichereTeilmengen = useCallback(async (itemId: string, absicht: TeilmengenAbsicht) => {
    const card = snapshot?.card;
    if (!card || card.station !== "galvanik") return false;
    const copy = ORDER_CARD_TEMPLATE_COPY.positionReport;
    const key = teilmengeAnfrageschluessel(itemId, absicht);
    const request = requestId(key, card.version);
    const input = { orderId, itemId, ...request, ...absicht };
    let vorgemerkt = false;
    const queueOffline = async () => {
      if (!offlineScope || authStatus !== "authenticated") {
        setFeedback({ kind: "error", message: OFFLINE_ITEM_FINISHED_COPY.networkRequired });
        return;
      }
      try {
        const held = await capturePendingItemFinished(offlineScope, offline24h && hasPermission("perm_op_status"), input);
        vorgemerkt = held.code === "QUEUED";
        setFeedback(vorgemerkt ? { kind: "pending", message: copy.quantityQueued }
          : { kind: "error", message: OFFLINE_ITEM_FINISHED_COPY.networkRequired });
      } catch {
        setFeedback({ kind: "error", message: OFFLINE_ITEM_FINISHED_COPY.notSaved });
      }
    };
    if (!readServerReachability()) {
      await queueOffline();
      return vorgemerkt;
    }
    setFeedback({ kind: "submitting", message: copy.quantitySaving });
    const result = await submit(() => setOrderItemFinishedAction(input), { queueOffline, requestKeys: [key] });
    if (!result) return vorgemerkt;
    if (result.code !== "OK") {
      await fail(result, { requestKey: key });
      return false;
    }
    const fresh = await load(true);
    if (!fresh || fresh.card.version < result.receipt.aggregateVersion) {
      setFeedback({ kind: "error", message: copy.quantityReadback });
      return false;
    }
    forgetRequest(key, request.clientEventId);
    success("item-finished", { ...result.receipt, receiptId: `order-item://${itemId}/${result.receipt.aggregateVersion}` },
      absicht.teilmeldungKorrektur ? copy.quantityReverseSaved : copy.quantitySaved);
    window.dispatchEvent(new Event("kreile-sync-orders"));
    return true;
  }, [snapshot, requestId, orderId, submit, load, fail, forgetRequest, success, offlineScope, authStatus, offline24h, hasPermission]);
  const onDuplicate = useCallback(async () => {
    if (!snapshot?.card.dueAt) {
      setFeedback({ kind: "error", message: "Duplizieren benötigt einen bestätigten Liefertermin." });
      return;
    }
    if (snapshot.payment?.mode === "keiner") {
      setFeedback({ kind: "error", message: "Nacharbeit wird aus der Reklamation angelegt." });
      return;
    }
    const items = snapshot.card.items.map((item) => ({ catalogServiceId: item.catalogServiceId ?? null, name: item.name, quantity: item.quantity, material: item.material, surfaceRequested: item.surfaceRequested, unit: item.unit ?? null, unitPriceCents: item.unitPriceCents ?? null, vatRateBasisPoints: item.vatRateBasisPoints ?? null }));
    const dueDate = snapshot.card.dueAt.slice(0, 10);
    setFeedback({ kind: "submitting", message: "Auftrag wird als neuer Eingang dupliziert." });
    const clientEventId = requestId("duplicate").clientEventId;
    const activeCard = interruption.current;
    const result = await submit(async () => {
      const outcome = await createOrderIntakeAction({
        clientEventId,
        geprueft: false,
        customer: { mode: "EXISTING", customerId: snapshot.card.customerId },
        dueDate,
        handoverMode: "pickup",
        paymentMode: snapshot.payment?.mode ?? "vorkasse",
        note: snapshot.card.note,
        items,
      });
      if (outcome.code === "OK" && interruption.current === activeCard &&
          requests.current[orderId]?.duplicate?.clientEventId === clientEventId) {
        const { receipt } = outcome;
        forgetRequest("duplicate", clientEventId);
        success("duplicate", { actorId: receipt.actorId, occurredAt: receipt.recordedAt, eventId: receipt.eventId, receiptId: receipt.receiptId }, `Auftrag wurde als ${receipt.orderNumber} dupliziert.`);
      }
      return outcome;
    }, { requestKeys: ["duplicate"] });
    if (result && result.code !== "OK" && interruption.current === activeCard &&
        requests.current[orderId]?.duplicate?.clientEventId === clientEventId) {
      await fail(result, { requestKey: "duplicate" });
    }
  }, [fail, forgetRequest, orderId, requestId, snapshot, submit, success]);
  const attachmentPorts = useGalvanikHandoffAttachmentPorts();
  const attachmentVisible = snapshot?.card.station === "galvanik";
  const actions = useMemo<OrderCardActionPorts>(() => {
    const card = snapshot?.card??savedRead?.data?.card;
    const invoiceCorrection=feedback.kind==='error'||feedback.kind==='conflict'?feedback.correction:undefined;
    const payment = snapshot?.payment;
    const actionDataReady = Boolean(card);
    const operate = actionDataReady && hasPermission("perm_op_status");
    const finance = actionDataReady && hasPermission("perm_view_prices");
    const goods = operate;
    const label = operate;
    const editDueDate = operate;
    const editContent = actionDataReady && canAction("editOrderContent");
    const canConfirmPayment = actionDataReady && canAction("confirmPayment");
    const canPhoto = actionDataReady && hasPermission("perm_op_photos");
    const canManageAgreement = hasArea("zahlungen");
    const orderAgreement = card?.agreement && card.agreement.orderId === card.id
      ? card.agreement
      : null;
    const invoiceAfter =
      payment?.mode === "rechnung" &&
      payment.invoiceState === "not_issued" &&
      payment.physicalStatus === "abgeholt" &&
      payment.goodsOut?.eventSchemaVersion === 2;
    const savedAction=savedRead?.response.hauptaktion?.elementId;
    const invoiceReady = savedAction==='order.issue'||savedAction==='order.prices'||(
      payment?.invoiceState === "not_issued"
      && Boolean(card?.freeze)
      && (card?.station === "fertig" || invoiceAfter));
    const paymentReady = savedAction==='order.payment'||(
      payment?.invoiceState === "issued" &&
      Boolean(payment.payment && payment.payment.openAmountCents > 0));
    return {
      takeResponsibility:availability(Boolean(card?.actors),hasArea("auftraege")&&!card?.actors?.assignmentUnavailable&&card?.actors?.responsible?.userId!==card?.actors?.currentLoginId,null),
      onTakeResponsibility,
      content: availability(Boolean(card), editContent && !card?.freeze, !editContent ? "Ihre Rolle darf Auftragsinhalte nicht ändern." : card?.freeze ? "Der Auftrag ist bereits fertig gemeldet." : null),
      itemStatus: availability(card?.station === "galvanik", operate && !card?.freeze, !operate ? "Ihre Rolle darf den Teilstatus nicht ändern." : card?.freeze ? "Der Auftrag ist bereits fertig gemeldet." : null),
      contact: availability(Boolean(contactPhone), Boolean(contactPhone), contactPhone ? null : "Keine Telefonnummer hinterlegt."),
      photo: availability(Boolean(card), canPhoto, canPhoto ? null : "Ihre Rolle darf keine Fotos oder Dokumente hinzufügen."),
      dueDate: availability(
        Boolean(card) && card?.station !== "abgeholt",
        editDueDate,
        editDueDate ? null : "Ihre Rolle darf den Liefertermin nicht ändern.",
      ),
      handoff: availability(
        card?.station === "angenommen",
        operate,
        operate ? null : "Ihre Rolle darf den Ortsübergang nicht auslösen.",
      ),
      evidence: availability(
        card?.station === "galvanik",
        operate,
        operate ? null : "Ihre Rolle darf keinen Zustandsbeleg hinzufügen.",
      ),
      freeze: availability(
        card?.station === "galvanik",
        operate && Boolean(snapshot?.master?.currentRate),
        !operate
          ? "Ihre Rolle darf den Abschluss nicht auslösen."
          : !snapshot?.master?.currentRate
            ? "Ein gültiger Stundensatz fehlt."
            : null,
      ),
      invoice: availability(
        invoiceReady,
        finance,
        finance ? null : "Ihre Rolle darf keine Rechnung ausstellen.",
      ),
      payment: availability(
        paymentReady,
        canConfirmPayment,
        canConfirmPayment ? null : "Ihre Rolle darf keine Zahlung bestätigen.",
      ),
      goodsOut: availability(
        card?.station === "fertig",
        goods,
        !goods
          ? "Ihre Rolle darf keinen Warenausgang buchen."
          : null,
      ),
      agreement: card && canManageAgreement
        ? {
            ...availability(true, true),
            onCreate: () => {
              setAgreementMessage(null);
              setAgreementDialog({ mode: "new", agreement: null });
            },
            onEdit: orderAgreement
              ? () => {
                  setAgreementMessage(null);
                  setAgreementDialog({ mode: "edit", agreement: orderAgreement });
                }
              : undefined,
            onRevoke: orderAgreement
              ? () => {
                  setAgreementMessage(null);
                  setAgreementDialog({ mode: "revoke", agreement: orderAgreement });
                }
              : undefined,
          }
        : undefined,
      label: availability(
        Boolean(card) && card?.station !== "abgeholt" && card?.status !== "abgeschlossen",
        label && feedback.kind !== "submitting",
        !label
          ? "Ihre Rolle darf keinen Laufzettel drucken."
          : card?.station === "abgeholt" || card?.status === "abgeschlossen"
            ? "Der Auftrag ist bereits abgeschlossen."
            : null,
      ),
      feedback,
      onCorrectInvoiceSource:invoiceCorrection?()=>{
        if('href'in invoiceCorrection)router.push(invoiceCorrection.href);
        else if('customer'in invoiceCorrection)storeCustomer(invoiceCorrection.customer.id+'#bearbeiten',{invoiceCorrection:{field:invoiceCorrection.customer.field,codePoint:invoiceCorrection.customer.codePoint}});
        else setInvoiceCorrectionDialog(invoiceCorrection.reopen);
      }:undefined,
      onSaveContent,
      onToggleItemFinished,
      onReportPosition: operate && hasArea("auftraege") && packageSwitches?.p3_werkstatt
        ? (itemId, teilmeldung) => speichereTeilmengen(itemId, { teilmeldung }) : undefined,
      onReversePositionReport: operate && hasArea("auftraege") && packageSwitches?.p3_werkstatt
        ? (itemId, teilmeldungKorrektur) => speichereTeilmengen(itemId, { teilmeldungKorrektur }) : undefined,
      onOpenStatusMail: card ? () => document.getElementById(`order-communication-${orderId}`)?.scrollIntoView({ behavior: "smooth", block: "start" }) : undefined,
      onCallCustomer: () => { if (contactPhone) window.location.href = `tel:${contactPhone}`; },
      onOpenPhoto: () => document.getElementById(`order-documents-${orderId}`)?.querySelector<HTMLInputElement>('input[type="file"]')?.click(),
      onOpenDocument: card ? () => document.getElementById(`order-documents-${orderId}`)?.querySelector<HTMLInputElement>('input[type="file"]')?.click() : undefined,
      onRecordComplaint:card?.station==='abgeholt'&&hasArea('auftraege')?()=>{window.dispatchEvent(new CustomEvent('kreile:oeffne',{cancelable:true,detail:{ziel:'reklamation',arg:card.id+'#aufnehmen'}}));}:undefined,
      onOpenQuote: card ? () => requestGlobalCreate({ intent: "QUOTE", prefill: { customerQuery: card.customerName } }) : undefined,
      onDuplicate: card ? onDuplicate : undefined,
      onChangeDueDate,
      onHandoff,
      onFreeze,
      onIssueInvoice,
      onConfirmPayment,
      onRecordGoodsOut,
      manualShipping: { read: readManualShipment, send: sendManualShipment },
      onPrintLabel,
      onPrintDeliveryNote: actionDataReady && hasArea("auftraege") ? onPrintDeliveryNote : undefined,
      onReload: async () => {
        await load();
      },
    };
  }, [
    onTakeResponsibility,
    feedback,
    load,
    onConfirmPayment,
    onChangeDueDate,
    onDuplicate,
    onFreeze,
    onHandoff,
    onIssueInvoice,
    onPrintLabel,
    onPrintDeliveryNote,
    onRecordGoodsOut,
    readManualShipment,
    sendManualShipment,
    onSaveContent,
    onToggleItemFinished,
    speichereTeilmengen,
    packageSwitches?.p3_werkstatt,
    orderId,
    contactPhone,
    canAction,
    hasArea,
    hasPermission,
    snapshot,
    savedRead,
    router,
    storeCustomer,
  ]);
  const close = onClose ?? (fallbackHref === "/warendurchlauf"
    ? () => window.location.replace("/warendurchlauf?platte="+encodeURIComponent(orderId))
    : fallbackHref ? () => router.replace(fallbackHref) : storeClose);
  const readRecord=useCallback<OrderRecordRead>(async()=>{
    const result=await leseVorgangsakteAction({typ:'auftrag',id:orderId});
    if(result.code!=='OK')return {code:'ERROR'};
    return {code:'OK',data:{
      heading:result.kopf.titel,
      subtitle:result.kopf.untertitel,
      number:result.kopf.nummer,
      summary:result.kopf.satz,
      references:result.unterlagen.map(reference=>({
        id:reference.id,kind:reference.art,title:reference.titel,detail:reference.zusatz,
        target:{type:reference.ziel.typ,id:reference.ziel.id},
      })),
      history:result.verlauf.map(entry=>({id:entry.id,at:entry.zeit,actor:entry.akteur,text:entry.text,reason:entry.grund})),
      missingSources:result.quellenFehlen.map(source=>ORDER_CARD_TEMPLATE_COPY.recordSourceMissing(source)),
    }};
  },[orderId]);
  const bookTemplateWorkTime=useCallback<OrderWorkTimeBook>(async minutes=>{
    if(!snapshot)return {ok:false,message:ORDER_CARD_TEMPLATE_COPY.workTimeError};
    const result=await bookWorkTimeAction({
      auftragId:orderId,itemId:null,station:snapshot.card.station,minuten:minutes,
      tag:berlinCalendarDay(),korrigiertId:null,grund:null,clientEventId:crypto.randomUUID(),
    });
    if(result.code!=="OK")return {ok:false,message:result.message??ORDER_CARD_TEMPLATE_COPY.workTimeError};
    await load(true);
    return {ok:true};
  },[load,orderId,snapshot]);
  const saveTemplateExtraWork=useCallback<OrderExtraWorkSave>(async input=>{
    if(!snapshot)return {ok:false,message:ORDER_CARD_TEMPLATE_COPY.extraWorkError};
    const item=snapshot.card.items.find(candidate=>candidate.id===input.itemId);
    const line=item?.extraWork.find(candidate=>candidate.catalogPositionId===input.catalogPositionId);
    if(!item)return {ok:false,message:ORDER_CARD_TEMPLATE_COPY.extraWorkError};
    const key=JSON.stringify(["mehrarbeit",item.id,input.catalogPositionId,input.minutes,line?.lineVersion??0,snapshot.card.version]);
    const request=requestId(key,snapshot.card.version);
    const lineId=line?.lineId??request.clientEventId;
    const result=await changeOrderItemExtraWorkAction({
      lineId,orderId,itemId:item.id,catalogPositionId:input.catalogPositionId,
      minutes:input.minutes,active:true,expectedLineVersion:line?.lineVersion??0,
      expectedOrderVersion:request.expectedVersion,clientEventId:request.clientEventId,
    });
    if(result.code!=="OK")return {ok:false,message:result.message};
    const fresh=await load(true);
    if(!fresh?.card.items.find(p=>p.id===item.id)?.extraWork.some(l=>l.lineId===lineId && l.minutes===input.minutes && l.lineVersion===result.receipt.lineVersion))
      return {ok:false,message:ORDER_CARD_TEMPLATE_COPY.handy.buchungNachladen};
    forgetRequest(key,request.clientEventId);
    return {ok:true};
  },[forgetRequest,load,orderId,requestId,snapshot]);
  const materialRequests = useRef(new Map<string, MaterialRequest>());
  const photos = state.kind === "data" && state.card.id === orderId && !showingDevice ? state.card.partPhotos ?? [] : [];
  const gallery = photos.filter((photo, index) => photos.findIndex(other => other.receiptId === photo.receiptId) === index);
  const heroSrc = useOrderPartPhoto(gallery[0]);
  const [viewedReceipt, setViewedReceipt] = useState<string | null>(null);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const galleryIndex = gallery.findIndex(photo => photo.receiptId === viewedReceipt);
  const selectedPhoto = gallery[galleryIndex];
  const openedPhoto = useOrderPartPhotoState(selectedPhoto);
  function rememberOrderPosition(itemId: string) {
    const url = new URL(window.location.href);
    if (url.pathname !== `/orders/${orderId}`) return;
    url.searchParams.set("pos", itemId);
    url.searchParams.delete("werkzeug");
    window.history.replaceState(window.history.state, "", url);
  }
  const templateTools:OrderTemplateToolsModel|null=snapshot?(()=>{
    const lines=snapshot.card.items.flatMap(item=>item.extraWork);
    const amounts=lines.map(line=>line.amountCents);
    const totalCents=amounts.every((amount):amount is number=>amount!==null)?amounts.reduce((sum,amount)=>sum+amount,0):null;
    const quote=snapshot.card.commercialQuote;
    const plannedByPosition=quote?.positions.map(position=>position.plannedMinutes);
    const plannedMinutes=plannedByPosition?.length&&plannedByPosition.every((minutes):minutes is number=>minutes!==null&&minutes!==undefined)
      ? plannedByPosition.reduce((sum,minutes)=>sum+minutes,0)
      : quote?.plannedHours!=null&&Number.isFinite(Number(quote.plannedHours))?Math.round(Number(quote.plannedHours)*60):null;
    const basis=quote?.totalNetCents??null,limits=snapshot.workshop?.grenzen;
    return {
      identity:{customerName:snapshot.card.customerName,orderNumber:snapshot.card.orderNumber,title:snapshot.card.title},
      imageCount:state.kind==='data'?new Set(state.card.partPhotos?.map(photo=>photo.receiptId)).size:0,
      azZustand: snapshot.workshop?.azErinnerung?.zustand,
      workTime:snapshot.workshop?.arbeitszeit&&snapshot.workshop.zeitwahl?{
        todayMinutes:snapshot.workshop.arbeitszeit.auftrag.heuteMinuten,totalMinutes:snapshot.workshop.arbeitszeit.auftrag.gesamtMinuten,plannedMinutes,
        stepMinutes:snapshot.workshop.zeitwahl.rasterMinuten,quickMinutes:snapshot.workshop.zeitwahl.schnellwahlMinuten,
        maxMinutes:snapshot.workshop.zeitwahl.maximalMinuten,
      }:null,
      extraWork:{totalCents,hourlyRateCents:snapshot.master?.currentRate?.hourlyRateCents??null,stepMinutes:limits?.schrittMinuten??null,
        maxMinutes:limits?.maxMinutenJeTaetigkeit??null,
        marginCents:basis!==null&&limits?Math.floor(basis*limits.spielraumBasispunkte/10_000):null,
        stopCents:basis!==null&&limits?Math.floor(basis*limits.stoppBasispunkte/10_000):null,
        items:snapshot.card.items.map(item=>({id:item.id,name:item.name,lines:item.extraWork.map(line=>({lineId:line.lineId,receiptId:snapshot.extraWorkReceipts?.find(receipt=>receipt.id===line.lineId&&receipt.version===line.lineVersion)?.receiptId,catalogPositionId:line.catalogPositionId,minutes:line.minutes,lineVersion:line.lineVersion,amountCents:line.amountCents}))})),
        catalog:snapshot.master?.catalog.filter(position=>position.active).map(position=>({id:position.id,name:position.name,standardMinutes:position.standardMinutes}))??[],
      },
      quote:quote?{id:quote.quoteId,number:quote.quoteNumber,edition:quote.edition,totalNetCents:quote.totalNetCents}:null,
    };
  })():null;
  return <>
    {selectedPhoto && <Fotobetrachter titel={selectedPhoto.part} src={failedImage===selectedPhoto.receiptId?undefined:openedPhoto.src}
      original={openedPhoto.src} position={galleryIndex} anzahl={gallery.length} laedt={openedPhoto.loading}
      meldung={openedPhoto.failed || failedImage===selectedPhoto.receiptId ? "Das Original konnte nicht geladen werden." : undefined}
      waehlen={index => { if(gallery[index]){setFailedImage(null);setViewedReceipt(gallery[index].receiptId);} }}
      schliessen={()=>setViewedReceipt(null)} bildfehler={()=>setFailedImage(selectedPhoto.receiptId)}/>}
    <OrderCardView
      standVom={savedRead?.serverReadAt}
      deviceInvoiceId={mayReadPrices ? state.device?.invoiceId : undefined}
      onPreviewPaper={!showingDevice && snapshot && hasArea("auftraege") ? previewPaper : undefined}
      onOpenMaterial={!showingDevice && Boolean(snapshot && mayReadStock)}
      materialPanel={!showingDevice && snapshot ? <OrderMaterialPanel key={orderId} orderId={orderId} orderNumber={snapshot.card.orderNumber} pending={materialRequests.current} bookable={false}/> : undefined}
      materialBookingPanel={!showingDevice && snapshot ? (extraLineId)=><OrderMaterialPanel key={orderId} orderId={orderId} orderNumber={snapshot.card.orderNumber}
        extraLineId={extraLineId} pending={materialRequests.current} bookable={Boolean(extraLineId && mayBookStock)} booking/> : undefined}
      reportScrap={snapshot && !showingDevice && hasPermission("perm_op_status") && hasArea("auftraege") ? async (itemId,quantity,total,reason)=>{
        const key=JSON.stringify(["ausschuss",itemId,quantity,total,reason]);
        const request=requestId(key,snapshot.card.version);
        const result=await meldeAusschussAction({auftragId:orderId,itemId,menge:quantity,gesamtStueck:total,grund:reason,clientEventId:request.clientEventId});
        if(result.code!=="OK")return {ok:false,message:("message" in result && result.message) || "Ausschuss konnte nicht gespeichert werden."};
        const fresh=await load(true);
        if(!fresh)return {ok:false,message:"Meldung gespeichert. Auftragsstand erneut laden."};
        forgetRequest(key,request.clientEventId);window.dispatchEvent(new Event("kreile-sync-orders"));
        return {ok:true};
      } : undefined}
      heroPhoto={heroSrc && gallery[0] ? {src: heroSrc, alt: gallery[0].part, onOpen: () => setViewedReceipt(gallery[0].receiptId)} : undefined}
      renderPartPhoto={photo => photo.receiptId === gallery[0]?.receiptId && heroSrc
        ? <Image src={heroSrc} alt={photo.part} width={360} height={240} unoptimized referrerPolicy="no-referrer" />
        : <PartImage photo={photo}/>}
      onViewPhoto={id=>{setFailedImage(null);setViewedReceipt(id);}}
      leseFotoBeleg={async (intakeItemId, fileId, intakeOrderId) =>
        intakeOrderId === orderId ? leseOriginalBestaetigung(intakeItemId, fileId, { orderId }) : null}
      initialPhotosOpen={initialFocus==='photos'}
      onSavePartPhoto={snapshot && !showingDevice && offlineScope && hasPermission("perm_op_photos") && hasArea("auftraege") ? async (itemId,file,versuch) => {
        const card=snapshot.card;
        if(card.id!==orderId || !card.items.some(item=>item.id===itemId))return {code:"CONFLICT",message:ORDER_CARD_TEMPLATE_COPY.handy.fotoFehler};
        const result=await uploadContextOriginal({auftragId:orderId,teilId:itemId,fotoArt:"teile",
          phase:card.station==="angenommen"?"eingang":card.station==="galvanik"?"arbeit":"fertig",
          ...(card.station==="galvanik"?{uebergabeVersion:card.version}:{})},file,offlineScope,versuch);
        if(result.code==="OK"){
          await load(true);
          window.dispatchEvent(new Event("kreile-sync-orders"));
        }
        return result;
      } : undefined}
      initialReport={initialFocus==='report'} initialGoodsOut={initialFocus==='goods-out'}
      initialTool={initialFocus === 'work-time' || initialFocus === 'extra-work' || initialFocus === 'extra-work-approval' ? initialFocus : undefined}
      onRecordExtraWorkReply={snapshot && !showingDevice && mayReadPrices && hasArea('auftraege') && hasArea('preise') && packageSwitches?.p3_werkstatt ? async input => {
        if (!readServerReachability()) return { ok: false, message: ORDER_CONTENT_COPY.extraWorkApprovalUnavailable };
        const { recordPhoneExtraWorkApprovalAction } = await import('@/app/actions/orders.actions');
        const result = await recordPhoneExtraWorkApprovalAction({ orderId, ...input });
        if (result.code === 'INVOICE_ISSUED') return { ok: false, message: ORDER_CONTENT_COPY.invoiceAlreadyIssued(result.invoiceNumber) };
        if (result.code !== 'OK') return { ok: false, message: 'message' in result ? result.message : ORDER_CONTENT_COPY.extraWorkApprovalUnavailable };
        window.dispatchEvent(new Event('kreile-sync-orders'));
        void load(true);
        return { ok: true };
      } : undefined}
      initialItemId={initialItemId}
      onSelectItem={fallbackHref === "/warendurchlauf" ? rememberOrderPosition : undefined}
      onSelectPhotoPosition={rememberOrderPosition}
      initialSurfaceAssignmentOpen={initialFocus==='surface'}
      photoPanel={state.kind==='data'&&(snapshot||showingDevice)?<div id={`order-documents-${state.card.id}`}><DomainAttachmentPanel targetType="ORDER" targetId={state.card.id} serverBusy={showingDevice}/></div>:null}
      pickupPanel={snapshot?.card.id===orderId && snapshot.card.freeze && snapshot.card.station==='fertig' &&
        snapshot.card.handoverMode==='pickup' && snapshot.pickup!==undefined && hasArea('auftraege') && !showingDevice
        ? <PickupAppointmentForm key={orderId+':'+(snapshot.pickup?.eventId??'new')} current={snapshot.pickup} save={async values=>{
          const previousEventId=snapshot.pickup?.eventId??null;
          const expectedVersion=snapshot.card.version;
          const key=['pickup',expectedVersion,previousEventId,values.date,values.startsAt,values.channel].join('/');
          const {clientEventId}=requestId(key,expectedVersion);
          const result=await submit(()=>setOrderPickupAppointmentAction({orderId,expectedVersion,previousEventId,clientEventId,...values}),{requestKeys:[key]});
          if(!result)return;
          if(result.code!=='OK'){await fail(result,{requestKey:key});return;}
          const fresh=await load(true);
          if(fresh?.pickup?.eventId===result.receipt.eventId){
            forgetRequest(key,clientEventId);
            window.dispatchEvent(new Event('kreile-sync-orders'));
          }else setFeedback({kind:'error',message:PICKUP_APPOINTMENT_COPY.confirmFailed});
        }}/> : null}
      complaintsPanel={state.kind==='data'&&snapshot&&!showingDevice?<ComplaintPanel filter={{orderId:state.card.id}} read={getComplaints}/>:null}
      state={state}
      actions={actions}
      templateTools={templateTools}
      detailsError={state.detailsError}
      readRecord={showingDevice?undefined:readRecord}
      onBookWorkTime={showingDevice?undefined:bookTemplateWorkTime}
      onSaveExtraWork={showingDevice?undefined:saveTemplateExtraWork}
      attachmentPanel={state.kind === "data" && attachmentVisible ? bildwunsch => (
          <OrderStationAttachmentPanel
            orderId={state.card.id}
            expectedVersion={state.card.version}
            bildwunsch={bildwunsch}
            initialItemId={initialItemId}
            items={state.card.items.map((item) => ({
              id: item.id,
              name: item.name,
            }))}
            ports={attachmentPorts}
          />
        ) : null}
      documentsPanel={state.kind === "data"&&snapshot&&!showingDevice ? <div id={`order-communication-${state.card.id}`}><CommunicationPanel targetType="ORDER" targetId={state.card.id} /></div> : null}
      agreementMessage={agreementMessage}
      onOpenCustomer={onOpenCustomer ?? storeCustomer}
      onOpenInvoice={openInvoice}
      onClose={close}
      onReload={() => { void load(true); }}
    />
    {invoiceCorrectionDialog?<InvoiceSourceCorrectionDialog orderNumber={invoiceCorrectionDialog.orderNumber} busy={feedback.kind==='submitting'}
      error={feedback.kind==='error'||feedback.kind==='conflict'?feedback.message:null}
      onCancel={()=>{if(!invoiceCorrectionInFlight.current)setInvoiceCorrectionDialog(null)}} onConfirm={()=>void confirmInvoiceCorrection()}/>:null}
    {agreementDialog && state.kind === "data" ? <CustomerAgreementDialog
      target={{
        customerId: state.card.customerId,
        customerNumber: snapshot?.card.customerNumber ?? null,
        customerName: state.card.customerName,
        order: { id: state.card.id, orderNumber: state.card.orderNumber },
      }}
      mode={agreementDialog.mode}
      agreement={agreementDialog.agreement}
      onSave={saveCustomerAgreementAction}
      onRevoke={revokeCustomerAgreementAction}
      onClose={() => setAgreementDialog(null)}
      onMessage={setAgreementMessage}
      onReload={async () => {
        const fresh = await load(true);
        if (!fresh) throw new Error("ORDER_CARD_AGREEMENT_RELOAD_FAILED");
      }}
    /> : null}
  </>;
}
