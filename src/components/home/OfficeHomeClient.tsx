"use client";
import dynamic from 'next/dynamic';
import {createPortal} from 'react-dom';
import {useTageskopfZiel} from '@/ui/kr/AppShell';
import {APP_SHELL_COPY,GERAET_ZUERST_COPY,V45_TEXT,INVOICE_DELIVERY_COPY,PAGE_READ_COPY,TODAY_MODEL_COPY,ORDER_STATION_COPY,TODAY_PLAN_COPY} from '@/ui/situationCatalog';
import {MAIL_IMPORT_COPY,INTAKE_MAIL_ADDRESS_MISSING_COPY} from "@/ui/situationCatalog";

import { Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { confirmInvoiceHandoverAction,listOutlookInboxAction } from "@/app/actions/communications.actions";
import { requestGlobalCreate } from "@/components/layout/GlobalCreateFlow";
import { usePermissions } from "@/lib/auth/PermissionsContext";
import { useOverlayStore } from "@/lib/overlayStore";
import type { AppRole } from "@/lib/auth/authorizationContract";
import type { TodayDashboard, TodayItem, TodayLayoutItem } from "@/lib/server/todayDashboard";
import { deriveTodayReminder, type TodayChallengeReason, type TodayProductionWeek, type TodayReminderMode } from "@/lib/today/todayDashboardPolicy";
import {OfficeOutlookBusy} from "./OfficeOutlookBusy";
import { OfficeDaySchedule } from "./OfficeDaySchedule";
import {OfficeInvoiceControl} from './OfficeInvoiceControl';
import weekStyles from './OfficeWeekControl.module.css';
import type { OrdersHomeProjection, OrdersHomeSource } from "@/modules/orders/public";
import { IntakeDraftList, type IntakeDraftResult } from "@/modules/eingang/public";
import { discardIntakeDraftAction } from "@/app/actions/eingang.actions";
import { Button, Dialog, Fakten, HandlungsListe, Hinweis, Icon, Kachel, Lageleiste, SeitenKopf, sortHandlungsEintraege, useListenTastatur, Zustand, type Geraet, type HandlungsArt } from "@/ui/kr";
import { Tagescockpit, Kennzahl, Prioritaetskarte } from '@/ui/kr/design-final/Tagescockpit';
import {OfficePriorityCard} from './OfficePriorityCard';
import dayStyles from './OfficeDay.module.css';
import { GlasDialog } from '@/ui/kr/design-final/GlasDialog';
import { useLangdruck } from '@/ui/kr/design-final/useLangdruck';

const CommunicationPanel=dynamic(()=>import('@/components/communication/CommunicationPanel').then(module=>module.CommunicationPanel));
const OfficeOwnNotes=dynamic(()=>import('./OfficeOwnNotes').then(module=>module.OfficeOwnNotes),{ssr:false});
const CalendarOrders=dynamic(()=>import('@/app/orders/OrdersAppAdapter').then(module=>module.OrdersAppAdapter),{
  ssr:false,
  loading:()=> <p role="status">{PAGE_READ_COPY.loading}</p>,
});

export type TodayHomeReadState = {source:'modell'|'live';pending:boolean;incomplete:boolean;pollMs:number;maxPollMs?:number;rebuild:boolean;revision?:string;revisions?:Record<string,string>;deferredReads?:boolean;preparedAt?:string};
type OfficeIdentity = { cacheLoginScope?:string; role: AppRole; canCreateOrder: boolean; canWorkOrders: boolean; canDelegate: boolean; dashboard: TodayDashboard;modelRead?:TodayHomeReadState };
export type OfficeHomeModel =
  | ({ kind: "data"; projection: OrdersHomeProjection } & OfficeIdentity)
  | ({ kind: "empty"; projection: OrdersHomeProjection } & OfficeIdentity)
  | ({ kind: "partial"; projection: null } & OfficeIdentity)
  | { kind: "no_areas" }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };
export type TodayHomePart='week'|'notices'|'counts';
export type TodayHomePartResult={code:'SOURCE_INCOMPLETE';part:TodayHomePart}|{code:'OK';part:'week';data:TodayProductionWeek}|{code:'OK';part:'notices';missing:string[]}|{code:'OK';part:'counts'};
type BasicResult = { code: string; message?: string };
type AssignmentResult = BasicResult & { receipt?: { aggregateVersion: number } };
type MailPreview = { id: string; subject: string; senderName: string; senderAddress: string|null; receivedAt: string|null; preview: string; body: string };
export type OfficeHomePorts = {
  savePreferences: (layout: TodayLayoutItem[]) => Promise<BasicResult>;
  saveReminder: (input: { itemKey: string; mode: TodayReminderMode; dueDate?: string }) => Promise<BasicResult>;
  assignOrder: (input: { orderId: string; assigneeUserId: string; expectedVersion: number; clientEventId: string }) => Promise<AssignmentResult>;
  handBackOrder: (input: { orderId: string; expectedVersion: number; clientEventId: string }) => Promise<AssignmentResult>;
};

const FIELD_LABELS: Record<TodayItem["field"], string> = { action: "Heute zu tun", today: "Heute fällig", assign: "Zuordnen", money: "Geld einfordern", bundle: "Bündel-Vorschlag" };
const preparedClock=new Intl.DateTimeFormat('de-DE',{timeStyle:'short',timeZone:'Europe/Berlin'});
const KEINE_ANORDNUNG: TodayLayoutItem[] = [];
const ANORDNUNG_STIL = `.tag-anordnen-knopf { animation: tag-anordnen-einblenden 200ms ease-out; }
.tag-anordnen-kachel { cursor: grab; touch-action: none; outline: 2px dashed var(--kr-ebene-linie); outline-offset: 4px; }
.tag-anordnen-kachel:focus-visible { outline-color: currentColor; }
.tag-anordnen-kachel[data-zieht] { cursor: grabbing; position: relative; z-index: 5; outline-style: solid; box-shadow: var(--kr-arbeit-kartenschatten); pointer-events: none; }
@keyframes tag-anordnen-einblenden { from { opacity: 0; } to { opacity: 1; } }
@media (pointer: coarse) { .tag-anordnen-tasten { display: none; } }
@media (prefers-reduced-motion: reduce) { .tag-anordnen-knopf { animation: none; } }`;

async function readHomeIntakeDrafts(): Promise<IntakeDraftResult> {
  const response = await fetch("/api/intake-drafts", { cache: "no-store", credentials: "same-origin" });
  return response.json() as Promise<IntakeDraftResult>;
}

export function statusLabel(order: OrdersHomeSource): string { const status = order.statusText?.trim() || order.status; return ORDER_STATION_COPY[status.toLowerCase()] ?? ORDER_STATION_COPY[order.station.toLowerCase()] ?? "Status nicht hinterlegt"; }
export function dayGreeting(hour: number): string { return hour < 12 ? "Guten Morgen" : hour < 18 ? "Guten Tag" : "Guten Abend"; }
function berlinHour(now: Date): number { const hour = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "numeric", hourCycle: "h23" }).formatToParts(now).find((part) => part.type === "hour")?.value; return Number(hour ?? now.getHours()); }
export type DayLine = { salutation: string; urgent: number; other: number };
export function dayLineParts(orders: readonly OrdersHomeSource[], displayName: string, now = new Date()): DayLine { const firstName = displayName.trim().split(/\s+/)[0] ?? ""; const urgent = orders.filter((order) => order.risk === "red" || order.risk === "blocked").length; return { salutation: firstName ? `${dayGreeting(berlinHour(now))}, ${firstName}.` : `${dayGreeting(berlinHour(now))}.`, urgent, other: orders.length - urgent }; }
function readDevice(): Geraet { if (window.innerWidth <= 699) return "handy"; if (window.innerWidth <= 1399 && window.matchMedia?.("(pointer: coarse)").matches) return "tablet"; return "desktop"; }
function subscribeDevice(onChange: () => void) { window.addEventListener("resize", onChange); return () => window.removeEventListener("resize", onChange); }
function actionType(item: TodayItem): HandlungsArt { return item.urgency === "conflict" ? "konflikt" : item.urgency === "warning" ? "warnung" : "entscheidung"; }
function reminderLabel(value: string) { return `Aufgeschoben bis ${new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Berlin" }).format(new Date(value))} · zählt weiter mit`; }
function assignmentDeadline(value?: string) { return value ? `Frist ${new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeZone: "Europe/Berlin" }).format(new Date(`${value.slice(0, 10)}T12:00:00Z`))}` : "bis erledigt"; }

export function OfficeHomeClient({ model:initialModel, ports, weekControl, standVom }: { model: OfficeHomeModel; ports: OfficeHomePorts; weekControl?:ReactNode; standVom?:string }) {
  const deviceStand = standVom !== undefined;
  const headingTarget=useTageskopfZiel();
  const pendingControl = deviceStand ? { disabled: true, "aria-busy": true } : {};
  const [polled,setPolled]=useState<{base:OfficeHomeModel;value:OfficeHomeModel}|null>(null);
  const model=polled?.base===initialModel?polled.value:initialModel;
  const openOrder = useOverlayStore((state) => state.openOrder);
  const openQuote = useOverlayStore((state) => state.openQuote);
  const openInvoice = useOverlayStore((state) => state.openInvoice);
  const overlayOffen = useOverlayStore((state) => Boolean(state.stack?.length));
  const { hasArea, loading: permissionsLoading } = usePermissions();
  // SyncProvider refreshes U3 through its canonical Action with a pre-request
  // generation fence. An RSC model must never adopt a newer cache generation.
  const router = useRouter();
  const device = useSyncExternalStore(subscribeDevice, readDevice, () => "desktop" as const);
  const [filter, setFilter] = useState<HandlungsArt | "alle">("alle");
  const [later, setLater] = useState<TodayItem | null>(null);
  const [more, setMore] = useState<TodayItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [delegated, setDelegated] = useState<Record<string, { name: string; version: number; dueDate?: string }>>({});
  const [invoiceMail,setInvoiceMail]=useState<NonNullable<TodayItem['invoiceMail']>|null>(null);
  const invoiceHandoverRequests=useRef(new Map<string,{key:string;busy:boolean}>());
  const [mailId, setMailId] = useState<string | null>(null);
  const [mailPreview, setMailPreview] = useState<MailPreview | null>(null);
  const [mailMessage, setMailMessage] = useState("");
  const [sheet,setSheet] = useState<"steps"|"done"|"today"|"week"|"assign"|"waiting"|null>(null);
  const [sheetOpener,setSheetOpener] = useState<HTMLButtonElement|null>(null);
  const [mobileSummary,setMobileSummary]=useState<HTMLDivElement|null>(null);
  const [schedulePeriod,setSchedulePeriod]=useState('today');
  const [calendarOpen,setCalendarOpen]=useState(false);
  const [calendarOpener,setCalendarOpener]=useState<HTMLButtonElement|null>(null);
  const calendarChanged=useRef(false);
  const calendarMounted=calendarOpener!==null;
  useEffect(()=>{
    if(!calendarMounted)return;
    const recordChange=()=>{calendarChanged.current=true;};
    window.addEventListener('kreile-sync-orders',recordChange);
    return ()=>window.removeEventListener('kreile-sync-orders',recordChange);
  },[calendarMounted]);
  const modelPoll=useRef<((changed?:boolean)=>Promise<void>)|null>(null);
  const [failedDetailRead,setFailedDetailRead]=useState<OfficeHomeModel|null>(null);
  useEffect(()=>{
    if(deviceStand||!('dashboard'in initialModel)||!initialModel.modelRead||!initialModel.cacheLoginScope)return;
    const scope=initialModel.cacheLoginScope,controller=new AbortController();
    const deferredReads=initialModel.modelRead.deferredReads===true;
    // A matching revision cannot qualify details still missing from the view.
    let stopped=false,running=false,rerun=false,timer:ReturnType<typeof setTimeout>|undefined,
      revision=deferredReads||initialModel.modelRead.incomplete?undefined:initialModel.modelRead.revision;
    const baseDelay=initialModel.modelRead.pollMs,maxDelay=Math.max(baseDelay,initialModel.modelRead.maxPollMs??baseDelay);
    let nextDelay=baseDelay,pending=initialModel.modelRead.pending,needsFirstDetailRead=deferredReads;
    const poll=async(changed=false)=>{
      if(stopped)return;if(running){if(changed)rerun=true;return;}
      running=true;if(timer)clearTimeout(timer);
      let again=pending;
      try{
      try{
        const response=await fetch('/api/heute/modell?nur=veraltet',{credentials:'same-origin',cache:'no-store',signal:controller.signal,headers:{'X-Kreile-Login-Scope':scope,...(revision?{'If-None-Match':'"'+revision+'"'}:{})}});
        if(response.status===401||response.status===403){again=false;return;}
        if(response.status===304){nextDelay=Math.min(maxDelay,Math.max(baseDelay,nextDelay*2));return;}
        if(!response.ok)throw Error('TODAY_MODEL_READ_UNAVAILABLE');
        const result=await response.json() as {code?:string;model?:OfficeHomeModel};
        if(stopped)return;
        if(result.code!=='OK'||!result.model||!('dashboard'in result.model))throw Error('TODAY_MODEL_RESPONSE_INCOMPLETE');
        if(result.model.cacheLoginScope!==scope){again=false;return;}
        const next=result.model,previousRevision=revision;
        revision=next.modelRead?.incomplete||next.modelRead?.deferredReads?undefined:next.modelRead?.revision;
        if(needsFirstDetailRead){needsFirstDetailRead=false;setFailedDetailRead(null);}
        setPolled({base:initialModel,value:next});
        pending=again=next.modelRead?.pending===true;
        nextDelay=revision&&revision!==previousRevision?baseDelay:Math.min(maxDelay,Math.max(baseDelay,nextDelay*2));
      }catch{
        if(stopped||controller.signal.aborted)return;
        if(needsFirstDetailRead)setFailedDetailRead(initialModel);
        else setMessage(PAGE_READ_COPY.sourceIncomplete);
        nextDelay=Math.min(maxDelay,Math.max(baseDelay,nextDelay*2));
      }
      }finally{if(!stopped&&again)timer=setTimeout(()=>{void poll();},nextDelay);running=false;if(rerun&&!stopped){rerun=false;queueMicrotask(()=>{void poll();});}}
    };
    modelPoll.current=poll;
    const resume=()=>{if(document.visibilityState==='visible')void poll(true);};
    window.addEventListener('focus',resume);document.addEventListener('visibilitychange',resume);
    if(initialModel.modelRead.pending)timer=setTimeout(()=>{void poll();},deferredReads?0:baseDelay);
    return ()=>{window.removeEventListener('focus',resume);document.removeEventListener('visibilitychange',resume);stopped=true;controller.abort();if(timer)clearTimeout(timer);if(modelPoll.current===poll)modelPoll.current=null;};
  },[initialModel,deviceStand]);
  const refreshToday=()=>{if(modelPoll.current)void modelPoll.current(true);else router.refresh();};
  const aktuellesModell = 'dashboard' in model ? model : null;
  const anordnenBereich = useRef<HTMLElement>(null), anordnenKnopf = useRef<HTMLDivElement>(null);
  const anordnung = useKachelAnordnung(Boolean(aktuellesModell?.dashboard.anordnenErlaubt && !aktuellesModell.modelRead?.deferredReads
    && !deviceStand && !permissionsLoading && !later && !more && !invoiceMail && !mailId && !calendarMounted && !overlayOffen),
    aktuellesModell?.dashboard.layout ?? KEINE_ANORDNUNG, ports.savePreferences, refreshToday, anordnenBereich, anordnenKnopf);
  const customize = Boolean(anordnung.entwurf);
  function finishCalendar() {
    setCalendarOpen(false);
    setCalendarOpener(null);
    if(calendarChanged.current){
      calendarChanged.current=false;
      refreshToday();
    }
  }
  const openMail = async (graphMessageId: string) => {
    setMailId(graphMessageId);
    setMailPreview(null);
    setMailMessage("");
    try {
      const result = await listOutlookInboxAction();
      if (result.code !== "OK") {
        setMailMessage(result.message);
        return;
      }
      const found = result.data.find((mail) => mail.id === graphMessageId);
      if (!found) {
        setMailMessage("Die ausgewählte Mail ist nicht mehr im Postfach verfügbar.");
        return;
      }
      setMailPreview(found);
    } catch (error) {
      console.error("[TODAY_MAIL_READ_FAILED]", { graphMessageId, error });
      setMailMessage("Die Mail konnte nicht sicher gelesen werden.");
    }
  };
  const opensOriginal = (item: TodayItem) => !item.invoiceMail && (
    (item.kind === "order" && Boolean(item.orderId) && !item.surfaceAssignments?.length &&
      !(item.key.startsWith("source-order:") && item.primaryActionLabel === TODAY_MODEL_COPY.reload)) ||
    (item.kind === "invoice" && Boolean(item.invoiceId))
  );
  const primary = (item: TodayItem) => { if (deviceStand && !opensOriginal(item)) return; if(sheet)setSheet(null); if(item.key.startsWith('source-order:')&&item.primaryActionLabel===TODAY_MODEL_COPY.reload){if(modelPoll.current)void modelPoll.current();else router.refresh();return;} if(item.invoiceMail){setInvoiceMail(item.invoiceMail);}else if((item.kind==='complaint'||item.kind==='task')&&item.target){const handled=!window.dispatchEvent(new CustomEvent('kreile:oeffne',{cancelable:true,detail:{ziel:item.target.screen,arg:item.target.arg}}));if(!handled)setMessage(item.kind==='task'?'Aufgabe konnte nicht geöffnet werden · sie bleibt gespeichert.':'Aktion konnte nicht geöffnet werden · Reklamation bleibt offen.');}else if (item.kind === "order" && item.orderId) { if(item.surfaceAssignments?.length) openOrder(item.orderId,"surface"); else openOrder(item.orderId); } else if (item.kind === "mail" && item.graphMessageId) void openMail(item.graphMessageId); else if (item.kind === "invoice" && item.invoiceId) openInvoice(item.invoiceId); else if (item.kind === "bundle" && item.bundleSurface) router.push(`/warendurchlauf?bundle=1&surface=${encodeURIComponent(item.bundleSurface)}`); };
  const dashboardItems = model.kind === "data" || model.kind === "empty" || model.kind==='partial' ? model.dashboard.items : [];
  const keyboardItems = sortHandlungsEintraege(dashboardItems.filter((item) => item.field === "action" && !item.assignedToName && !delegated[item.key] && (filter === "alle" || actionType(item) === filter)).map((item) => ({ item, art: actionType(item), gedimmt: Boolean(item.snoozedUntil), termin: item.dueDate })));
  const keyboardSelection = useListenTastatur({
    anzahl: keyboardItems.length,
    aktiv: device === "desktop" && (!sheet || sheet === "steps") && !overlayOffen && !calendarMounted && !later && !more && !customize && (model.kind === "data" || model.kind === "empty" || model.kind==='partial'),
    onHaupt: (index) => { const item = keyboardItems[index]?.item; if (item) primary(item); },
    onSpaeter: (index) => { const item = keyboardItems[index]?.item; if (item && !deviceStand) setLater(item); },
  });
  if (model.kind === "no_areas") return <section data-testid="rolf-v11-home"><SeitenKopf titel={TODAY_MODEL_COPY.homeTitle} werkzeug={weekControl} /><Zustand art="leer" text={TODAY_MODEL_COPY.noAreas} /></section>;
  if (model.kind === "denied" || model.kind === "error") return <section data-testid="rolf-v11-home"><SeitenKopf titel={TODAY_MODEL_COPY.homeTitle} /><Zustand art={model.kind === "error" ? "fehler" : "gesperrt"} text={model.kind === "error" ? TODAY_MODEL_COPY.ordersUnavailable : TODAY_MODEL_COPY.dayForbidden} aktion={model.kind === "error" ? { text: PAGE_READ_COPY.reload, onClick: () => router.refresh() } : undefined} /></section>;

  const canStartOrder = model.canCreateOrder && !permissionsLoading && hasArea("eingang");
  const canWorkOrders = model.canWorkOrders && !permissionsLoading && hasArea("auftraege");
  const canDelegate = model.canDelegate && canWorkOrders;
  const companyHasOrders = model.projection===null?null:model.projection.orders.length > 0;
  const orderNumbers = new Map(model.projection?.orders.map(order => [order.id, order.orderNumber] as const));
  const waitingForDetails=model.modelRead?.deferredReads===true;
  const preparedAt=waitingForDetails?model.modelRead?.preparedAt:undefined;
  const preparedStand=preparedAt?TODAY_MODEL_COPY.preparedStand(preparedClock.format(new Date(preparedAt))):null;
  const outlookMessage=waitingForDetails?null:model.dashboard.outlookMessage;
  const filtered = filter === "alle" ? model.dashboard.items : model.dashboard.items.filter((item) => actionType(item) === filter);
  const collectionNotices = model.dashboard.collectionNotices ?? [];
  const dashboardHasVisibleContent = model.dashboard.items.length > 0 || collectionNotices.length > 0;
  const counts = model.dashboard.items.filter((item) => item.field === "action" && !item.assignedToName && !delegated[item.key]).reduce<Record<HandlungsArt, number>>((sum, item) => { sum[actionType(item)] += 1; return sum; }, { konflikt: 0, entscheidung: 0, warnung: 0 });
  const primaryLabel = (item: TodayItem) => item.primaryActionLabel ?? (item.kind === "order" && item.field === "today" ? TODAY_MODEL_COPY.goodsOut : item.kind === "order" ? TODAY_MODEL_COPY.openOrder : item.kind === "mail" ? TODAY_MODEL_COPY.viewMail : item.kind === "invoice" ? TODAY_MODEL_COPY.collectMoney : TODAY_MODEL_COPY.openBundle);
  const undoDelegation = async (item: TodayItem, version: number) => { if (!item.orderId) return; setBusy(true); const result = await ports.handBackOrder({ orderId: item.orderId, expectedVersion: version, clientEventId: crypto.randomUUID() }); setBusy(false); if (result.code === "OK") { setDelegated((current) => { const next = { ...current }; delete next[item.key]; return next; }); setMessage("Zurückgeholt"); router.refresh(); } else setMessage(result.message ?? "Weitergabe nicht zurückgeholt."); };
  const confirmInvoiceHandover=async(item:TodayItem)=>{
    if(!item.invoiceMail)return;
    const id=item.invoiceMail.documentId,prior=invoiceHandoverRequests.current.get(id);
    if(prior?.busy)return;
    const request={key:prior?.key??crypto.randomUUID(),busy:true};invoiceHandoverRequests.current.set(id,request);
    try{const result=await confirmInvoiceHandoverAction({invoiceId:id,clientRequestId:request.key});setMessage(result.message);if(result.code==='OK')refreshToday();}
    catch{setMessage(INVOICE_DELIVERY_COPY.manualHandoverFailed);}
    finally{request.busy=false;}
  };
  const entries = (field: TodayItem["field"]) => filtered.filter((item) => item.field === field).map((item) => {
    const assignment = delegated[item.key] ?? (item.assignedToName ? { name: item.assignedToName, version: item.assignmentVersion ?? item.orderVersion ?? 1, dueDate: item.dueDate } : null);
    const orderNumber = item.kind === "order" && item.orderId ? orderNumbers.get(item.orderId) : undefined;
    const prefix = orderNumber ? `${orderNumber} · ` : "";
    const hasPrefix = prefix !== "" && item.title.startsWith(prefix);
    return ({
    key: item.key, art: actionType(item), id: hasPrefix ? orderNumber : undefined, titel: hasPrefix ? item.title.slice(prefix.length) : item.title, meta: item.snoozedUntil ? `${item.meta} · ${reminderLabel(item.snoozedUntil)}` : item.meta, gedimmt: Boolean(item.snoozedUntil || assignment), termin: item.dueDate, status: assignment ? { text: `bei ${assignment.name} · ${assignmentDeadline(assignment.dueDate)}`, ton: "info" as const, icon: "handoff" as const, aktion: { text: "Rückgängig", disabled: deviceStand, specId: "hbmehr.zuruckholen", onClick: () => void undoDelegation(item, assignment.version) } } : undefined,
    aktionen: [{ text: primaryLabel(item), disabled: deviceStand && !opensOriginal(item), kurz: "Öffnen", icon: "open" as const, art: "primaer" as const, specId: item.kind === "order" ? "hbmehr.auftrag-offnen" : undefined, onClick: () => primary(item) }, ...(item.invoiceMail?[{text:INVOICE_DELIVERY_COPY.manualHandover,disabled:deviceStand,icon:"check" as const,onClick:()=>void confirmInvoiceHandover(item)}]:[]), { text: "Später", icon: "clock" as const, spaeter: true, disabled: deviceStand, onClick: () => {setSheet(null);setLater(item);} }, ...(canDelegate && item.kind === "order" && model.dashboard.delegationTargets.length > 0 ? [{ text: "Weitere", disabled: deviceStand, icon: "more" as const, onClick: () => {setSheet(null);setMore(item);} }] : [])],
    onOeffnen: () => primary(item), onWeitere: deviceStand ? undefined : () => {setSheet(null);setMore(item);},
  }); });
  const saveReminder = async (mode: TodayReminderMode) => { if (!later) return; setBusy(true); const result = await ports.saveReminder({ itemKey: later.key, mode, dueDate: later.dueDate }); setBusy(false); if (result.code === "OK") { setMessage(result.message ?? "Erinnerung gespeichert"); setLater(null); refreshToday(); } else setMessage(result.message ?? "Erinnerung nicht gespeichert."); };
  const delegate = async (target: TodayDashboard["delegationTargets"][number]) => {
    if (!more?.orderId || !more.orderVersion) return;
    const { key, orderId, orderVersion, dueDate } = more;
    setBusy(true);
    const result = await ports.assignOrder({ orderId, assigneeUserId: target.userId, expectedVersion: orderVersion, clientEventId: crypto.randomUUID() });
    setBusy(false);
    if (result.code === "OK") {
      setDelegated((current) => ({ ...current, [key]: { name: target.displayName, version: result.receipt?.aggregateVersion ?? orderVersion + 1, dueDate } }));
      setMessage(`Bei ${target.displayName} · ${assignmentDeadline(dueDate)} · Rückgängig`);
      setMore(null);
      refreshToday();
    } else setMessage(result.message ?? "Zuweisung nicht gespeichert.");
  };
  const fieldHasContent = (field: TodayItem["field"]) => entries(field).length > 0 || (field === "money" && collectionNotices.length > 0);
  const focusField = (["action", "today", "assign", "money", "bundle"] as const).find((field) => fieldHasContent(field));
  const activeLayout = anordnung.reihenfolge;
  const partialMailState = <Hinweis ton="warn"><span>Mails nicht erreichbar · Zuordnen ohne Mails</span><Button data-spec-id="tag.erneut-laden" {...pendingControl} art="leise" icon="refresh" text="Erneut laden" onClick={() => router.refresh()} /></Hinweis>;
  const fieldCard = (item: TodayLayoutItem) => {
    const fieldEntries = entries(item.field);
    const hasCollectionNotices = item.field === "money" && collectionNotices.length > 0;
    const kachel = <Kachel key={item.field} titel={FIELD_LABELS[item.field]} icon={item.field === "money" ? "euro" : item.field === "bundle" ? "layers" : item.field === "assign" ? "mail" : "clock"} iconTon={item.field === "action" ? "warn" : "info"}>
    {item.field === "assign" && outlookMessage ? partialMailState : null}
    {fieldEntries.length ? <HandlungsListe eintraege={fieldEntries} geraet={device} fokus={item.field === focusField} auswahl={item.field === "action" ? keyboardSelection : -1} /> : null}
    {hasCollectionNotices ? <div className="kr-stapel">
      {collectionNotices.map((notice) => <div key={notice.id} className="kr-zeile r36-k--geplant" data-spec-id="tag.sammelrechnung-erstellen" aria-label={`Sammelrechnung ${notice.customerName} ${notice.month} · ${notice.orderCount} Aufträge · kommt mit Rechnungen`}>
        <div className="kr-zeile-main"><p className="kr-zeile-s">Sammelrechnung {notice.customerName} {notice.month} · {notice.orderCount} Aufträge · kommt mit Rechnungen</p></div>
      </div>)}
    </div> : null}
    {!waitingForDetails && !fieldEntries.length && !hasCollectionNotices && (item.field === "assign" && outlookMessage ? null : <Zustand art="leer" text="Keine Einträge." />)}
  </Kachel>;
    return model.dashboard.anordnenErlaubt ? <div key={item.field} data-anordnen-feld={item.field}
      className={customize && item.field !== 'action' ? 'tag-anordnen-kachel' : undefined}
      data-zieht={anordnung.zieht === item.field || undefined} role="group" aria-label={FIELD_LABELS[item.field]} {...anordnung.kachel(item.field)}>
      <div inert={customize}>{kachel}</div>
    </div> : kachel;
  };

  const daySchedule = canWorkOrders && model.dashboard.calendar && model.dashboard.orderSchedule ? <OfficeDaySchedule
    calendar={model.dashboard.calendar} schedule={model.dashboard.orderSchedule} orders={model.dashboard.orderActions?.rows ?? []}
    outlook={!deviceStand && !permissionsLoading && hasArea('mails') &&
      <OfficeOutlookBusy key={[model.cacheLoginScope,model.dashboard.calendar.today,schedulePeriod].join('/')} period={schedulePeriod==='week'?'week':'today'}/>}
    period={schedulePeriod} onPeriod={setSchedulePeriod}
    pending={waitingForDetails && failedDetailRead!==initialModel} onReload={refreshToday}
    onOpen={orderId=>openOrder(orderId)} deviceStand={deviceStand} onEdit={opener=>{setCalendarOpener(opener);setCalendarOpen(true);}} /> : null;
  const invoiceTile = model.dashboard.invoiceSheet && model.dashboard.invoiceMoney && model.dashboard.calendar &&
    <OfficeInvoiceControl key={model.cacheLoginScope} sheet={model.dashboard.invoiceSheet} money={model.dashboard.invoiceMoney} mobileSummary={mobileSummary}
      today={model.dashboard.calendar.today} deviceStand={deviceStand} onReload={refreshToday} onOpenInvoice={openInvoice}/>;
  const visibleLayout = activeLayout.filter(item => customize || fieldHasContent(item.field) || (item.field === 'assign' && outlookMessage));
  const source = model.dashboard.hauptaktionsQuelle;
  const visibleItems = model.dashboard.items.filter(item => activeLayout.some(slot => slot.field === item.field));
  const lead = source
    ? visibleItems.find(item => item.key === source.key && (!item.orderVersion || item.orderVersion === source.version))
    : source === undefined && model.dashboard.calendar
      ? visibleItems.find(item => !item.assignedToName && !delegated[item.key] && !item.snoozedUntil) : undefined;
  const orderId = lead?.orderId ?? (model.dashboard.orderActions?.rows.some(row =>
    row.orderId === source?.id && row.version === source.version) ? source?.id : undefined);
  const order = canWorkOrders && orderId ? model.projection?.orders.find(row => row.id === orderId) : undefined;
  const calendar = model.dashboard.calendar;
  const schedule = model.dashboard.orderSchedule;
  const assigned = model.dashboard.assignmentMetric;
  const overdue = calendar && schedule?.code==='OK' ? schedule.sources.filter(row=>row.dueDate<calendar.today).length : 0;
  const ready = model.dashboard.orderActions?.code==='OK' ? model.dashboard.orderActions.rows.filter(row=>
    row.read.erstblick.some(field=>field.key==='auftrag.lage' && field.werte.station==='fertig') && row.handoverMode!=='shipping') : undefined;
  const unnotified = ready?.every(row=>row.handoverMode==='pickup' && typeof row.noticeSent==='boolean')
    ? ready.filter(row=>!row.noticeSent).length : undefined;
  const quoteSchedule=model.dashboard.quoteSchedule;
  const priorityQuote=source && model.dashboard.quoteActions?.rows.find(row=>row.quoteId===source.id && row.version===source.version);
  const priorityMessage=source && model.dashboard.messageActions?.rows.find(row=>row.messageId===source.id && row.version===source.version);
  const quoteNumber=priorityQuote?.read.erstblick.find(field=>field.key==='kv.lage')?.werte.nummer;
  const quoteTitle=typeof quoteNumber==='string'?quoteNumber:undefined;
  const challenge=source && model.dashboard.challenges?.groups.find(group=>group.key===source.key);
  const reasons=challenge?.reasons.map(challengeText).filter(Boolean) ?? [];
  const waitingQuotes=quoteSchedule?.sources.filter(row=>row.state==='waiting');
  const openSheet = (name: NonNullable<typeof sheet>, opener: HTMLButtonElement) => {
    setFilter('alle');
    setSheetOpener(opener);
    setSheet(name);
  };
  const openMessageOriginal = (id: string) => {
    const event=new CustomEvent('kreile:oeffne',{cancelable:true,detail:{ziel:'mailein',arg:id}});
    if(window.dispatchEvent(event))setMessage(PAGE_READ_COPY.sourceIncomplete);
    else setSheet(null);
  };
  const dayDate = calendar?.today && new Intl.DateTimeFormat('de-DE', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Berlin',
  }).format(new Date(calendar.today + 'T12:00:00Z'));
  const heading = <div className={dayStyles.heading}>
    <div><h1 className="kr-seite-titel">{TODAY_MODEL_COPY.homeTitle}</h1>
      {dayDate && <time dateTime={calendar?.today}>{dayDate}</time>}</div>
    {weekControl}
  </div>;
  const listFilters = model.dashboard.items.length > 0 &&
    <Lageleiste zaehler={counts} filter={filter} onFilter={setFilter} gesund={[]} />;
  const list = <div className="kr-stapel">{listFilters}{visibleLayout.map(fieldCard)}</div>;
  const showListInline = customize || (!source && !calendar);
  const heroOrder=model.dashboard.orderActions?.rows.find(row=>row.orderId===order?.id &&
    row.version===(lead?.orderVersion ?? source?.version));
  const mainCard = lead || order || priorityMessage || (priorityQuote && quoteTitle) ? <OfficePriorityCard key={[model.cacheLoginScope,source?.key,lead?.key,order?.id,heroOrder?.version,heroOrder?.photo?.receiptId].join('/')}
    original={deviceStand?undefined:heroOrder?.photo} orderId={order?.id} orderNumber={order?.orderNumber} customerName={order?.customerName}
    onOpenOrder={id=>openOrder(id)} onAddPhoto={id=>openOrder(id,'photos')} kategorie={TODAY_MODEL_COPY.priority}
    symbol={<Icon name="alert"/>}
    titel={order ? [order.customerName, order.title].filter(Boolean).join(' · ') : lead?.title ?? quoteTitle ?? priorityMessage?.subject ?? TODAY_MODEL_COPY.message}
    begruendung={reasons[0] || lead?.meta || order?.detail || order?.statusText || ''}
    zusatz={reasons.slice(1).join(' ')}
    frist={order ? [order.dueLabel,order.dueValue].filter(Boolean).join(' ') : lead?.dueDate ?? priorityQuote?.validUntil ?? undefined}
    pigment={lead?.urgency === 'conflict' || order?.risk === 'red' ? 'risiko' : 'zusage'}
    stapel={visibleItems.length > 1} wechselSchluessel={lead?.key || order?.id}
    hauptaktion={priorityMessage ? <Button art="primaer" text={TODAY_MODEL_COPY.viewMessage} disabled={deviceStand}
      onClick={()=>openMessageOriginal(priorityMessage.messageId)}/> : lead
      ? <Button art="primaer" text={primaryLabel(lead)} disabled={deviceStand && !opensOriginal(lead)} onClick={()=>primary(lead)}/>
      : order ? <Button art="primaer" text={order.orderNumber} onClick={()=>openOrder(order.id)}/>
      : <Button art="primaer" icon="open" text={quoteTitle!} onClick={()=>openQuote(priorityQuote!.quoteId)}/>}
    verweise={order && lead && <><Button art="leise" text={APP_SHELL_COPY.viewWorkshop} onClick={()=>openOrder(order.id)}/>
      <Button art="leise" icon="open" text={TODAY_MODEL_COPY.file} onClick={()=>openOrder(order.id,'photos')}/></>}
  /> : null;
  const empty = !waitingForDetails && !dashboardHasVisibleContent && !source && !model.dashboard.datenluecken?.length && !outlookMessage && model.kind!=="partial" &&
    <div role="status"><Prioritaetskarte kategorie={TODAY_MODEL_COPY.priority} pigment="ruhig"
      titel={companyHasOrders ? TODAY_MODEL_COPY.nothingOpen : TODAY_MODEL_COPY.noOrders} begruendung=""
      hauptaktion={!companyHasOrders && canStartOrder ? <Button text={TODAY_MODEL_COPY.newIntake} icon="inbox" {...pendingControl}
        onClick={()=>requestGlobalCreate("DIRECT_INTAKE")}/> : null}/></div>;
  const priorityStand = !waitingForDetails && calendar && (model.kind==='partial' || source || model.dashboard.datenluecken?.length
    ? <Prioritaetskarte kategorie={TODAY_MODEL_COPY.priority} pigment="ruhig" titel={PAGE_READ_COPY.sourceIncomplete}
        begruendung="" hauptaktion={!deviceStand && <Button art="leise" text={PAGE_READ_COPY.reload} onClick={refreshToday}/>}/>
    : <Prioritaetskarte kategorie={TODAY_MODEL_COPY.priority} pigment="ruhig" titel={V45_TEXT.day$calm}
        begruendung="" hauptaktion={null}/>);
  const metricByField: Partial<Record<Feld, ReactNode>> = {
    today: canWorkOrders && schedule?.code === 'OK' &&
      <Kennzahl titel={FIELD_LABELS.today} wert={String(schedule.today)} pigment="tag" icon={<Icon name="calendar"/>}
        einordnung={overdue>0?TODAY_MODEL_COPY.overdueOrders(overdue):unnotified?TODAY_MODEL_COPY.unnotified(unnotified):undefined}
        detail={model.dashboard.ordersWithoutWorkTime!==undefined?TODAY_MODEL_COPY.withoutWorkTime(model.dashboard.ordersWithoutWorkTime):undefined}
        folge={TODAY_MODEL_COPY.upcoming(schedule.upcoming)} onOpen={opener=>openSheet('today',opener)}
        onFolge={opener=>openSheet('week',opener)}/>,
    assign: assigned?.code === 'OK' && model.dashboard.allowedFields.includes('assign') &&
      <Kennzahl titel={TODAY_MODEL_COPY.requests} wert={String(assigned.count)} pigment="kunden" icon={<Icon name="mail"/>}
        einordnung={assigned.count===0?undefined:TODAY_MODEL_COPY.inquiriesNeeded(assigned.count)}
        folge={quoteSchedule?.code==='OK'?TODAY_MODEL_COPY.waitingCount(quoteSchedule.waiting):undefined}
        onOpen={opener=>openSheet('assign',opener)} onFolge={opener=>openSheet('waiting',opener)}/>,
    money: invoiceTile,
  };
  const metricOrder = new Set<Feld>([...activeLayout.map(slot=>slot.field), 'today', 'assign', 'money']);
  const metrics = Array.from(metricOrder, field => <Fragment key={field}>{metricByField[field]}</Fragment>);
  return <section ref={anordnenBereich} data-testid="rolf-v11-home" data-spec-id="tag" aria-busy={deviceStand || undefined}
    onPointerMove={anordnung.beiZug} onPointerUp={anordnung.zugBeenden} onPointerCancel={anordnung.zugBeenden} onLostPointerCapture={anordnung.zugBeenden}
    onKeyDown={event => { if (event.key === 'Escape' && (customize || anordnung.knopfSichtbar)) { event.stopPropagation(); anordnung.abbrechen(); } }}>
    {model.dashboard.anordnenErlaubt && <style>{ANORDNUNG_STIL}</style>}
    {standVom !== undefined && <p role="status">{GERAET_ZUERST_COPY.stand(preparedClock.format(new Date(standVom)))}</p>}
    {!deviceStand && model.kind==='partial'?<Hinweis ton="warn">{PAGE_READ_COPY.partial}<Button art="leise" icon="refresh" text={PAGE_READ_COPY.reload} onClick={()=>router.refresh()}/></Hinweis>:null}
    {outlookMessage && !activeLayout.some((item) => item.field === "assign") ? partialMailState : null}
    {waitingForDetails && (failedDetailRead===initialModel
      ? <Hinweis ton="warn">{preparedStand&&<span>{preparedStand}</span>}{TODAY_MODEL_COPY.partUnavailable(FIELD_LABELS.action)}<Button art="leise" icon="refresh" text={TODAY_MODEL_COPY.reload} onClick={refreshToday}/></Hinweis>
      : <Zustand art="laedt" text={[preparedStand,TODAY_MODEL_COPY.mainRefreshing].filter(Boolean).join(' · ')}/>)}
    {(anordnung.meldung || message) && <Hinweis ton={!anordnung.meldung || anordnung.meldung === TODAY_MODEL_COPY.anordnenGespeichert ? 'ok' : 'warn'}>{anordnung.meldung || message}</Hinweis>}
    {customize && <div className="kr-schnellleiste">
      <p>{TODAY_MODEL_COPY.anordnenHinweis}<span className="tag-anordnen-tasten">{TODAY_MODEL_COPY.anordnenTasten}</span></p>
      <Button data-befehl="speichereAnordnung" text={TODAY_MODEL_COPY.anordnenBehalten} art="primaer" disabled={anordnung.speichert} onClick={() => void anordnung.behalten()} />
      <Button text={TODAY_MODEL_COPY.anordnenAbbrechen} art="leise" disabled={anordnung.speichert} onClick={anordnung.abbrechen} />
    </div>}
    {headingTarget && createPortal(heading,headingTarget)}
    <Tagescockpit kopf={<>{!headingTarget && heading}<div ref={setMobileSummary} className={dayStyles.mobileSummary} role="group" aria-label={APP_SHELL_COPY.mobileSituation}/></>} prioritaet={mainCard || empty || priorityStand}
      kalender={daySchedule} kennzahlen={metrics} kennzahlenLabel={APP_SHELL_COPY.situation}
      notizen={!deviceStand && <OfficeOwnNotes key={model.cacheLoginScope} loginScope={model.cacheLoginScope}/>}
      ergebnis={<>
        {model.dashboard.personalCompletions && <><Button art="leise" icon="check" text={TODAY_MODEL_COPY.completedForYou(model.dashboard.personalCompletions.length)}
          onClick={event=>openSheet('done',event.currentTarget)}/><small>{model.dashboard.personalCompletions[0]?.note}</small></>}
        {!showListInline && model.kind==='data' && visibleItems.length>0 &&
          <Button art="leise" text={TODAY_MODEL_COPY.furtherSteps(visibleItems.length)} onClick={event=>openSheet('steps',event.currentTarget)}/>}
      </>}
      warteschlange={<>
        {showListInline ? list : <Button art="leise" text={TODAY_MODEL_COPY.steps}
          onClick={event=>openSheet('steps',event.currentTarget)} />}
        {quoteSchedule && <Button art="leise" text={TODAY_MODEL_COPY.waiting} onClick={event=>openSheet('waiting',event.currentTarget)}/>}
        {!showListInline && anordnung.erlaubt && <Button art="leise" data-befehl="ordneKacheln"
          text={TODAY_MODEL_COPY.anordnen} onClick={anordnung.starten}/>}
        {device !== "desktop" && (canStartOrder || canWorkOrders) && <div className="kr-schnellleiste">
          {canStartOrder && !(empty && !companyHasOrders) && <Button {...pendingControl} art="primaer" icon="inbox" text={TODAY_MODEL_COPY.newIntake} onClick={()=>requestGlobalCreate("DIRECT_INTAKE")}/>}
          {canWorkOrders && <Button {...pendingControl} icon="truck" text={TODAY_MODEL_COPY.goodsOut} onClick={()=>router.push("/orders?station=fertig")}/>}
        </div>}
      </>}/>
    {!deviceStand && <IntakeDraftList readDrafts={readHomeIntakeDrafts} discardDraft={discardIntakeDraftAction} />}
    <GlasDialog offen={sheet!==null} ansicht="blatt" oeffner={sheetOpener}
      titel={sheet==='done'?TODAY_MODEL_COPY.completedTitle:sheet==='waiting'?TODAY_MODEL_COPY.waiting:sheet==='assign'?TODAY_MODEL_COPY.requests:sheet==='today'?FIELD_LABELS.today:sheet==='week'?TODAY_PLAN_COPY.week:TODAY_MODEL_COPY.steps}
      schliessenText={TODAY_MODEL_COPY.close} schliessenSymbol={<Icon name="x"/>} onSchliessen={()=>setSheet(null)} onGeschlossen={()=>setSheetOpener(null)}>
      {sheet==='done' && (model.dashboard.personalCompletions?.length
        ? <ul>{model.dashboard.personalCompletions.map(event=><li key={event.id}>{event.note}</li>)}</ul>
        : <p>{TODAY_MODEL_COPY.noPersonalCompletions}</p>)}
      {sheet==='steps' && list}
      {(sheet==='today' || sheet==='week') && calendar && schedule?.sources.filter(row=>sheet==='today'
        ? row.dueDate<=calendar.today : row.dueDate>calendar.today && row.dueDate<=calendar.throughDate)
        .sort((left,right)=>left.dueDate.localeCompare(right.dueDate)).map(row=>{
        const sourceOrder=model.dashboard.orderActions?.rows.find(item=>item.orderId===row.id && item.version===row.version);
        const number=sourceOrder?.read.erstblick.find(item=>item.key==='auftrag.lage')?.werte.nummer;
        return typeof number==='string'
          ? <Button key={row.id} art="leise" text={number+' · '+row.dueDate} onClick={()=>{setSheet(null);openOrder(row.id);}}/>
          : <p key={row.id}>{PAGE_READ_COPY.sourceIncomplete}</p>;
      })}
      {schedule?.code==='OK' && ((sheet==='today' && schedule.today===0) || (sheet==='week' && schedule.upcoming===0)) && <p>{TODAY_PLAN_COPY.empty}</p>}
      {sheet==='assign' && assigned?.code==='OK' && assigned.sources.map(ref=>{
        const message=model.dashboard.messageActions?.rows.find(row=>row.messageId===ref.id && row.version===ref.version);
        if(!message)return <p key={ref.id}>{PAGE_READ_COPY.sourceIncomplete}</p>;
        return <Button key={ref.id} art="leise" icon="mail" disabled={deviceStand}
          text={message.subject || TODAY_MODEL_COPY.viewMessage} onClick={()=>openMessageOriginal(ref.id)}/>;
      })}
      {sheet==='assign' && assigned?.code==='OK' && assigned.count===0 && <Zustand art="leer" text={TODAY_MODEL_COPY.noRequests}/>}
      {sheet==='waiting' && waitingQuotes?.map(wait=>{
        const quote=model.dashboard.quoteActions?.rows.find(row=>row.quoteId===wait.id && row.version===wait.version);
        const number=quote?.read.erstblick.find(field=>field.key==='kv.lage')?.werte.nummer;
        if(!quote || typeof number!=='string')return <p key={wait.id}>{PAGE_READ_COPY.sourceIncomplete}</p>;
        return <Button key={wait.id} art="leise" text={number+' · '+(quote.facts.accepted?TODAY_MODEL_COPY.waitingGoods:TODAY_MODEL_COPY.waitingCustomer)}
          onClick={()=>{setSheet(null);openQuote(wait.id);}}/>;
      })}
      {sheet==='waiting' && quoteSchedule?.code==='SOURCE_INCOMPLETE' && <Hinweis ton="warn">{PAGE_READ_COPY.sourceIncomplete}</Hinweis>}
      {sheet==='waiting' && quoteSchedule?.code==='OK' && !waitingQuotes?.length && <Zustand art="leer" text={TODAY_MODEL_COPY.noWaitingQuotes}/>}
    </GlasDialog>
    {showListInline && anordnung.knopfSichtbar && <div ref={anordnenKnopf} className="tag-anordnen-knopf">
      <Button data-befehl="ordneKacheln" text={TODAY_MODEL_COPY.anordnen} onClick={anordnung.starten} />
    </div>}
    {later ? <Dialog titel="Später erinnern" icon="clock" groesse="schmal" onSchliessen={() => setLater(null)}><div className="kr-stapel">{deriveTodayReminder("afternoon", later.dueDate) ? <Button data-spec-id="spaeter.heute-nachmittag" text="heute Nachmittag" icon="clock" disabled={busy} onClick={() => void saveReminder("afternoon")} /> : null}{deriveTodayReminder("tomorrow", later.dueDate) ? <Button data-spec-id="spaeter.morgen-fruh" text="morgen früh" icon="clock" disabled={busy} onClick={() => void saveReminder("tomorrow")} /> : null}{deriveTodayReminder("after_due", later.dueDate) ? <Button data-spec-id="spaeter.nach-dem-termin" text="nach dem Termin" icon="clock" disabled={busy} onClick={() => void saveReminder("after_due")} /> : null}<Button data-spec-id="spaeter.schliessen" art="leise" text="Schließen" onClick={() => setLater(null)} />{message ? <Hinweis ton="warn">{message}</Hinweis> : null}</div></Dialog> : null}
    {invoiceMail?<Dialog titel={V45_TEXT.out$action$unsent({invoice:invoiceMail.number,name:invoiceMail.customerName})} icon="mail" groesse="breit" onSchliessen={()=>setInvoiceMail(null)}><CommunicationPanel key={invoiceMail.documentId} targetType="CUSTOMER" targetId={invoiceMail.customerId} invoiceOriginal={invoiceMail}/></Dialog>:null}
    {calendarMounted ? <GlasDialog offen={calendarOpen&&canWorkOrders} titel={TODAY_PLAN_COPY.calendarTitle}
      ansicht="blatt" groesse="breit" oeffner={calendarOpener} dataSpecId="kalender"
      schliessenText={TODAY_PLAN_COPY.closeCalendar} schliessenSymbol={<Icon name="x" />}
      onSchliessen={()=>setCalendarOpen(false)} onGeschlossen={finishCalendar}>
      {canWorkOrders ? <div className={weekStyles.calendarWeek}><CalendarOrders initialView="woche" /></div> : null}
    </GlasDialog> : null}
    {mailId ? <Dialog titel="Mail" icon="mail" groesse="breit" onSchliessen={() => setMailId(null)}><div className="kr-stapel">
      {!mailPreview && !mailMessage ? <Hinweis>Mail wird gelesen …</Hinweis> : null}
      {mailMessage ? <Hinweis ton="warn">{mailMessage}</Hinweis> : null}
      {mailPreview ? <><Fakten zeilen={[{ k: "Von", v: `${mailPreview.senderName} · ${mailPreview.senderAddress??INTAKE_MAIL_ADDRESS_MISSING_COPY}` }, { k: "Eingegangen", v: mailPreview.receivedAt===null?MAIL_IMPORT_COPY.timeUnknown:new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Berlin" }).format(new Date(mailPreview.receivedAt)) }]} /><h3>{mailPreview.subject || "Mail ohne Betreff"}</h3><p>{mailPreview.body || mailPreview.preview || "Keine lesbare Nachricht vorhanden."}</p></> : null}
    </div></Dialog> : null}
    {more ? <Dialog titel="Weitere Aktionen" icon="more" groesse="schmal" onSchliessen={() => setMore(null)}><div className="kr-stapel">{more.invoiceMail?<Button text={INVOICE_DELIVERY_COPY.manualHandover} icon="check" onClick={()=>{setMore(null);void confirmInvoiceHandover(more);}}/>:model.dashboard.delegationTargets.map((target) => <Button key={target.userId} data-spec-id="hbmehr.weitergeben" text={`an ${target.displayName} geben`} icon="handoff" disabled={busy} onClick={() => void delegate(target)} />)}<Button data-spec-id="hbmehr.schliessen" art="leise" text="Schließen" onClick={() => setMore(null)} />{message ? <Hinweis ton="warn">{message}</Hinweis> : null}</div></Dialog> : null}
  </section>;
}

type Feld = TodayLayoutItem['field'];
const findeKachel = (bereich: HTMLElement | null, feld: Feld) => bereich?.querySelector<HTMLElement>(`[data-anordnen-feld="${feld}"]`);

function useKachelAnordnung(erlaubt: boolean, layout: TodayLayoutItem[], speichern: OfficeHomePorts['savePreferences'], nachladen: () => void, bereich: RefObject<HTMLElement | null>, knopf: RefObject<HTMLDivElement | null>) {
  const [entwurf, setEntwurf] = useState<TodayLayoutItem[] | null>(null);
  const [gespeichert, setGespeichert] = useState<{ basis: TodayLayoutItem[]; layout: TodayLayoutItem[] }>();
  const [sichtbar, setSichtbar] = useState(false);
  const [zieht, setZieht] = useState<Feld>();
  const [speichert, setSpeichert] = useState(false);
  const [meldung, setMeldung] = useState('');
  const basis = gespeichert?.basis === layout ? gespeichert.layout : layout;
  const ursprung = useRef<Feld>('action');
  const fokus = useRef<Feld | null>(null);
  const positionen = useRef<Map<string, DOMRect>>(new Map());
  const anfrage = useRef(false);
  const zug = useRef<{ id: number; feld: Feld; x: number; y: number; bis: number } | null>(null);
  const langdruck = useLangdruck();
  const knopfSichtbar = erlaubt && sichtbar && !entwurf;
  const zuletztErlaubt = useRef(erlaubt);
  useLayoutEffect(() => { zuletztErlaubt.current = erlaubt; }, [erlaubt]);

  useEffect(() => {
    if (!knopfSichtbar) return;
    knopf.current?.querySelector('button')?.focus();
    const timer = setTimeout(() => setSichtbar(false), 8000);
    const schliessen = (event: globalThis.PointerEvent) => {
      if (!knopf.current?.contains(event.target as Node)) setSichtbar(false);
    };
    window.addEventListener('pointerdown', schliessen);
    return () => { clearTimeout(timer); window.removeEventListener('pointerdown', schliessen); };
  }, [knopf, knopfSichtbar]);
  useLayoutEffect(() => {
    if (fokus.current) (findeKachel(bereich.current, fokus.current) ?? findeKachel(bereich.current, ursprung.current))?.focus({ preventScroll: true });
    if (!entwurf) fokus.current = null;
    if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      bereich.current?.querySelectorAll<HTMLElement>('[data-anordnen-feld]').forEach(kachel => {
        const vorher = positionen.current.get(kachel.dataset.anordnenFeld!);
        if (!vorher) return;
        const jetzt = kachel.getBoundingClientRect();
        kachel.animate?.([{ transform: `translate(${vorher.x - jetzt.x}px, ${vorher.y - jetzt.y}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
      });
    }
    positionen.current.clear();
  }, [bereich, entwurf, gespeichert]);

  function tauschen(von: Feld, nach?: string) {
    if (!entwurf || anfrage.current || von === nach || von === 'action' || nach === 'action') return;
    const quelle = entwurf.find(item => item.field === von);
    const ziel = entwurf.find(item => item.field === nach);
    if (!quelle || !ziel) return;
    bereich.current?.querySelectorAll<HTMLElement>('[data-anordnen-feld]').forEach(kachel => positionen.current.set(kachel.dataset.anordnenFeld!, kachel.getBoundingClientRect()));
    fokus.current = von;
    setEntwurf(entwurf.map(item => item === quelle ? {...item, order: ziel.order, column: ziel.column} : item === ziel ? {...item, order: quelle.order, column: quelle.column} : item).sort((a, b) => a.order - b.order));
  }

  function zugBeenden() {
    if (!zug.current) return;
    findeKachel(bereich.current, zug.current.feld)?.style.removeProperty('translate');
    zug.current = null;
    setZieht(undefined);
  }
  function beenden(feld: Feld) {
    fokus.current = feld;
    setEntwurf(null);
    zugBeenden();
  }
  return { erlaubt, knopfSichtbar, entwurf, reihenfolge: entwurf ?? basis, speichert, meldung, zieht,
    beiZug(event: PointerEvent<HTMLElement>) {
      const griff = zug.current;
      if (!griff || event.pointerId !== griff.id) return;
      const kachel = findeKachel(bereich.current, griff.feld);
      if (!kachel) return;
      kachel.style.removeProperty('translate');
      const rect = kachel.getBoundingClientRect();
      kachel.style.translate = `${event.clientX - griff.x - rect.left}px ${event.clientY - griff.y - rect.top}px`;
      const ziel = document.elementFromPoint?.(event.clientX, event.clientY)?.closest<HTMLElement>('[data-anordnen-feld]')?.dataset.anordnenFeld;
      if (ziel && ziel !== griff.feld && ziel !== 'action' && griff.bis <= performance.now()) {
        griff.bis = performance.now() + 260;
        tauschen(griff.feld, ziel);
      }
    },
    zugBeenden,
    starten() {
      setSichtbar(false);
      setMeldung('');
      fokus.current = ursprung.current;
      setEntwurf(basis);
      bereich.current?.scrollIntoView?.({ block: 'start' });
    },
    abbrechen() {
      if (anfrage.current) return;
      setSichtbar(false);
      setMeldung('');
      if (entwurf) beenden(ursprung.current);
      else findeKachel(bereich.current, ursprung.current)?.focus();
    },
    async behalten() {
      if (!entwurf || anfrage.current) return;
      anfrage.current = true;
      setSpeichert(true);
      try {
        const result = await speichern(entwurf);
        const ok = result.code === 'OK';
        if (ok || ['VALIDATION_ERROR', 'FORBIDDEN', 'UNAUTHORIZED'].includes(result.code)) {
          if (ok) setGespeichert({ basis: layout, layout: entwurf });
          beenden(ok ? fokus.current ?? ursprung.current : ursprung.current);
          setMeldung(ok ? TODAY_MODEL_COPY.anordnenGespeichert : TODAY_MODEL_COPY.anordnenRechte);
          nachladen();
        } else setMeldung(TODAY_MODEL_COPY.anordnenNetz);
      } catch { setMeldung(TODAY_MODEL_COPY.anordnenNetz); }
      finally { anfrage.current = false; setSpeichert(false); }
    },
    kachel(feld: Feld) {
      const beweglich = feld !== 'action';
      const anzeigen = () => {
        if (zuletztErlaubt.current) { ursprung.current = feld; fokus.current = null; setSichtbar(true); }
      };
      return { tabIndex: !erlaubt ? undefined : entwurf && !beweglich ? -1 : 0,
        onPointerDown(event: PointerEvent<HTMLDivElement>) {
          if (entwurf && beweglich && !anfrage.current && event.isPrimary && event.button === 0) {
            event.preventDefault();
            const rect = event.currentTarget.getBoundingClientRect();
            zug.current = { id: event.pointerId, feld, x: event.clientX - rect.left, y: event.clientY - rect.top, bis: 0 };
            bereich.current?.setPointerCapture?.(event.pointerId);
            setZieht(feld);
          } else langdruck.begin(event, erlaubt && !entwurf ? anzeigen : undefined);
        },
        onPointerMove: langdruck.beiBewegung,
        onPointerLeave: langdruck.stop,
        onPointerCancel: langdruck.stop,
        onPointerUp: langdruck.stop,
        onContextMenu(event: MouseEvent) { if (erlaubt && !entwurf) { event.preventDefault(); langdruck.stop(); langdruck.sperreKlick(); anzeigen(); } },
        onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
          if (event.target !== event.currentTarget || !erlaubt) return;
          if (!entwurf && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) { event.preventDefault(); anzeigen(); }
          const richtung = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
          if (entwurf && beweglich && richtung) { event.preventDefault(); tauschen(feld, entwurf[entwurf.findIndex(item => item.field === feld) + richtung]?.field); }
        },
        onClickCapture(event: MouseEvent) { if (entwurf || !langdruck.klickErlaubt(event.detail === 0)) { event.preventDefault(); event.stopPropagation(); } },
      };
    },
  };
}
function challengeText(reason: TodayChallengeReason) {
  const {date,amount} = reason.werte;
  if (reason.textKey === 'day.challenge_condition') return V45_TEXT.day$challenge_condition;
  if (typeof date !== 'string') return '';
  const day = new Intl.DateTimeFormat('de-DE',{timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
  if (reason.textKey === 'day.challenge_late') return V45_TEXT.day$challenge_late({date:day});
  return typeof amount === 'string' ? V45_TEXT.day$challenge_debt({date:day,amount}) : '';
}
