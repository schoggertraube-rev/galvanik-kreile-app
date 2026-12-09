"use client";
import {formatEuro} from '@/lib/domain/formatEuro';
import {ORDER_POSITION_SURFACES,normaliseOrderPositionUnit,orderPositionUnitLabel,orderPositionSurfaceLabel,suggestOrderPositionSurface} from '@/lib/orderPositionContract';
import { ORDER_CARD_TEMPLATE_COPY, ORDER_TERM_COPY } from "@/ui/ordersCopy";
import { GERAET_ZUERST_COPY } from "@/ui/offlineCopy";
import { DELIVERY_NOTE_PRINT_LABEL, GOODS_OUT_DIALOG_COPY, MANUAL_SHIPPING_DIALOG_COPY as versandCopy } from "@/ui/ausgangCopy";
import {ACTOR_COPY,QUOTE_CANCELLED_ORDER_COPY as cancelledCopy,ORDER_HANDOVER_COPY,CUSTOMER_CREDIT_COPY,E_INVOICE_COPY,E_INVOICE_CORRECTION_COPY} from "@/ui/situationCatalog";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import styles from "./orders.module.css";
import { HandyPositionsmeldung } from "./HandyPositionsmeldung";
import { FeststandHandy, HandyZurueck } from "@/ui/kr/design-final/FeststandHandy";
import { HandyTeilegalerie, type TeilefotoBelegLesen, type TeilefotoSpeichern } from "./HandyTeilegalerie";
import { Auftragskopf, Auftragsreiter } from "@/ui/kr/design-final";
import { OrderTemplateTools, type OrderExtraWorkApproval, type OrderExtraWorkSave, type OrderRecordRead, type OrderTemplateTool, type OrderTemplateToolsModel, type OrderWorkTimeBook } from "./OrderTemplateTools";
import {
  goodsOutAgreementButtonText,
  type OrderCardActionPorts,
  type OrderCardEvidence,
  type OrderCardGoodsOutMode,
  type OrderCardModel,
  type OrderCardShippingData,
  type OrderCardState,
} from "../server/types";
import {
  Button,
  Chip,
  Dialog,
  Auswahl,
  Eingabe,
  Fakten,
  Feld,
  Hinweis,
  Icon,
  Karte,
  KartenBlock,
  NaechsteAktion,
  Notiz,
  Schnellaktionen,
  Seitenblatt,
  Segment,
  Teil,
  Textfeld,
  Verlauf,
  ZahlungsSchwelle,
  Zustand,
  Zustandskette,
  useKrGeraet,
  type Geraet,
  type IconName,
  type SchnellAktion,
  type SchrittStatus,
} from "@/ui/kr";

export function InvoiceSourceCorrectionDialog({orderNumber,busy,error,onCancel,onConfirm}:{orderNumber:string;busy:boolean;error:string|null;onCancel:()=>void;onConfirm:()=>void}){
  return <Dialog titel={E_INVOICE_CORRECTION_COPY.action(orderNumber)} icon="edit" groesse="schmal" onSchliessen={onCancel} vorSchliessen={()=>!busy}
    meldung={error?{text:error,ton:'fehler'}:null}
    fuss={<><Button text={E_INVOICE_CORRECTION_COPY.cancel} disabled={busy} onClick={onCancel}/><Button art="primaer" icon="edit" text={E_INVOICE_CORRECTION_COPY.action(orderNumber)} disabled={busy} onClick={onConfirm}/></>}>
    <p>{E_INVOICE_CORRECTION_COPY.confirmation(orderNumber)}</p>
  </Dialog>;
}

const STATIONS = ["angenommen", "galvanik", "fertig", "zahlung", "abgeholt"] as const;
const SURFACE_OPTIONS = ORDER_POSITION_SURFACES.map(option=>option.label);

function money(cents: number | null) {
  return cents === null ? "Nicht belegt" : formatEuro(cents);
}

function dueLabel(value: string | null) {
  if (!value) return "Kein Termin belegt";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString("de-DE", { day: "2-digit", month: "long", year: "numeric" }) : "Termin nicht lesbar";
}

function readDevice(): Geraet {
  if (window.innerWidth <= 699) return "handy";
  if (window.innerWidth <= 1399 && window.matchMedia?.("(pointer: coarse)").matches) return "tablet";
  return "desktop";
}

function subscribeDevice(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

function formatMoment(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "Zeitpunkt nicht lesbar";
}

function stateText(state: Exclude<OrderCardState, { kind: "data" }>) {
  if (state.kind === "loading") return "Auftragskarte wird geladen.";
  if (state.kind === "not-found") return "Auftrag nicht vorhanden.";
  if (state.kind === "denied") return "Auftragskarte nicht freigegeben.";
  if (state.kind === "conflict") return "Auftragsstand nicht eindeutig.";
  return "Auftragskarte nicht verfügbar.";
}

function actionStatus(index: number, current: number): SchrittStatus {
  if (index < current) return "erledigt";
  if (index === current) return "aktiv";
  if (index === current + 1) return "bereit";
  return "warten";
}

function paymentModeLabel(mode: "vorkasse" | "abholung" | "rechnung" | "keiner"): string {
  if (mode === "vorkasse") return "Vorkasse";
  if (mode === "abholung") return "Abholung";
  if (mode === "keiner") return "Ohne Berechnung · Nacharbeit";
  return "Rechnung";
}

function paymentMethodLabel(method: "bar" | "ueberweisung" | "karte" | "guthaben"): string {
  if (method === "guthaben") return CUSTOMER_CREDIT_COPY.methodLabel;
  if (method === "bar") return "Bar";
  if (method === "ueberweisung") return "Überweisung";
  return "Karte";
}

type OrderCardData = Extract<OrderCardState, { kind: "data" }>["card"];

function agreementHintText(
  hint: NonNullable<OrderCardData["agreementHint"]>,
) {
  const date = hint.state === "revoked"
    ? formatMoment(hint.date)
    : dueLabel(hint.date);
  return hint.state === "revoked"
    ? `Absprache ${hint.label} widerrufen am ${date}`
    : `Absprache ${hint.label} abgelaufen am ${date}`;
}

function goodsOutMode(card: OrderCardData): OrderCardGoodsOutMode | null {
  if (card.handoverMode === "shipping") return "versand";
  if (card.handoverMode === "pickup") return "abholung";
  return null;
}

const EVIDENCE_SOURCE_LABEL: Record<OrderCardEvidence["source"], string> = {
  ORDER_STATION_ATTACHMENT: "Werkstattfoto",
  ORDER_INTAKE_ATTACHMENT: "Eingangsfoto",
  LEGACY_SCAN_UPLOAD: "Übernommener Scan",
};

const EVIDENCE_STATE_LABEL: Record<OrderCardEvidence["state"], string> = {
  VERIFIED: "Original geprüft",
  LEGACY_RECORDED: "Original erfasst",
  LEGACY_PARTIAL: "Original teilweise erfasst",
  NOT_RECORDED: "Original fehlt",
};

function evidenceLabel(entry: OrderCardEvidence): string {
  return `${EVIDENCE_SOURCE_LABEL[entry.source]} · ${EVIDENCE_STATE_LABEL[entry.state]}`;
}

function photoMissing(card: OrderCardModel, itemId: string): boolean | null {
  if (card.intakePhotoParts?.includes(itemId) || card.evidence.some(entry => entry.itemIds.includes(itemId))) return false;
  return card.intakePhotoParts === null ? null : true;
}

function OrderHandoverPanel({card}:{card:OrderCardData}){
 const[error,setError]=useState<string|null>(null);
 const notice=card.handoverNotice;
 const originalItemId=notice?.originalItemId;
 const open=(ziel:'aufgabe'|'mailein',arg:string)=>{if(window.dispatchEvent(new CustomEvent('kreile:oeffne',{cancelable:true,detail:{ziel,arg}})))setError(ORDER_HANDOVER_COPY.targetUnavailable);};
 return <section className="kr-stapel" data-spec-id="auftrag.uebergabe"><h3 className="kr-naechste-t">{ORDER_HANDOVER_COPY.label(card.handoverMode,card.shippingService,card.shippingServiceError)}</h3>{notice?<Hinweis ton={notice.taskId&&notice.taskState!=='erledigt'?'warn':'ok'}><p>{notice.message}</p>{notice.taskId?notice.taskState==='offen'?<Button text={ORDER_HANDOVER_COPY.task} onClick={()=>open('aufgabe',notice.taskId!)}/>:<p>{notice.taskState==='erledigt'?ORDER_HANDOVER_COPY.completed:ORDER_HANDOVER_COPY.taskUnavailable}</p>:null}{originalItemId?<Button art="sekundaer" text={ORDER_HANDOVER_COPY.original} onClick={()=>open('mailein',originalItemId)}/>:null}</Hinweis>:null}{error?<Hinweis ton="warn">{error}</Hinweis>:null}</section>;
}

export function OrderCardView({
  state,
  actions,
  attachmentPanel,
  documentsPanel,
  photoPanel, heroPhoto, renderPartPhoto, onViewPhoto, onSavePartPhoto, reportScrap, materialPanel, materialBookingPanel, onOpenMaterial, onPreviewPaper,
  leseFotoBeleg,
  initialPhotosOpen=false,
  initialReport=false,
  initialGoodsOut=false,
  initialItemId,
  onSelectItem,
  onSelectPhotoPosition,
  initialSurfaceAssignmentOpen=false,
  pickupPanel,
  complaintsPanel,
  agreementMessage,
  standVom,
  deviceInvoiceId,
  templateTools, detailsError,
  initialTool,
  readRecord,
  onBookWorkTime,
  onSaveExtraWork,
  onRecordExtraWorkReply,
  onOpenCustomer,
  onOpenInvoice,
  onClose,
  onReload,
}: {
  state: OrderCardState;
  actions: OrderCardActionPorts;
  attachmentPanel?: ReactNode | ((bildwunsch: { orderId: string; version: number; itemId: string; aufnahme?:true } | null) => ReactNode);
  documentsPanel?: ReactNode;
  photoPanel?:ReactNode;
  onPreviewPaper?: (itemId:string)=>void;
  heroPhoto?: {src: string; alt: string; onOpen: () => void};
  renderPartPhoto?: (photo: NonNullable<OrderCardModel["partPhotos"]>[number]) => ReactNode;
  onViewPhoto?: (receiptId: string) => void;
  onSavePartPhoto?: (itemId:string,...args:Parameters<TeilefotoSpeichern>)=>ReturnType<TeilefotoSpeichern>;
  leseFotoBeleg?: TeilefotoBelegLesen;
  reportScrap?: ReportScrap;
  materialPanel?: ReactNode;
  materialBookingPanel?: (receiptId?: string) => ReactNode;
  onOpenMaterial?: boolean;
  initialPhotosOpen?:boolean;
  initialReport?:boolean;
  initialGoodsOut?:boolean;
  initialItemId?:string;
  onSelectItem?: (itemId: string) => void;
  onSelectPhotoPosition?: (itemId: string) => void;
  initialSurfaceAssignmentOpen?:boolean;
  pickupPanel?: ReactNode;
  complaintsPanel?: ReactNode;
  agreementMessage?: string | null;
  standVom?: string;
  deviceInvoiceId?: string;
  templateTools?: OrderTemplateToolsModel | null;
  detailsError?: string;
  initialTool?: OrderTemplateTool;
  readRecord?: OrderRecordRead;
  onBookWorkTime?: OrderWorkTimeBook;
  onSaveExtraWork?: OrderExtraWorkSave;
  onRecordExtraWorkReply?: OrderExtraWorkApproval;
  onOpenCustomer: (id: string) => void;
  onOpenInvoice?: (id: string) => void;
  onClose: () => void;
  onReload?: () => void;
}) {
  const rahmen = useKrGeraet();
  const viewport = useSyncExternalStore(subscribeDevice, readDevice, () => "desktop" as const);
  const device = rahmen === "handy" ? rahmen : viewport;
  const [paymentOpen, setPaymentOpen] = useState(false);
  const initialItemRef=useRef<HTMLDivElement>(null);
  const [selectedItemId, setSelectedItemId] = useState(initialItemId);
  const [korrekturTeilId, setKorrekturTeilId] = useState<string | null>(null);
  const [bildwunsch, setBildwunsch] = useState<{ orderId: string; version: number; itemId: string } | null>(null);
  const bildbereich = useRef<HTMLDivElement>(null);
  useEffect(()=>{initialItemRef.current?.focus();},[initialItemId, state.kind]);
  const [photosOpen,setPhotosOpen]=useState(initialPhotosOpen);
  const [galerieTeil,setGalerieTeil]=useState<string|null>(null);
  const [kameraTeil, setKameraTeil] = useState<string | null>(null);
  const [paperOpen,setPaperOpen]=useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"" | "bar" | "ueberweisung" | "karte">("");
  const [dueOpen, setDueOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [itemOpen, setItemOpen] = useState<string | "new" | null>(null);
  const [surfaceAssignmentDismissed,setSurfaceAssignmentDismissed]=useState(false);
  const [invoicePriceOpen, setInvoicePriceOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const wide = device !== "handy";
  const [activeTab, setActiveTab] = useState(initialItemId && wide && !initialReport ? "positions" : "overview");
  const [goodsOutOpen, setGoodsOutOpen] = useState(initialGoodsOut);
  const [notice, setNotice] = useState("");
  const [dismissedInvoiceReceiptId, setDismissedInvoiceReceiptId] = useState<string | null>(null);

  if (state.kind === "loading") return <Zustand art="laedt" text={stateText(state)} />;
  if (state.kind !== "data") {
    const message = `${stateText(state)} ${state.message}`;
    if (device === "handy" && onSelectItem) return <Seitenblatt dataSpecId="auftrag" titel="Auftragskarte" onSchliessen={onClose}>
      <FeststandHandy seite="card"><header className="nav"><HandyZurueck onClick={onClose}/><div className="navcopy"><h1>{ORDER_CARD_TEMPLATE_COPY.handy.karte}</h1></div></header>
        <div className="body flow"><p className="meta" role="alert">{message}</p></div>
        {state.kind !== "denied" && onReload && <footer className="foot"><button type="button" className="mainbtn" onClick={onReload}>{ORDER_CARD_TEMPLATE_COPY.handy.nachladen}</button></footer>}
      </FeststandHandy>
    </Seitenblatt>;
    return (
      <Seitenblatt
        titel="Auftragskarte" dataSpecId="auftrag"
        onSchliessen={onClose}
        zustand={state.kind === "denied" ? "gesperrt" : "fehler"}
        texte={{ gesperrtText: message, fehlerText: message }}
      >
        {null}
      </Seitenblatt>
    );
  }

  const card = state.card;
  const handyWerkstatt = device === "handy" && card.station === "galvanik" && Boolean(onSelectItem || renderPartPhoto);
  const selectedItem = card.items.find(item => item.id === selectedItemId) ?? card.items[0];
  function selectItem(id: string) {
    setSelectedItemId(id);
    onSelectItem?.(id);
  }
  function openPartPhotos(itemId: string, mode: "camera" | "gallery") {
    selectItem(itemId);
    if (!onSelectItem) onSelectPhotoPosition?.(itemId);
    if (mode === "camera") setKameraTeil(itemId);
    else setGalerieTeil(itemId);
  }
  const serverBusy=standVom!==undefined;
  const detailsLoading = card.payment.kind === "loading";
  const commandBusy = serverBusy || detailsLoading || Boolean(detailsError) || undefined;
  if(card.status==='storniert')return <Seitenblatt dataSpecId="auftrag" titel={`Auftragskarte ${card.orderNumber}`} onSchliessen={onClose}><KartenBlock label={cancelledCopy.title}><h2>{card.orderNumber+' · '+card.title}</h2><Hinweis>{cancelledCopy.explanation}</Hinweis>{card.cancellation?<><p>{cancelledCopy.reason+' · '+card.cancellation.reason}</p><p>{cancelledCopy.actor+' · '+card.cancellation.actor+' · '+formatMoment(card.cancellation.at)}</p></>:null}<Button text={cancelledCopy.customer} onClick={()=>onOpenCustomer(card.customerId)}/>{card.cancellation?.quoteId?<Button text={cancelledCopy.quote(card.cancellation.quoteNumber)} onClick={()=>window.dispatchEvent(new CustomEvent('kreile:oeffne',{cancelable:true,detail:{ziel:'kv',arg:card.cancellation!.quoteId}}))}/>:null}{card.items.map(item=><p key={item.id}>{item.quantity+' × '+item.name}</p>)}</KartenBlock></Seitenblatt>;

  const invoiceSuccess = actions.feedback.kind === "success"
    && actions.feedback.receipt.kind === "invoice"
    && actions.feedback.receipt.receiptId !== dismissedInvoiceReceiptId
    ? actions.feedback
    : null;
  const payment = card.payment.kind === "available" ? card.payment.value : null;
  const invoiceId = serverBusy ? deviceInvoiceId : payment?.invoiceState === "issued" ? payment.invoiceId : null;
  if (paymentOpen && !actions.payment.visible && payment?.status === "bezahlt") {
    setPaymentOpen(false);
    setPaymentMethod("");
  }
  const stationIndex = Math.max(0, STATIONS.indexOf(card.station as (typeof STATIONS)[number]));
  const korrigiereTeil = !serverBusy && card.station === "galvanik"
    && payment?.invoiceState !== "issued" && actions.itemStatus?.enabled
    ? actions.onReversePositionReport : undefined;
  const korrekturBelege = korrekturTeilId === selectedItem?.id
    ? card.teilmeldungsstaende?.find(stand => stand.itemId === korrekturTeilId)?.meldungen
    : undefined;
  // In der Vorlagenkarte folgen Werkstattschritte der Station. Eine Vorkasse schließt kein Teil ab.
  const current = !wide && payment?.status === "bezahlt" && card.station !== "abgeholt" ? 3 : stationIndex;
  const paymentFree = payment?.status === "bezahlt" || payment?.mode === "rechnung" || payment?.mode === "keiner";
  const missingInvoicePrices = card.items.filter((item) => item.unitPriceCents === null || item.unitPriceCents === undefined);
  const contentEnabled = Boolean(!serverBusy && actions.content?.enabled && actions.onSaveContent);
  const activeItemEditor=itemOpen??(initialSurfaceAssignmentOpen&&!surfaceAssignmentDismissed&&contentEnabled
    ? card.items.find(item=>item.surfaceAssignmentRequired)?.id??null:null);
  const closeItemEditor=()=>{setItemOpen(null);setSurfaceAssignmentDismissed(true);};
  const contentItems = card.items.map((item) => ({
    id: item.id,
    catalogServiceId: item.catalogServiceId ?? null,
    name: item.name,
    quantity: item.quantity,
    material: item.material,
    surface: item.surface,
    unit: item.unit ?? null,
    unitPriceCents: item.unitPriceCents ?? null,
    vatRateBasisPoints: item.vatRateBasisPoints ?? null,
  }));
  const unavailable = (reason: string | null | undefined) => setNotice(reason ?? "Diese Aktion ist derzeit nicht verfügbar.");
  const openGoodsOut = () => {
    if (!actions.goodsOut.enabled) {
      unavailable(actions.goodsOut.reason);
      return;
    }
    setGoodsOutOpen(true);
  };
  const requestInvoice = () => {
    if (missingInvoicePrices.length > 0) setInvoicePriceOpen(true);
    else void actions.onIssueInvoice();
  };
  const openInvoicePdf = invoiceId && onOpenInvoice ? () => onOpenInvoice(invoiceId) : undefined;

  const invokeStation = (station: (typeof STATIONS)[number]) => {
    if (station === "galvanik" && actions.handoff.enabled) void actions.onHandoff();
    if (station === "fertig" && actions.freeze.enabled) void actions.onFreeze();
    if (station === "zahlung" && actions.invoice.enabled) requestInvoice();
    else if (station === "zahlung" && actions.payment.enabled) setPaymentOpen(true);
    if (station === "abgeholt" && actions.goodsOut.enabled) openGoodsOut();
  };

  const next = actions.handoff.visible
    ? { key: "handoff", title: "Übergabe an die Galvanik", text: "In Galvanik", icon: "droplet" as IconName, enabled: actions.handoff.enabled, onClick: () => void actions.onHandoff() }
    : actions.freeze.visible
      ? { key: "freeze", title: "Fertig melden, sobald alle Teile durch sind", text: "Fertig melden", icon: "checkc" as IconName, enabled: actions.freeze.enabled, onClick: () => void actions.onFreeze() }
      : actions.invoice.visible
        ? { key: "invoice", title: missingInvoicePrices.length ? "Fehlende Preise ergänzen und Rechnung ausstellen" : "Rechnung unveränderlich ausstellen", text: "Rechnung", icon: "receipt" as IconName, enabled: actions.invoice.enabled, onClick: requestInvoice }
        : actions.payment.visible
          ? { key: "payment", title: "Zahlungseingang bestätigen", text: "Zahlung", icon: "card" as IconName, enabled: actions.payment.enabled, onClick: () => setPaymentOpen(true) }
          : actions.goodsOut.visible
            ? { key: "goods", title: actions.goodsOut.enabled ? "Warenausgang prüfen" : "Warenausgang wartet auf Freigabe", text: "Ware raus", icon: "truck" as IconName, enabled: actions.goodsOut.enabled, onClick: openGoodsOut }
            : null;

  const quickActions: SchnellAktion[] = [];
  if (actions.handoff.visible && actions.handoff.enabled) quickActions.push({ key: "handoff", text: "Galvanik", icon: "droplet", primaer: true, busy:commandBusy, onClick: () => void actions.onHandoff() });
  if (actions.freeze.visible && (actions.freeze.enabled||serverBusy)) quickActions.push({ key: "freeze", text: "Fertig", icon: "checkc", erledigen: true, busy:commandBusy, onClick: () => void actions.onFreeze() });
  if (actions.invoice.visible && actions.invoice.enabled) quickActions.push({ key: "invoice", text: "Rechnung", icon: "receipt", busy:commandBusy, onClick: requestInvoice });
  if (openInvoicePdf) quickActions.push({ key: "invoice-pdf", text: "PDF öffnen", icon: "file", onClick: openInvoicePdf });
  if (actions.payment.visible && actions.payment.enabled) quickActions.push({ key: "payment", text: "Zahlung", icon: "card", busy:commandBusy, onClick: () => setPaymentOpen(true) });
  if (actions.goodsOut.visible && actions.goodsOut.enabled) quickActions.push({ key: "goods", text: "Ware raus", icon: "truck", primaer: true, busy:commandBusy, onClick: openGoodsOut });
  if (device === "desktop" && actions.label.visible && actions.label.enabled) quickActions.push({ key: "label", text: "Laufzettel drucken", icon: "file", busy:commandBusy, onClick: () => void actions.onPrintLabel() });
  quickActions.push(
    { key: "status-mail", text: "Status-Mail", icon: "mail", busy:commandBusy, onClick: () => actions.onOpenStatusMail ? actions.onOpenStatusMail() : unavailable("Status-Mail ist derzeit nicht verfügbar.") },
    { key: "call", text: "Anrufen", icon: "phone", onClick: () => actions.contact?.enabled && actions.onCallCustomer ? actions.onCallCustomer() : unavailable(actions.contact?.reason) },
    { key: "photo", text: "Foto +", icon: "camera", busy:commandBusy, onClick: () => !wide && selectedItem && (onSavePartPhoto || renderPartPhoto) ? setGalerieTeil(selectedItem.id) : actions.photo?.enabled && actions.onOpenPhoto ? actions.onOpenPhoto() : unavailable(actions.photo?.reason) },
    { key: "more", text: "Mehr", icon: "more", onClick: () => setMoreOpen(true) },
  );
  const weitereAktionen = device === "desktop" ? [] : quickActions.slice(4, -1);
  const dockAktionen = weitereAktionen.length
    ? [...quickActions.slice(0, 4), quickActions[quickActions.length - 1]]
    : quickActions;

  const history = [
    ...card.dueDateChanges?.map((change) => ({ key: change.eventId, zeit: formatMoment(change.changedAt), text: `Liefertermin geändert · ${dueLabel(change.changedTo)} · ${change.reason} · ${change.changedBy}`, icon: "calendar" as IconName, ton: "warn" as const })) ?? [],
    ...card.labelPrints?.map((entry) => ({ key: entry.eventId, zeit: formatMoment(entry.occurredAt), text: "Laufzettel gedruckt", icon: "file" as IconName, ton: "ok" as const })) ?? [],
    ...card.evidence.map((entry) => ({ key: entry.key, zeit: formatMoment(entry.recordedAt), text: evidenceLabel(entry), icon: "file" as IconName })),
    ...(payment?.paymentEvent ? [{ key: payment.paymentEvent.eventId, zeit: formatMoment(payment.paymentEvent.occurredAt), text: `Zahlung bestätigt · ${paymentMethodLabel(payment.paymentEvent.method)}`, icon: "card" as IconName, ton: "ok" as const }] : []),
    ...(card.frozenAt ? [{ key: "freeze", zeit: formatMoment(card.frozenAt), text: "Auftrag fertig gemeldet", icon: "checkc" as IconName, ton: "ok" as const }] : []),
    { key: "intake", zeit: formatMoment(card.intakeAt), text: `Angenommen · ${card.items.length} ${card.items.length === 1 ? "Position" : "Positionen"}`, icon: "box" as IconName },
  ];

  const termin = card.terminAnzeige;
  const terminText = card.dueAt ? `${ORDER_TERM_COPY.deliveryDate} · ${dueLabel(card.dueAt)}` : dueLabel(null);
  const terminTon = termin?.risk === "red" || termin?.risk === "blocked" ? "sperre" : termin?.risk === "orange" ? "frist" : "neutral";
  const terminKurz = termin && "kurzfrist" in termin ? termin.kurzfrist : undefined;
  const terminHinweis = termin && (wide
    ? termin.risk === "blocked" || termin.dueValue === ORDER_TERM_COPY.notRecorded ? termin.statusText : terminKurz ?? termin.dueValue
    : [termin.statusText, termin.dueValue !== termin.statusText && termin.dueValue].filter(Boolean).join(" · "));
  // Ältere Aufträge tragen den Kunden bereits als Präfix im gespeicherten Titel.
  const kundenPraefix = card.customerName + " · ";
  const sachTitel = card.title.startsWith(kundenPraefix) ? card.title.slice(kundenPraefix.length) : card.title;
  const eigenstaendigerTitel = sachTitel && sachTitel !== card.customerName && sachTitel !== card.orderNumber;
  const auftragsLink = <button type="button" onClick={() => setActiveTab("positions")}>{card.orderNumber}</button>;
  const uebergabe = card.handoverMode === "pickup" ? "Abholung" : card.handoverMode === "shipping" ? "Versand" : null;
  const head = (
    <Auftragskopf kompakt={wide} bild={wide && heroPhoto ? {src:heroPhoto.src,alt:heroPhoto.alt,label:ORDER_CARD_TEMPLATE_COPY.showImage(heroPhoto.alt),onOeffnen:heroPhoto.onOpen} : undefined} titelId={`auftrag-${card.id}-titel`} titel={wide ? (eigenstaendigerTitel ? sachTitel : auftragsLink) : card.title} termin={terminText} terminTon={wide ? (termin?.risk === "green" ? "plan" : terminTon) : undefined}
      hinweis={termin && terminHinweis ? {
        text: terminHinweis,
        ton: terminTon,
        symbol: <Icon name={termin.risk === "blocked" ? "lock" : wide && terminTon !== "neutral" ? "alert" : "calendar"} />,
      } : undefined}
      schliessen={<Button art="sekundaer" icon="x" label="Schließen" onClick={onClose} />}>
      <button type="button" aria-label={`${card.customerName} · Kundenakte`}
        onClick={() => onOpenCustomer(card.customerId)}><Icon name="user" />{card.customerName}</button>
      {wide ? eigenstaendigerTitel && auftragsLink : <span>{card.orderNumber}</span>}
      {wide && <>
        {Array.from(new Set(card.items.map(item=>item.surface).filter(Boolean))).map(surface=><span key={surface} className={styles.processTag}>{surface}</span>)}
        {uebergabe && <span className={styles.processTag}>{uebergabe}</span>}
      </>}
      {!wide && <span>{card.items.length} {ORDER_CARD_TEMPLATE_COPY.positionCount(card.items.length)} · {card.status}</span>}
      {actions.dueDate?.visible && <button type="button" disabled={serverBusy || !actions.dueDate.enabled}
        aria-busy={commandBusy} onClick={() => setDueOpen(true)}><Icon name="calendar" />{ORDER_CARD_TEMPLATE_COPY.editDate}</button>}
      {wide && (templateTools?.quote || payment) && <p className={styles.orderSummary}>{[
        templateTools?.quote && ("KV "+templateTools.quote.number+" über "+formatEuro(templateTools.quote.totalNetCents)),
        payment && [paymentModeLabel(payment.mode),payment.invoiceState==="issued" ? payment.status : "Rechnung noch nicht ausgestellt"].filter(Boolean).join(" · ")
      ].filter(Boolean).join(" · ")}</p>}
    </Auftragskopf>
  );

  const chain = <>
    <Zustandskette schritte={[
      { key: "angenommen", label: "angenommen", icon: "check", status: actionStatus(0, current), sub: new Date(card.intakeAt).toLocaleDateString("de-DE") },
      { key: "galvanik", label: "Galvanik", icon: "droplet", status: actionStatus(1, current), busy:commandBusy, onClick: actions.handoff.visible && actions.handoff.enabled ? () => invokeStation("galvanik") : undefined },
      { key: "fertig", label: "fertig", icon: "flag", status: actionStatus(2, current), busy:commandBusy, onClick: actions.freeze.visible && actions.freeze.enabled ? () => invokeStation("fertig") : undefined },
      { key: "zahlung", label: "Zahlung", icon: "card", status: paymentFree ? "erledigt" : actions.payment.enabled ? "bereit" : "gesperrt", schwelle: true, frei: paymentFree, busy:commandBusy, onClick: actions.payment.visible && actions.payment.enabled ? () => setPaymentOpen(true) : undefined },
      { key: "abgeholt", label: payment?.goodsOut?.mode === "versand" ? "verschickt" : "abgeholt", icon: "truck", status: card.station === "abgeholt" ? "erledigt" : actions.goodsOut.enabled ? "bereit" : "gesperrt", busy:commandBusy, onClick: actions.goodsOut.visible && actions.goodsOut.enabled ? () => invokeStation("abgeholt") : undefined },
    ]} />
    {!paymentFree && payment ? <ZahlungsSchwelle text={`${paymentModeLabel(payment.mode)} · ${payment.invoiceState === "issued" ? payment.status ?? "offen" : "Rechnung noch nicht ausgestellt"}`} aktion={actions.payment.visible && actions.payment.enabled ? <Button art="primaer" icon="card" text="Zahlung prüfen" disabled={serverBusy} aria-busy={commandBusy} onClick={() => setPaymentOpen(true)} /> : undefined} /> : null}
  </>;

  // Der Verlauf zeigt den belegten Stand. Aktionen liegen einmal am Teil, im Register oder am nächsten Schritt.
  const milestones = [
    ...(templateTools?.quote ? [{ label: "KV", complete: true }] : []),
    { label: "Ware da", complete: Boolean(card.intakeAt), active: card.station === "angenommen" },
    { label: "Galvanik", complete: stationIndex > 1, active: card.station === "galvanik" },
    { label: "Teile fertig", complete: Boolean(card.frozenAt) || stationIndex >= 2, active: card.station === "fertig" },
    ...(payment ? [
      { label: "Rechnung", complete: payment.invoiceState === "issued" },
      { label: payment.mode === "vorkasse" ? "Vorkasse" : "Zahlung", complete: payment.status === "bezahlt", active: card.station === "zahlung" },
    ] : []),
    { label: "Übergabe", complete: card.station === "abgeholt" || Boolean(payment?.goodsOut), active: card.station === "abgeholt" },
  ];
  const desktopChain = <div className={styles.stageGroup}>
    <ol aria-label={ORDER_CARD_TEMPLATE_COPY.progress} className={styles.stageList}>{milestones.map(step =>
      <li key={step.label} data-complete={step.complete || undefined} aria-current={step.active ? "step" : undefined}>
        <span>{step.active ? <i aria-hidden="true"/> : step.complete ? <Icon name="check"/> : null}{step.label}</span>
      </li>
    )}</ol>
  </div>;
  const tabTargets = {
    overview: `auftrag-${card.id}-overview`,
    positions: `auftrag-${card.id}-positions`,
    material: `auftrag-${card.id}-material`,
    history: `auftrag-${card.id}-history`,
  } as const;
  const tabs = <Auftragsreiter id={`auftrag-${card.id}-tabs`} label="Auftragskarte" aktiv={activeTab}
    reiter={[
      {id:"overview",panelId:tabTargets.overview,icon:wide?<Icon name="list"/>:undefined,label:ORDER_CARD_TEMPLATE_COPY.tabs.overview},
      {id:"positions",panelId:tabTargets.positions,icon:wide?<Icon name="file"/>:undefined,label:ORDER_CARD_TEMPLATE_COPY.tabs.positions},
      {id:"material",panelId:tabTargets.material,icon:wide?<Icon name="box"/>:undefined,label:ORDER_CARD_TEMPLATE_COPY.tabs.material},
      {id:"history",panelId:tabTargets.history,icon:wide?<Icon name="clock"/>:undefined,label:ORDER_CARD_TEMPLATE_COPY.tabs.history},
    ]}
    onWaehlen={id=>{setActiveTab(id);if(!wide)queueMicrotask(()=>document.getElementById(tabTargets[id as keyof typeof tabTargets])?.scrollIntoView({behavior:"smooth",block:"start"}));}}/>;

  const responsibilityFeedback=actions.feedback.kind==='success'?actions.feedback.receipt.kind==='responsibility':'operation'in actions.feedback&&actions.feedback.operation==='responsibility';
  const verwaltung = <>
    {card.actors||card.actorReadError?<KartenBlock><section data-spec-id="auftrag.akteure">
      {card.actorReadError?<Hinweis ton="warn">{card.actorReadError}</Hinweis>:card.actors?<>
        {card.actors.createdBy?<p>{ACTOR_COPY.created(card.actors.createdBy.name??ACTOR_COPY.unknownLogin,formatMoment(card.actors.createdBy.at))}</p>:<p>{ACTOR_COPY.missing}</p>}
        {card.actors.lastActor?<p>{ACTOR_COPY.last(card.actors.lastActor.mailSender?ACTOR_COPY.mail(card.actors.lastActor.mailSender):card.actors.lastActor.name??ACTOR_COPY.unknownLogin,ACTOR_COPY.action(card.actors.lastActor.action))}</p>:null}
        {card.actors.assignmentUnavailable?<Hinweis ton="warn">{ACTOR_COPY.unreadable}<Button text={ACTOR_COPY.reload} onClick={()=>void actions.onReload()}/></Hinweis>:<>
        {card.actors.responsible?<p>{ACTOR_COPY.responsible(card.actors.responsible.name??ACTOR_COPY.unknownLogin)}</p>:<p>{ACTOR_COPY.unassigned}</p>}
        {actions.takeResponsibility?.visible&&actions.onTakeResponsibility?<Button text={card.actors.responsible?.userId===card.actors.currentLoginId?ACTOR_COPY.mine:ACTOR_COPY.take} aria-busy={commandBusy} disabled={serverBusy||!actions.takeResponsibility.enabled||actions.feedback.kind==='submitting'} onClick={()=>void actions.onTakeResponsibility?.()}/>:null}</>}
      </>:null}
      {responsibilityFeedback?<Hinweis ton={actions.feedback.kind==='success'?'ok':'warn'}><span role={actions.feedback.kind==='error'||actions.feedback.kind==='conflict'?'alert':'status'}>{actions.feedback.message}</span>{(actions.feedback.kind==='error'||actions.feedback.kind==='conflict')&&actions.feedback.code==='VALIDATION_ERROR'?<Button text={ACTOR_COPY.reload} onClick={()=>void actions.onReload()}/>:null}</Hinweis>:null}
    </section></KartenBlock>:null}
    <OrderHandoverPanel card={card}/>
    {pickupPanel}
    {complaintsPanel}
  </>;
  // Desktop und Tablet folgen design_final/2026-11-25_2050/ansichten/auftrag. Im Überblick kommt die Arbeit am Teil zuerst.
  const naechsterSchritt = next ? <KartenBlock><NaechsteAktion titel={next.title} aktionen={<Button art={actions.freeze.visible ? "erledigen" : "primaer"} icon={next.icon} text={next.text} disabled={serverBusy||!next.enabled} aria-busy={commandBusy} onClick={next.onClick} />} /></KartenBlock> : null;
  const uebergabeOriginal = actions.evidence.visible && attachmentPanel ? <div className="kr-stapel" ref={bildbereich}>
    {typeof attachmentPanel === "function" ? attachmentPanel(bildwunsch) : attachmentPanel}
  </div> : null;
  function mengenmeldungenErreichbar(item: OrderCardModel["items"][number]) {
    const einheit = normaliseOrderPositionUnit(item.unit);
    return einheit && einheit !== "stunde" && actions.onReportPosition && card.station === "galvanik"
      && Array.isArray(card.teilmeldungsstaende) && Array.isArray(card.scrapReports);
  }
  const positions = (
    <div id={wide ? undefined : tabTargets.positions}><KartenBlock label={ORDER_CARD_TEMPLATE_COPY.finishParts} rechts={<Button art="leise" icon="plus" text="Teil hinzufügen" aria-busy={commandBusy} disabled={!contentEnabled || card.items.length >= 20} onClick={() => contentEnabled ? setItemOpen("new") : unavailable(actions.content?.reason)} />}>
      <span className="kr-sr">{ORDER_CARD_TEMPLATE_COPY.legacyParts}</span>
      <div className="kr-teile">{card.items.map((item) => <Teil key={item.id} focusRef={item.id===initialItemId?initialItemRef:undefined} nr={`Pos. ${item.position}`} name={item.name} meta={`${item.surface} · ${item.quantity} ${item.unit ?? "Einheit fehlt"} · ${item.material ?? "Material nicht hinterlegt"}${item.extraWork.length ? ` · ${item.extraWork.length} Mehrarbeit` : ""}`} fertig={Boolean(item.finished) || current >= 2} fotoFehlt={photoMissing(card, item.id)} geraet={device} fotoBusy={serverBusy}
        onFotoAnsehen={photoMissing(card, item.id) === false && !serverBusy && actions.evidence.enabled && typeof attachmentPanel === "function" ? () => {
          setBildwunsch({ orderId: card.id, version: card.version, itemId: item.id });
          bildbereich.current?.scrollIntoView?.({ block: "nearest" });
        } : undefined}
        onFoto={() => onSavePartPhoto && actions.photo?.enabled ? openPartPhotos(item.id, "camera") : unavailable(actions.photo?.reason)} aktionen={<>
        {actions.itemStatus && (actions.itemStatus.visible || item.finished)
          && (!wide || !mengenmeldungenErreichbar(item) && !card.teilmeldungsstaende?.some(stand => stand.itemId === item.id)) && <Button
          art={item.finished ? "erledigen" : "sekundaer"} icon="check" text={device === "handy" ? (item.finished ? "Wieder öffnen" : "Fertig melden") : "fertig"}
          label={`Teil ${item.finished ? "wieder öffnen" : "fertig melden"}`} aria-busy={commandBusy}
          disabled={serverBusy || !actions.onToggleItemFinished || !actions.itemStatus.enabled || current >= 2}
          onClick={() => void actions.onToggleItemFinished?.(item.id, !item.finished)}
        />}
        <Button art="sekundaer" icon="edit" label="Teil bearbeiten" aria-busy={commandBusy} disabled={!contentEnabled} onClick={() => contentEnabled ? setItemOpen(item.id) : unavailable(actions.content?.reason)} />
      </>} />)}</div>
      {card.items.length === 0 ? <Zustand art="leer" text="Für diesen Auftrag sind noch keine Positionen erfasst." /> : null}
      {!wide && uebergabeOriginal}
    </KartenBlock></div>
  );
  const material = (
    <div id={wide ? undefined : tabTargets.material}><KartenBlock label={ORDER_CARD_TEMPLATE_COPY.tabs.material}>
      {card.items.some(item=>item.material||item.extraWork.length) ? <div className="kr-docs">{card.items.map(item=><span className="kr-doc" key={`material-${item.id}`}>{item.name} · {item.material ?? ORDER_CARD_TEMPLATE_COPY.materialMissing}{item.extraWork.length ? ` · ${ORDER_CARD_TEMPLATE_COPY.extraWorkCount(item.extraWork.length)}` : ""}</span>)}</div> : <Zustand art="leer" text="Noch kein Material am Auftrag hinterlegt." />}
    </KartenBlock></div>
  );
  const administration = <>
    <KartenBlock label="Notizen" rechts={<Button art="leise" icon={card.note ? "edit" : "plus"} text="Notiz" aria-busy={commandBusy} disabled={!contentEnabled} onClick={() => contentEnabled ? setNoteOpen(true) : unavailable(actions.content?.reason)} />}><Notiz text={card.note ?? "Keine Auftragsnotiz hinterlegt."} bezug={<Chip text="Auftrag" ton="info" />} autor={card.assignedTo ?? "Nicht zugewiesen"} /></KartenBlock>
    {!handyWerkstatt && <KartenBlock label="Fotos & Dokumente">
      {card.evidence.length ? <div className="kr-docs">{card.evidence.map((entry) => <span className="kr-doc" key={entry.key}>{evidenceLabel(entry)}</span>)}</div> : serverBusy ? null : <Zustand art="leer" text="Noch keine Dokumente oder Fotos vorhanden." />}
      {!photosOpen?photoPanel:null}{documentsPanel}
    </KartenBlock>}
    {actions.agreement?.visible ? <KartenBlock label="Zahlungsabsprache">
      {card.agreement ? <div data-spec-id="auftrag.absprache-zeile" className="kr-stapel">
        <strong>Zahlungsabsprache · {card.agreement.label} · {card.agreement.orderId === card.id ? "gilt für diesen Auftrag" : "gilt für ganzen Kunden"}</strong>
      </div> : <Zustand art="leer" text="Keine Zahlungsabsprache für diesen Auftrag festgelegt." />}
      <div className="kr-schnellleiste">
        <Button data-spec-id="auftrag.absprache" art="sekundaer" icon="receipt" text="Absprache nur für diesen Auftrag" aria-busy={commandBusy} disabled={serverBusy||!actions.agreement.enabled} onClick={actions.agreement.onCreate} />
        {actions.agreement.onEdit ? <Button data-spec-id="auftrag.absprache-aendern" art="sekundaer" icon="edit" text="Absprache ändern" aria-busy={commandBusy} disabled={serverBusy||!actions.agreement.enabled} onClick={actions.agreement.onEdit} /> : null}
        {actions.agreement.onRevoke ? <Button data-spec-id="auftrag.absprache-widerrufen" art="leise" icon="x" text="Absprache widerrufen" aria-busy={commandBusy} disabled={serverBusy||!actions.agreement.enabled} onClick={actions.agreement.onRevoke} /> : null}
      </div>
      {agreementMessage ? <Hinweis ton="ok">{agreementMessage}</Hinweis> : null}
    </KartenBlock> : null}
    {(!serverBusy || invoiceId) && <KartenBlock label="Rechnung">
      {!serverBusy && (card.payment.kind === "available"
        ? <Fakten zeilen={[{ k: "Zahlungsmodus", v: payment ? paymentModeLabel(payment.mode) : "Nicht belegt" }, { k: "Rechnung", v: payment?.invoiceState === "issued" ? payment.invoiceNumber ?? payment.status ?? "ausgestellt" : "noch nicht ausgestellt" }, { k: payment?.status === "bezahlt" ? "Bezahlt" : payment?.status === "teilbezahlt" ? "Noch offen" : "Offen", v: money(payment?.openAmountCents ?? null), warn: Boolean(payment?.openAmountCents) }]} />
        : card.payment.kind === "loading"
          ? <Zustand art="laedt" />
          : <Zustand art={card.payment.kind === "restricted" ? "gesperrt" : "fehler"} text={card.payment.message} />)}
      {openInvoicePdf ? <><Button art="sekundaer" icon="file" text="Rechnungs-PDF öffnen" onClick={openInvoicePdf} /><Hinweis ton="warn">{E_INVOICE_COPY.printNotice}</Hinweis></> : null}
    </KartenBlock>}
  </>;
  const feedback = <>
    {!serverBusy && actions.freeze.visible && !actions.freeze.enabled && actions.freeze.reason?.includes("Stundensatz") ? <Hinweis ton="warn">{actions.freeze.reason} <a href={`/settings?returnTo=${encodeURIComponent(`/orders/${card.id}`)}#extra-work-rate`}>Stundensatz jetzt einrichten</a>.</Hinweis> : null}
    {!responsibilityFeedback&&actions.feedback.kind !== "idle" ? (actions.feedback.kind === "submitting"||actions.feedback.kind === "pending") ? <Zustand art="laedt" text={actions.feedback.message} /> : <Hinweis ton={actions.feedback.kind === "success" ? "ok" : "warn"}>{actions.feedback.message}{(actions.feedback.kind === "error" || actions.feedback.kind === "conflict") && actions.feedback.correction && actions.onCorrectInvoiceSource ? <Button art="sekundaer" icon="edit" text={actions.feedback.correction.label} onClick={actions.onCorrectInvoiceSource} /> : null}{actions.feedback.kind === "conflict" ? <Button art="sekundaer" icon="refresh" text="Neu laden" onClick={() => void actions.onReload()} /> : null}</Hinweis> : null}
    {card.invoiceMailWaiting?<Hinweis icon="mail"><span role="status" data-spec-id="auftrag.rechnungsmail-wartet">{card.invoiceMailWaiting}</span></Hinweis>:null}
    {notice ? <Hinweis ton="warn">{notice}</Hinweis> : null}
  </>;
  const photoList = card.partPhotos ?? [];
  const selectedPhoto = photoList.find(photo => photo.itemId === selectedItem?.id);
  const kameraPosition = card.items.find(item => item.id === kameraTeil);
  const galeriePosition=card.items.find(item=>item.id===(galerieTeil??(initialPhotosOpen && photosOpen && !wide?selectedItem?.id:undefined)));
  const galerie = galeriePosition && <HandyTeilegalerie key={card.id+"/"+galeriePosition.id} feststand={handyWerkstatt}
    titel={galeriePosition.name} bilder={photoList.filter(photo=>photo.itemId===galeriePosition.id)}
    renderBild={renderPartPhoto} leseBeleg={leseFotoBeleg} speichern={onSavePartPhoto?(file,versuch)=>onSavePartPhoto(galeriePosition.id,file,versuch):undefined}
    schliessen={()=>{setGalerieTeil(null);setPhotosOpen(false);}}/>;
  const galleryButtons = photoList.filter((photo, index) => photoList.findIndex(other => other.receiptId === photo.receiptId) === index)
    .map(photo => <button key={photo.receiptId} type="button" className={styles.thumb} aria-label={ORDER_CARD_TEMPLATE_COPY.showImage(photo.part)}
      onClick={()=>onViewPhoto?.(photo.receiptId)}>{renderPartPhoto?.(photo)}</button>);
  function openPaper() {
    const incomplete=card.items.find(item=>!normaliseOrderPositionUnit(item.unit));
    if (incomplete) {
      setActiveTab("positions");
      setNotice("Für das Durchlaufpapier fehlt die Einheit bei "+incomplete.name+".");
      if(contentEnabled)setItemOpen(incomplete.id);
      return;
    }
    if(card.items.length===1)onPreviewPaper?.(card.items[0].id);
    else setPaperOpen(true);
  }
  const tools = detailsLoading || detailsError
    ? <Zustand art={detailsError ? "fehler" : "laedt"} text={detailsError}
        aktion={detailsError ? { text: ORDER_CARD_TEMPLATE_COPY.handy.nachladen, icon: "refresh", onClick: () => void (onReload ?? actions.onReload)() } : undefined} />
    : <OrderTemplateTools model={templateTools ?? null} dialogForm={wide?"fenster":"blatt"} images={wide ? galleryButtons : undefined}
    onOpenMaterial={(wide || handyWerkstatt) && onOpenMaterial} materialPanel={wide || handyWerkstatt ? materialBookingPanel : undefined}
    handy={handyWerkstatt ? {
      itemId: selectedItem?.id, onSelectItem: selectItem,
      melden: () => requestAnimationFrame(() => document.getElementById(`auftrag-${card.id}-melden`)?.focus()),
      mehr: () => setMoreOpen(true),
    } : undefined}
    initialTool={initialTool} onOpenCustomer={()=>onOpenCustomer(card.customerId)}
    onOpenPhotos={photoPanel?()=>setPhotosOpen(true):undefined}
    onOpenDocuments={wide
      ? onPreviewPaper && card.items.length ? openPaper : undefined
      : actions.label.visible&&actions.label.enabled?()=>void actions.onPrintLabel():undefined}
    onOpenQuote={templateTools?.quote?()=>window.dispatchEvent(new CustomEvent('kreile:oeffne',{cancelable:true,detail:{ziel:'kv',arg:templateTools.quote!.id}})):undefined}
    readRecord={readRecord} onBookWorkTime={onBookWorkTime} onSaveExtraWork={onSaveExtraWork}
    onRequestExtraWork={actions.onOpenStatusMail} onRecordExtraWorkReply={onRecordExtraWorkReply}/>;
  const historyPanel = <KartenBlock label={ORDER_CARD_TEMPLATE_COPY.tabs.history}><Verlauf eintraege={history}/></KartenBlock>;
  const offlineStand = standVom ? <p role="status">{GERAET_ZUERST_COPY.stand(new Date(standVom).toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/Berlin"}))}</p> : null;
  const main = <><span id={tabTargets.overview}/>{offlineStand}{naechsterSchritt}{positions}{verwaltung}
    {material}{administration}{feedback}</>;
  const rail = <><KartenBlock>{tools}</KartenBlock><div id={tabTargets.history}>{historyPanel}</div></>;
  const footer = <Schnellaktionen aktionen={dockAktionen} als="dock" />;
  // Freigegebene Desktop-/Tablet-Karte: ein Auftragsstand und ein aktiver Reiter; Fotos öffnen ihren gesicherten Originalbeleg.
  const overviewParts = <section className={styles.finishPanel} aria-labelledby={tabTargets.overview+"-parts"}>
    <h3 id={tabTargets.overview+"-parts"}>{ORDER_CARD_TEMPLATE_COPY.finishParts}</h3>
    {card.items.map(item => {
      const photo = photoList.find(entry => entry.itemId===item.id);
      const finished = item.finished===true;
      const canFinish = Boolean(actions.itemStatus?.enabled && actions.onToggleItemFinished && current < 2);
      const mengenmeldung = !finished && actions.itemStatus?.enabled && current < 2
        && mengenmeldungenErreichbar(item)
        ? actions.onReportPosition : undefined;
      const hatMengenbeleg = card.teilmeldungsstaende?.some(stand => stand.itemId === item.id);
      return <article key={item.id} className={styles.finishItem} ref={initialReport && initialItemId===item.id ? initialItemRef : undefined} tabIndex={initialReport && initialItemId===item.id ? -1 : undefined}>
        <div className={styles.partIdentity}>
          {photo ? <button className={styles.partPicture} type="button" aria-label={ORDER_CARD_TEMPLATE_COPY.showImage(item.name)}
            onClick={()=>onViewPhoto?.(photo.receiptId)}>{renderPartPhoto?.(photo)}<span><Icon name="open"/></span></button>
            : onSavePartPhoto && actions.evidence.enabled && actions.photo?.enabled && !serverBusy
              ? <button className={styles.noPhoto} type="button" aria-label={ORDER_CARD_TEMPLATE_COPY.addPhoto(item.name)}
                onClick={() => openPartPhotos(item.id, "camera")}>
                <Icon name="camera"/><span>{ORDER_CARD_TEMPLATE_COPY.addPartPhoto}</span></button>
              : <span className={styles.missingPicture}><Icon name="camera"/><span>{ORDER_CARD_TEMPLATE_COPY.noPartPhoto}</span></span>}
          <div><strong>{item.name}</strong><p>{[item.unit ? item.quantity+" "+(normaliseOrderPositionUnit(item.unit) ? orderPositionUnitLabel(normaliseOrderPositionUnit(item.unit)!) : item.unit) : item.quantity+" · Einheit fehlt",item.surface,item.material].filter(Boolean).join(" · ")}</p></div>
        </div>
        <PositionReport key={item.id} item={item} reports={card.scrapReports} teilmeldungen={card.teilmeldungsstaende}
          submit={payment?.invoiceState!=="issued" && current<2 ? reportScrap : undefined}
          mengenmeldung={payment?.invoiceState!=="issued" ? mengenmeldung : undefined}
          korrigieren={korrigiereTeil}
          schreibvorgang={actions.feedback.kind==="submitting"}/>
        {actions.itemStatus?.visible && !mengenmeldung && !hatMengenbeleg && <button type="button" className={styles.primaryReport} aria-label={finished?ORDER_CARD_TEMPLATE_COPY.positionReport.reopenAccessible:ORDER_CARD_TEMPLATE_COPY.positionReport.finishAccessible}
          disabled={!canFinish || actions.feedback.kind==="submitting"} onClick={()=>void actions.onToggleItemFinished?.(item.id,!finished)}>
          {finished?ORDER_CARD_TEMPLATE_COPY.positionReport.reopen:ORDER_CARD_TEMPLATE_COPY.positionReport.finish}<Icon name={finished?"back":"check"}/></button>}
      </article>;
    })}
    {!card.items.length && <Zustand art="leer" text="Für diesen Auftrag sind noch keine Positionen erfasst."/>}
  </section>;
  const panelId = tabTargets[activeTab as keyof typeof tabTargets] ?? tabTargets.overview;
  const extraShortcuts = quickActions.filter(action => action.key !== next?.key && action.key !== "more"
    && action.key !== "invoice-pdf" && !(action.key === "photo" && photoPanel));
  const supplementaryActions = <>
    {actions.onPrintDeliveryNote && <Button art="sekundaer" icon="file" text={DELIVERY_NOTE_PRINT_LABEL}
      disabled={serverBusy} aria-busy={commandBusy} onClick={() => { setMoreOpen(false); void actions.onPrintDeliveryNote?.(); }}/>}
    {device !== "desktop" && actions.label.visible && <Button art="sekundaer" icon="file" text="Laufzettel drucken"
      disabled={serverBusy || !actions.label.enabled} aria-busy={commandBusy} onClick={() => { setMoreOpen(false); void actions.onPrintLabel(); }}/>}
    {(!wide || actions.onOpenQuote) && <Button art="sekundaer" icon="file" text="KV anlegen" disabled={serverBusy || !actions.onOpenQuote}
      aria-busy={commandBusy} onClick={() => { setMoreOpen(false); actions.onOpenQuote?.(); }}/>}
    {(!wide || actions.onDuplicate) && <Button art="sekundaer" icon="copy" text="Duplizieren" disabled={serverBusy || !actions.onDuplicate}
      aria-busy={commandBusy} onClick={() => { setMoreOpen(false); void actions.onDuplicate?.(); }}/>}
    {(!wide || actions.onOpenDocument) && <Button art="sekundaer" icon="upload" text="Dokument hinzufügen" disabled={serverBusy || !actions.onOpenDocument}
      aria-busy={commandBusy} onClick={() => { setMoreOpen(false); actions.onOpenDocument?.(); }}/>}
    {actions.onRecordComplaint && <Button data-spec-id="auftrag.reklamation" art="sekundaer" icon="alert" text="Reklamation"
      disabled={serverBusy} aria-busy={commandBusy} onClick={() => { setMoreOpen(false); actions.onRecordComplaint?.(); }}/>}
  </>;
  const desktopCard = <article className={styles.sheet}>
    {head}{desktopChain}{tabs}{offlineStand}
    {activeTab !== "positions" && <section role="tabpanel" id={panelId} aria-labelledby={`auftrag-${card.id}-tabs-${activeTab}`} tabIndex={0} className={styles.panel}>
      {activeTab === "overview" ? <div className={styles.overview}><div className={styles.workColumn}>{overviewParts}{next && <Button block className={styles.nextStep}
        art={next.enabled && !(actions.freeze.visible && actions.itemStatus?.enabled && card.items.some(item => !item.finished)) ? "primaer" : "sekundaer"}
        text={next.text} icon={next.icon} disabled={serverBusy || !next.enabled} aria-busy={commandBusy} onClick={next.onClick}/>}</div><aside>{tools}</aside></div>
        : activeTab === "material" ? <>{material}{materialPanel}</> : historyPanel}
    </section>}
    {/* Ein Registerwechsel darf die Dateiauswahl oder eine laufende Übertragung nicht verwerfen. */}
    <section role="tabpanel" id={tabTargets.positions} aria-labelledby={`auftrag-${card.id}-tabs-positions`}
      hidden={activeTab !== "positions"} tabIndex={0} className={styles.panel}>
      {activeTab === "positions" && positions}
      {uebergabeOriginal}
    </section>
    {feedback}
    <details className={styles.more} open={moreOpen} onKeyDown={event => {
      if (event.key !== "Escape" || !moreOpen) return;
      event.preventDefault();
      event.stopPropagation();
      setMoreOpen(false);
      event.currentTarget.querySelector("summary")?.focus();
    }}>
      <summary role="button" aria-haspopup="dialog" aria-expanded={moreOpen} aria-controls={'auftrag-' + card.id + '-mehr'}
        onClick={event => { event.preventDefault(); setMoreOpen(!moreOpen); }}>
        {ORDER_CARD_TEMPLATE_COPY.more}<Icon name="chevron-down"/>
      </summary>
      <div id={'auftrag-' + card.id + '-mehr'} role={moreOpen ? "dialog" : undefined} aria-label={moreOpen ? ORDER_CARD_TEMPLATE_COPY.moreTitle : undefined}
        className={styles.moreBody}>{extraShortcuts.length > 0 && <Schnellaktionen aktionen={extraShortcuts} als="raster"/>}
        <div className="kr-schnellleiste">{supplementaryActions}</div>
        {verwaltung}{administration}</div>
    </details>
  </article>;

  return <>
    <Seitenblatt dataSpecId="auftrag" titel={`Auftragskarte ${card.orderNumber}`} onSchliessen={onClose}>
      <>
        {wide ? desktopCard : handyWerkstatt ? <HandyPositionsmeldung card={card} item={selectedItem} onSelect={selectItem} onClose={onClose}
          onFinish={actions.itemStatus?.visible && actions.onToggleItemFinished ? id => void actions.onToggleItemFinished?.(id,true) : undefined}
          onReport={selectedItem && mengenmeldungenErreichbar(selectedItem) ? actions.onReportPosition : undefined}
          onCorrect={selectedItem && korrigiereTeil ? () => setKorrekturTeilId(selectedItem.id) : undefined}
          disabled={serverBusy || !actions.itemStatus?.enabled || actions.feedback.kind === "submitting" || actions.feedback.kind === "pending"}
          reason={!actions.itemStatus?.enabled ? actions.itemStatus?.reason : undefined} termin={termin?.risk==="unknown" ? dueLabel(card.dueAt) : terminKurz || termin?.dueValue || dueLabel(card.dueAt)}
          terminArt={termin?.dueLabel || ORDER_TERM_COPY.deliveryDate}
          dringend={Boolean(terminKurz || termin?.risk === "red" || termin?.risk === "blocked")}
          photo={selectedPhoto && renderPartPhoto?.(selectedPhoto)}
          onOpenPhoto={selectedItem ? () => openPartPhotos(selectedItem.id,
            !selectedPhoto && onSavePartPhoto && actions.photo?.enabled ? "camera" : "gallery") : undefined} galerie={galerie}
          readRecord={readRecord} feedback={<>{offlineStand}{feedback}</>} tools={tools}/>
          : <Karte kopf={head} kette={<>{chain}{tabs}</>} haupt={main} rail={rail} fuss={footer} />}
        {!handyWerkstatt && galerie}
        {photosOpen&&photoPanel&&!galerie?<Dialog titel="Fotos & Dokumente" icon="camera" groesse="breit" onSchliessen={()=>setPhotosOpen(false)} vorSchliessen={()=>!document.querySelector('[data-r53-photo-layer] [data-domain-uploading="true"]')}><div data-r53-photo-layer>{photoPanel}</div></Dialog>:null}
      </>
    </Seitenblatt>
    {kameraPosition && onSavePartPhoto && !serverBusy && <HandyTeilegalerie
      key={card.id + "/" + kameraPosition.id}
      nurKamera
      titel={card.orderNumber + " · Pos. " + kameraPosition.position}
      bilder={photoList.filter(photo => photo.itemId === kameraPosition.id)}
      renderBild={renderPartPhoto}
      leseBeleg={leseFotoBeleg}
      speichern={(file, versuch) => onSavePartPhoto(kameraPosition.id, file, versuch)}
      schliessen={() => setKameraTeil(null)}
      feststand={false}
    />}
    {handyWerkstatt && korrigiereTeil && korrekturTeilId && korrekturBelege?.length ? (
      <TeilmeldeKorrektur key={korrekturTeilId} meldungen={korrekturBelege} onClose={() => setKorrekturTeilId(null)}
        onSave={korrektur => korrigiereTeil(korrekturTeilId, korrektur)}/>
    ) : null}
    {paperOpen && onPreviewPaper ? <Dialog titel="Durchlaufpapier" icon="file" onSchliessen={()=>setPaperOpen(false)}>
      {card.items.map(item=><Button key={item.id} art="sekundaer" icon="file" text={item.name}
        label={`Durchlaufpapier für ${item.name} zeigen`} onClick={()=>onPreviewPaper(item.id)}/>)}
    </Dialog> : null}
    {invoiceSuccess ? <Dialog
      titel="Rechnung ausgestellt"
      icon="receipt"
      groesse="schmal"
      onSchliessen={() => setDismissedInvoiceReceiptId(invoiceSuccess.receipt.receiptId)}
      meldung={{ text: invoiceSuccess.message, ton: "erfolg" }}
      fuss={<Button art="primaer" icon="check" text="Schließen" onClick={() => setDismissedInvoiceReceiptId(invoiceSuccess.receipt.receiptId)} />}
    >
      <Hinweis ton="ok">Die Rechnung ist gespeichert und in der Auftragskarte nachgelesen.</Hinweis>
    </Dialog> : null}
    {goodsOutOpen && !serverBusy && actions.goodsOut.enabled ? <GoodsOutDialog
      card={card}
      actions={actions}
      onClose={() => setGoodsOutOpen(false)}
      onOpenCustomer={() => onOpenCustomer(card.customerId)}
      onComplete={() => {
        setGoodsOutOpen(false);
        onClose();
      }}
    /> : null}
    {paymentOpen && !serverBusy ? <Dialog titel="Zahlung bestätigen" icon="card" groesse="schmal" onSchliessen={() => setPaymentOpen(false)} meldung={actions.feedback.kind === "error" || actions.feedback.kind === "conflict" ? { text: actions.feedback.message, ton: "fehler" } : null} fuss={<><Button text="Abbrechen" disabled={actions.feedback.kind === "submitting"} onClick={() => setPaymentOpen(false)} /><Button art="primaer" icon="check" text="Zahlung bestätigen" disabled={!paymentMethod || actions.feedback.kind === "submitting"} onClick={async () => { if (!paymentMethod) return; const confirmed = await actions.onConfirmPayment(paymentMethod); if (confirmed) { setPaymentOpen(false); setPaymentMethod(""); } }} /></>}><Segment label="Zahlart" wert={paymentMethod} onWert={setPaymentMethod} optionen={[{ wert: "bar", text: "Bar" }, { wert: "ueberweisung", text: "Überweisung" }, { wert: "karte", text: "Karte" }]} />{(actions.feedback.kind === "submitting"||actions.feedback.kind === "pending") ? <Zustand art="laedt" text={actions.feedback.message} /> : null}</Dialog> : null}
    {invoicePriceOpen && !serverBusy ? <Dialog titel="Preise für die Rechnung" icon="receipt" groesse="schmal" onSchliessen={() => setInvoicePriceOpen(false)}><form className="kr-stapel" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const prices = missingInvoicePrices.map((item) => ({ itemId: item.id, unitPriceCents: Math.round(Number(form.get(`price-${item.id}`)) * 100) })); if (prices.some((price) => !Number.isSafeInteger(price.unitPriceCents) || price.unitPriceCents < 1)) return; void actions.onIssueInvoice(prices); setInvoicePriceOpen(false); }}>{missingInvoicePrices.map((item) => <Feld key={item.id} label={`${item.name} · Einzelpreis netto`}><Eingabe name={`price-${item.id}`} type="number" min="0.01" step="0.01" inputMode="decimal" required /></Feld>)}<Hinweis>Die Preise werden am Auftrag gespeichert und direkt in die unveränderliche Rechnung übernommen.</Hinweis><Button art="primaer" icon="receipt" text="Preise speichern & Rechnung ausstellen" type="submit" /></form></Dialog> : null}
    {dueOpen && !serverBusy ? <Dialog titel="Liefertermin ändern" icon="calendar" groesse="schmal" onSchliessen={() => setDueOpen(false)}><form className="kr-stapel" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); void actions.onChangeDueDate?.(String(form.get("dueDate") ?? ""), String(form.get("reason") ?? "")); setDueOpen(false); }}><Feld label="Neuer Liefertermin"><Eingabe type="date" name="dueDate" defaultValue={card.dueAt?.slice(0, 10) ?? ""} required /></Feld><Feld label="Grund der Änderung"><Textfeld name="reason" minLength={3} maxLength={500} required /></Feld><Button art="primaer" icon="calendar" text="Termin mit Grund speichern" type="submit" /></form></Dialog> : null}
    {noteOpen && !serverBusy ? <Dialog titel="Auftragsnotiz bearbeiten" icon="edit" groesse="schmal" onSchliessen={() => setNoteOpen(false)}><form className="kr-stapel" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const value = String(form.get("note") ?? "").trim(); void actions.onSaveContent?.({ note: value || null, items: contentItems }); setNoteOpen(false); }}><Feld label="Notiz"><Textfeld name="note" defaultValue={card.note ?? ""} maxLength={2000} /></Feld><Button art="primaer" icon="check" text="Notiz speichern" type="submit" /></form></Dialog> : null}
    {activeItemEditor && !serverBusy ? <OrderItemDialog card={card} itemId={activeItemEditor} onClose={closeItemEditor} onSave={(items) => { void actions.onSaveContent?.({ note: card.note, items }); closeItemEditor(); }} /> : null}
    {moreOpen && !wide ? <Dialog titel={ORDER_CARD_TEMPLATE_COPY.moreTitle} icon="more" groesse="schmal" onSchliessen={() => setMoreOpen(false)}><div className="kr-stapel">
      {handyWerkstatt ? <div className={styles.handyMehr}>
        <section>
          <h3>{ORDER_CARD_TEMPLATE_COPY.handyMenue.unterlagen}</h3>
          {templateTools?.quote && <Button art="primaer" text={ORDER_CARD_TEMPLATE_COPY.handyMenue.ansehen(templateTools.quote.number, templateTools.quote.edition)}
            onClick={() => {
              setMoreOpen(false);
              window.dispatchEvent(new CustomEvent("kreile:oeffne", { cancelable: true, detail: { ziel: "kv", arg: templateTools.quote!.id } }));
            }} />}
          <details>
            <summary>{ORDER_CARD_TEMPLATE_COPY.handyMenue.auftragsdokumente}</summary>
            {card.evidence.length > 0 && <div className="kr-docs">{card.evidence.map(entry => <span className="kr-doc" key={entry.key}>{evidenceLabel(entry)}</span>)}</div>}
            {photoPanel}{documentsPanel}
          </details>
        </section>
        <section>
          <h3>{ORDER_CARD_TEMPLATE_COPY.handyMenue.kunde}</h3>
          <Button text={ORDER_CARD_TEMPLATE_COPY.customer} onClick={() => { setMoreOpen(false); onOpenCustomer(card.customerId); }}/>
          {actions.contact?.enabled && actions.onCallCustomer && <Button text="Anrufen" onClick={actions.onCallCustomer}/>}
        </section>
        <section>
          <h3>{ORDER_CARD_TEMPLATE_COPY.handyMenue.auftrag}</h3>
          {quickActions.filter(action => !["more", "photo", "call", "invoice-pdf"].includes(action.key)
            && (action.key !== "status-mail" || Boolean(actions.onOpenStatusMail))).map(action => <Button key={action.key}
              icon={action.icon} text={action.key === "freeze" ? ORDER_CARD_TEMPLATE_COPY.handyMenue.abschliessen : action.text}
              disabled={action.busy} aria-busy={action.busy} onClick={() => { setMoreOpen(false); action.onClick(); }}/>)}
          {actions.onPrintDeliveryNote && <Button text={DELIVERY_NOTE_PRINT_LABEL} onClick={() => { setMoreOpen(false); void actions.onPrintDeliveryNote?.(); }}/>}
          {actions.label.visible && actions.label.enabled && <Button text="Laufzettel drucken" onClick={() => { setMoreOpen(false); void actions.onPrintLabel(); }}/>}
          {actions.onDuplicate && <Button text="Duplizieren" onClick={() => { setMoreOpen(false); void actions.onDuplicate?.(); }}/>}
          {actions.onRecordComplaint && <Button text="Reklamation" onClick={() => { setMoreOpen(false); actions.onRecordComplaint?.(); }}/>}
          {verwaltung}
        </section>
        {administration}
      </div> : <>
        {weitereAktionen.map(action => <Button key={action.key} icon={action.icon} text={action.text}
          data-spec-id={action.dataSpecId} disabled={action.busy} aria-busy={action.busy}
          onClick={() => { setMoreOpen(false); action.onClick(); }}/>)}
        {supplementaryActions}
      </>}</div></Dialog> : null}
  </>;
}

type ReportScrap = (itemId:string,quantity:number,total:number|undefined,reason:string)=>Promise<{ok:boolean;message?:string}>;

function PositionReport({item,reports,teilmeldungen,submit,mengenmeldung,korrigieren,schreibvorgang}: {
  item:OrderCardModel["items"][number]; reports:OrderCardModel["scrapReports"];
  teilmeldungen:OrderCardModel["teilmeldungsstaende"]; submit?: ReportScrap;
  mengenmeldung?: OrderCardActionPorts["onReportPosition"];
  korrigieren?: OrderCardActionPorts["onReversePositionReport"];
  schreibvorgang: boolean;
}) {
  const copy=ORDER_CARD_TEMPLATE_COPY.positionReport;
  const report=reports?.find(row=>row.itemId===item.id);
  const stand=teilmeldungen?.find(row=>row.itemId===item.id);
  const unit=normaliseOrderPositionUnit(item.unit);
  const knownTotal=stand?.gesamt ?? report?.total ?? (unit==="stueck" ? item.quantity : undefined);
  const [editing,setEditing]=useState(false);
  const [amount,setAmount]=useState("");
  const [pieces,setPieces]=useState("");
  const [reason,setReason]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [korrekturOffen,setKorrekturOffen]=useState(false);
  const locked=useRef(false);
  const count=report?.quantity ?? (Array.isArray(reports) ? 0 : undefined);
  const verifiedOpen=stand?.offen;
  const editable=Boolean(submit && teilmeldungen!==null && Array.isArray(reports) && unit && unit!=="stunde");
  const total=knownTotal ?? (pieces ? Number(pieces) : undefined);
  const quantity=amount===""?undefined:Number(amount);
  const valid=quantity!==undefined && Number.isSafeInteger(quantity) && quantity>=0 && total!==undefined && Number.isSafeInteger(total) && total>0 && quantity<=total && reason.trim().length>0;
  const limit = total !== undefined && Number.isSafeInteger(total) && total > 0 ? total : 0;
  const betrag = quantity !== undefined && Number.isSafeInteger(quantity) ? quantity : 0;
  function veraendereAusschuss(delta: number) {
    setAmount(String(Math.max(0, Math.min(limit, betrag + delta))));
  }
  async function save(){
    if(!submit || !valid || quantity===undefined || locked.current)return;
    locked.current=true;setBusy(true);setMessage("");
    try {
      const result=await submit(item.id,quantity,total,reason.trim());
      if(result.ok){setEditing(false);setMessage("Ausschuss gespeichert.");}else setMessage(result.message??"Meldung nicht gespeichert.");
    } catch { setMessage("Die Bestätigung fehlt. Wiederhole die Meldung."); }
    finally {locked.current=false;setBusy(false);}
  }
  return <>
    {stand && verifiedOpen!==undefined && <div className={styles.amountProgress}>
      <span>{copy.quantityProgress(stand.gesamt, stand.gesamt-verifiedOpen)}{stand.rueckgabe>0 && ` · ${copy.returned} ${stand.rueckgabe}`}</span>
      <div role="meter" aria-label={item.name} aria-valuemin={0} aria-valuemax={stand.gesamt} aria-valuenow={stand.gesamt-verifiedOpen}
        aria-valuetext={copy.quantityProgress(stand.gesamt, stand.gesamt-verifiedOpen)}>
        {stand.gut>0 && <i data-menge="gut" style={{flexGrow:stand.gut}}/>}
        {stand.gesamt-verifiedOpen-stand.gut-stand.rueckgabe>0 && <i data-menge="ausschuss" style={{flexGrow:stand.gesamt-verifiedOpen-stand.gut-stand.rueckgabe}}/>}
        {stand.rueckgabe>0 && <i data-menge="rueckgabe" style={{flexGrow:stand.rueckgabe}}/>}
        {verifiedOpen>0 && <i data-menge="offen" style={{flexGrow:verifiedOpen}}/>}
      </div>
    </div>}
    {(teilmeldungen===null || stand && verifiedOpen===undefined) && <p role="status">{copy.quantityReadFailed}</p>}
    {mengenmeldung && !editing && count!==undefined && <PositionQuantityForm
      item={item} gesamt={knownTotal} bisherGemeldet={stand ? stand.gesamt-stand.offen : count}
      disabled={schreibvorgang} onSubmit={mengenmeldung}/>}
    <dl className={styles.positionOutcomes}>
      <div><dt>{stand?copy.good:copy.status}</dt><dd>{stand?stand.gut:item.finished===undefined?"—":item.finished?copy.completed:copy.pending}</dd></div>
      <div><dt>{stand?copy.pending:copy.rework}</dt><dd aria-label={verifiedOpen===undefined?copy.unavailable:undefined}>{verifiedOpen??"—"}</dd></div>
      <div data-ergebnis="ausschuss"><dt>{copy.scrap}</dt><dd>{count??"—"}{editable&&!editing&&<button type="button" aria-label={copy.editScrap(item.name)}
        onClick={()=>{setAmount(String(count??0));setPieces("");setReason("");setMessage("");setEditing(true);}}><Icon name="edit"/></button>}</dd></div>
    </dl>
    {editing && <form className={styles.scrapForm} onSubmit={event=>{event.preventDefault();void save();}}>
      {knownTotal===undefined && <label>{copy.pieces}<input type="number" min={1} step={1} value={pieces} onChange={e=>setPieces(e.target.value)} disabled={busy} required/></label>}
      <fieldset className={styles.scrapField}>
        <legend>{copy.scrapPieces}</legend>
        <span className={styles.scrapQuantity}>
          <button type="button" aria-label={copy.decreaseScrap(item.name)} disabled={busy || !limit || betrag <= 0}
            onClick={() => veraendereAusschuss(-1)}><span aria-hidden="true">−</span></button>
          <input aria-label={copy.setScrap(item.name)} type="number" inputMode="numeric" min={0} max={total}
            step={1} value={amount} onChange={e => setAmount(e.target.value)} required disabled={busy}/>
          <button type="button" aria-label={copy.increaseScrap(item.name)} disabled={busy || !limit || betrag >= limit}
            onClick={() => veraendereAusschuss(1)}><Icon name="plus"/></button>
        </span>
      </fieldset>
      <label>{copy.reason}<input value={reason} onChange={e=>setReason(e.target.value)} required disabled={busy}/></label>
      <div><button type="button" disabled={busy} onClick={()=>setEditing(false)}>{copy.cancel}</button><button type="submit" disabled={!valid||busy}>{copy.save}</button></div>
    </form>}
    {korrigieren && stand?.meldungen?.length ? <>
      <Button art="leise" icon="back" text={copy.correct} disabled={schreibvorgang || editing}
        onClick={()=>setKorrekturOffen(true)}/>
      {korrekturOffen && <TeilmeldeKorrektur meldungen={stand.meldungen} onClose={()=>setKorrekturOffen(false)}
        onSave={korrektur=>korrigieren(item.id,korrektur)}/>}
    </> : null}
    {message&&<p role="status">{message}</p>}
  </>;
}

function TeilmeldeKorrektur({meldungen,onSave,onClose}:{
  meldungen: NonNullable<NonNullable<OrderCardModel["teilmeldungsstaende"]>[number]["meldungen"]>;
  onSave: (korrektur: import("@/lib/orderPositionContract").OrderItemTeilmeldungKorrektur)=>Promise<boolean>;
  onClose:()=>void;
}) {
  const copy=ORDER_CARD_TEMPLATE_COPY.positionReport;
  const [meldungId,setMeldungId]=useState(meldungen.length===1?meldungen[0].eventId:"");
  const [grund,setGrund]=useState("");
  const [busy,setBusy]=useState(false);
  const formId=useId();
  const bereit=meldungen.some(meldung=>meldung.eventId===meldungId)&&grund.trim().length>0;
  return <Dialog titel={copy.correctTitle} icon="back" groesse="schmal" onSchliessen={onClose} vorSchliessen={()=>!busy}
    fuss={<>
      <Button text={copy.cancel} disabled={busy} onClick={onClose}/>
      <Button art="primaer" icon="back" text={copy.reverse} type="submit" form={formId} disabled={!bereit||busy}/>
    </>}>
    <form id={formId} className="kr-stapel" onSubmit={async event=>{
      event.preventDefault();
      if(!bereit||busy)return;
      setBusy(true);
      try {
        if(await onSave({meldungId,grund:grund.trim()}))onClose();
      } finally { setBusy(false); }
    }}>
      <Feld label={copy.selectReport}>
        <Auswahl value={meldungId} disabled={busy} onChange={event=>setMeldungId(event.target.value)} required
          optionen={[{wert:"",text:copy.selectReport,gesperrt:true},...meldungen.map(meldung=>({
            wert:meldung.eventId,
            text:[formatMoment(meldung.erfasstAm), ...([
              [copy.good,meldung.gut],[copy.rework,meldung.nacharbeit],[copy.scrap,meldung.ausschuss],[copy.returned,meldung.rueckgabe],
            ] as const).filter(([, menge])=>menge>0).map(([titel,menge])=>`${titel} ${menge}`)].join(" · "),
          }))]}/>
      </Feld>
      <Feld label={copy.reason}><Textfeld value={grund} onChange={event=>setGrund(event.target.value)} required disabled={busy}/></Feld>
    </form>
  </Dialog>;
}

function PositionQuantityForm({item,gesamt,bisherGemeldet,disabled,onSubmit}:{
  item:OrderCardModel["items"][number]; gesamt:number|undefined; bisherGemeldet:number; disabled:boolean;
  onSubmit:NonNullable<OrderCardActionPorts["onReportPosition"]>;
}) {
  const copy=ORDER_CARD_TEMPLATE_COPY.positionReport;
  const [menge,setMenge]=useState({gut:0,nacharbeit:0,ausschuss:0});
  const [stueckzahl,setStueckzahl]=useState("");
  const [grund,setGrund]=useState("");
  const [speichern,setSpeichern]=useState(false);
  const laeuft=useRef(false);
  const gesamtStueckzahl=gesamt??Number(stueckzahl);
  const rest=gesamtStueckzahl-bisherGemeldet;
  const summe=menge.gut+menge.nacharbeit+menge.ausschuss;
  const bereit=Number.isSafeInteger(gesamtStueckzahl) && rest>0 && summe>0 && summe<=rest
    && (!menge.ausschuss || grund.trim().length>0);
  const werte=[
    {key:"gut",titel:copy.good,set:copy.setGood,mehr:copy.increaseGood,weniger:copy.decreaseGood},
    {key:"nacharbeit",titel:copy.rework,set:copy.setRework,mehr:copy.increaseRework,weniger:copy.decreaseRework},
    {key:"ausschuss",titel:copy.scrap,set:copy.setScrap,mehr:copy.increaseScrap,weniger:copy.decreaseScrap},
  ] as const;
  const blockiert=disabled||speichern;
  async function melden(){
    if(!bereit || blockiert || laeuft.current)return;
    laeuft.current=true;
    setSpeichern(true);
    try{
      if(await onSubmit(item.id,{...menge,rueckgabe:0,gesamtStueckzahl,...(menge.ausschuss?{ausschussgrund:grund.trim()}: {})})){
        setMenge({gut:0,nacharbeit:0,ausschuss:0});
        setGrund("");
      }
    }finally{
      laeuft.current=false;
      setSpeichern(false);
    }
  }
  return <form className={styles.quantityReportForm} onSubmit={event=>{event.preventDefault();void melden();}}>
    {gesamt===undefined && <label>{copy.pieces}<input type="number" inputMode="numeric" min={1} step={1}
      value={stueckzahl} onChange={event=>setStueckzahl(event.target.value)} disabled={blockiert} required/></label>}
    <div className={styles.quantityReportFields}>{werte.map(feld=>{
      const wert=menge[feld.key];
      const max=Math.max(0,rest-summe+wert);
      return <fieldset className={styles.scrapField} data-ergebnis={feld.key} data-ausgewaehlt={wert>0||undefined}
        key={feld.key} disabled={blockiert}>
        <legend>{feld.titel}</legend>
        <span className={styles.scrapQuantity}>
          <button type="button" aria-label={feld.weniger(item.name)} disabled={wert===0}
            onClick={()=>setMenge({...menge,[feld.key]:wert-1})}><span aria-hidden="true">−</span></button>
          <input aria-label={feld.set(item.name)} type="number" inputMode="numeric" min={0} max={max} step={1} value={wert}
            onChange={event=>{
              const eingabe=Number(event.target.value);
              if(Number.isSafeInteger(eingabe)&&eingabe>=0)setMenge({...menge,[feld.key]:eingabe});
            }}/>
          <button type="button" aria-label={feld.mehr(item.name)} disabled={wert>=max}
            onClick={()=>setMenge({...menge,[feld.key]:wert+1})}><Icon name="plus"/></button>
        </span>
      </fieldset>;
    })}</div>
    {menge.ausschuss>0 && <label>{copy.reason}<input value={grund} onChange={event=>setGrund(event.target.value)} disabled={blockiert} required/></label>}
    {summe>Math.max(0,rest) && <p role="status">{copy.quantityOverflow(Math.max(0,rest))}</p>}
    <button type="submit" className={styles.primaryReport} disabled={!bereit||blockiert}>
      {summe>0 ? copy.submitQuantities(menge.gut,menge.nacharbeit,menge.ausschuss) : ORDER_CARD_TEMPLATE_COPY.finishParts}
      <Icon name="check"/>
    </button>
  </form>;
}

function GoodsOutDialog({
  card,
  actions,
  onClose,
  onOpenCustomer,
  onComplete,
}: {
  card: OrderCardData;
  actions: OrderCardActionPorts;
  onClose: () => void;
  onOpenCustomer: () => void;
  onComplete: () => void;
}) {
  const mode = goodsOutMode(card);
  const agreement = card.agreement ?? null;
  const payment = card.payment.kind === "available" ? card.payment.value : null;
  const manualShipping = mode === "versand" ? actions.manualShipping : undefined;
  const readShipping = manualShipping?.read;
  const [shipping, setShipping] = useState<OrderCardShippingData | null>(null);
  const [parcelId, setParcelId] = useState("");
  const [trackingDraft, setTrackingDraft] = useState<string | null>(null);
  const [shippingReason, setShippingReason] = useState("");
  const [formatRequired, setFormatRequired] = useState(false);
  const [shippingFailure, setShippingFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const shippingText = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (!readShipping) return;
    let active = true;
    void readShipping().then((result) => {
      if (!active) return;
      if (result.code === "OK") setShipping(result.data);
      else setShippingFailure(result.message);
    });
    return () => { active = false; };
  }, [card.id, readShipping]);

  const openParcels = shipping?.shipments.filter((row) => row.status === "pending" || row.status === "created") ?? [];
  const parcel = openParcels.length === 1 ? openParcels[0] : openParcels.find((row) => row.id === parcelId);
  const shipmentGroup = parcel && shipping?.shipmentGroups.find((group) => group.members.some((row) => row.shipmentId === parcel.id));
  const storedTrackingNumber = parcel?.trackingNumber ?? shipmentGroup?.members.find((row) => row.trackingNumber)?.trackingNumber ?? null;
  const trackingNumber = (trackingDraft ?? storedTrackingNumber ?? "").trim();
  const reasonRequired = formatRequired || Boolean(storedTrackingNumber && trackingNumber !== storedTrackingNumber);
  const shipOnAgreement = Boolean(shipping && agreement?.type === "ausgabe_ohne_zahlung"
    && openParcels.length === 0 && !trackingNumber);
  const shippingReady = !manualShipping || shipOnAgreement || Boolean(shipping && (openParcels.length <= 1 || parcel) && trackingNumber && (!reasonRequired || shippingReason.trim()));
  const copyText = [shipping?.copyText, parcel?.weightKg && (versandCopy.weight + ": " + parcel.weightKg + " kg")].filter(Boolean).join("\n");
  const busy = actions.feedback.kind === "submitting" || sending;
  const failure = actions.feedback.kind === "error" || actions.feedback.kind === "conflict"
    ? actions.feedback.message
    : shippingFailure;
  const paymentAtPickup = mode === "abholung"
    && payment?.mode === "abholung"
    && payment.invoiceState === "issued"
    && actions.payment.enabled;
  const paymentAllowsGoodsOut = payment?.goodsOutAllowed === true;
  const agreementSpecId = agreement?.type === "sammelrechnung"
    ? "rauspruefen.uebergeben-sammelrechnung"
    : agreement?.type === "zahlungsziel"
      ? "rauspruefen.uebergeben-zahlungsziel"
      : "rauspruefen.uebergeben-rechnung-folgt";
  const agreementButton = agreement && mode
    ? goodsOutAgreementButtonText(agreement, mode)
    : null;
  const inactiveText = card.agreementHint ? agreementHintText(card.agreementHint) : null;

  const record = async () => {
    if (!mode) return;
    if (manualShipping && !shipOnAgreement) {
      if (!shipping || !shippingReady || sending) return;
      setSending(true);
      setShippingFailure(null);
      try {
        const result = await manualShipping.send({
          shipmentId: parcel?.id ?? null,
          expectedUpdatedAt: parcel?.updatedAt ?? null,
          groupId: shipmentGroup ? shipmentGroup.id : null,
          groupOrderVersions: shipmentGroup
            ? Object.fromEntries(shipmentGroup.members.map((row) => [row.orderId, row.orderVersion]))
            : { [card.id]: shipping.orderVersion },
          trackingNumber,
          storedTrackingNumber,
          reason: shippingReason.trim() || null,
          allowFormatMismatch: formatRequired,
        }, agreement ?? undefined);
        if (result.code !== "OK") {
          setFormatRequired(result.code === "FORMAT");
          setShippingFailure(result.message);
          return;
        }
        if (result.completed) {
          onComplete();
          return;
        }
        const remaining = await manualShipping.read();
        if (remaining.code === "OK") {
          setShipping(remaining.data);
          setParcelId("");
          setTrackingDraft(null);
          setShippingReason("");
          setFormatRequired(false);
        } else {
          setShipping(null);
          setShippingFailure(remaining.message);
        }
      } finally {
        setSending(false);
      }
      return;
    }
    const completed = await actions.onRecordGoodsOut(mode, agreement ?? undefined);
    if (completed) onComplete();
  };
  const copyShipping = async () => {
    try {
      await navigator.clipboard.writeText(copyText);
    } catch {
      if (!shippingText.current) return;
      const range = document.createRange();
      range.selectNodeContents(shippingText.current);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  };
  const confirmAndRecord = async (method: "bar" | "karte") => {
    if (!mode) return;
    const paid = await actions.onConfirmPayment(method);
    if (!paid) return;
    const completed = await actions.onRecordGoodsOut(mode);
    if (completed) onComplete();
  };
  const genericButton = mode === "versand" ? versandCopy.sent : "Übergeben";
  const agreementValid = Boolean(agreement && agreementButton);
  const noPaymentPath = !agreementValid && !paymentAllowsGoodsOut && !paymentAtPickup;

  return <Dialog
    titel="Warenausgang"
    icon="truck"
    groesse="breit"
    onSchliessen={onClose}
    vorSchliessen={() => !busy}
    meldung={failure ? { text: failure, ton: "fehler" } : null}
    fuss={<>
      <Button text="Abbrechen" disabled={busy} onClick={onClose} />
      {paymentAtPickup ? <>
        <Button art="primaer" icon="card" text="Bar bezahlt · übergeben" disabled={busy} onClick={() => void confirmAndRecord("bar")} />
        <Button art="primaer" icon="card" text="Karte bezahlt · übergeben" disabled={busy} onClick={() => void confirmAndRecord("karte")} />
      </> : null}
      {agreementValid ? <Button
        data-spec-id={agreementSpecId}
        art={paymentAtPickup ? "sekundaer" : "primaer"}
        icon="truck"
        text={manualShipping && agreement?.type !== "ausgabe_ohne_zahlung"
          ? versandCopy.sent : agreementButton ?? ""}
        disabled={busy || mode === null || !shippingReady}
        onClick={() => void record()}
      /> : null}
      {!agreementValid && paymentAllowsGoodsOut && mode ? <Button
        art="primaer"
        icon="truck"
        text={genericButton}
        disabled={busy || !shippingReady}
        onClick={() => void record()}
      /> : null}
    </>}
  >
    <div data-spec-id="rauspruefen" className="kr-stapel">
      <OrderHandoverPanel card={card}/>
      {manualShipping && shipping ? <div className="kr-stapel">
        {openParcels.length > 1 ? <Feld label={versandCopy.parcel}>
          <Auswahl value={parcelId} disabled={busy}
            optionen={[{ wert: "", text: versandCopy.chooseParcel }, ...openParcels.map((row, index) => {
              const group = shipping.shipmentGroups.find((entry) => entry.members.some((member) => member.shipmentId === row.id));
              const numbers = [...new Set(group?.members.map((member) => member.orderNumber))].join(", ");
              return { wert: row.id, text: row.trackingNumber || ((index + 1) + " · " + (numbers || card.orderNumber)) };
            })]}
            onChange={(event) => {
              setParcelId(event.currentTarget.value);
              setTrackingDraft(null);
              setShippingReason("");
              setFormatRequired(false);
              setShippingFailure(null);
            }}
          />
        </Feld> : null}
        <Feld label={versandCopy.number}>
          <Eingabe value={trackingDraft ?? storedTrackingNumber ?? ""} disabled={busy || (openParcels.length > 1 && !parcel)}
            maxLength={120} onChange={(event) => {
              setTrackingDraft(event.currentTarget.value);
              setFormatRequired(false);
              setShippingFailure(null);
            }}
          />
        </Feld>
        {shipping.numberHint ? <p>{shipping.numberHint}</p> : null}
        {reasonRequired ? <Feld label={versandCopy.reason}>
          <Textfeld value={shippingReason} disabled={busy} maxLength={300} onChange={(event) => setShippingReason(event.currentTarget.value)} />
        </Feld> : null}
        <pre ref={shippingText} style={{ whiteSpace: "pre-wrap" }}>{copyText}</pre>
        <Button art="sekundaer" icon="copy" text={versandCopy.copyData} disabled={busy} onClick={() => void copyShipping()} />
      </div> : null}
      <div data-spec-id="rauspruefen.kopf" className="kr-stapel">
        <Fakten zeilen={[
          { k: "Auftrag", v: card.orderNumber },
          { k: "Kunde", v: card.customerName },
        ]} />
        <div className="kr-schnellleiste">
          <Button art="sekundaer" icon="file" text="Auftrag ansehen" disabled={busy} onClick={onClose} />
          <Button art="sekundaer" icon="user" text="Kunde ansehen" disabled={busy} onClick={onOpenCustomer} />
          {actions.onPrintDeliveryNote ? <Button art="sekundaer" icon="file" text={DELIVERY_NOTE_PRINT_LABEL} disabled={busy} onClick={() => void actions.onPrintDeliveryNote?.()} /> : null}
        </div>
      </div>
      <div data-spec-id="rauspruefen.zahlung" className="kr-stapel">
        {agreement ? <Hinweis ton="warn">
          <span data-spec-id="rauspruefen.absprache-kasten">
            Zahlungsabsprache · {agreement.label} · gilt für {agreement.orderId === card.id ? "diesen Auftrag" : "den ganzen Kunden"} · bis {agreement.validUntil ? dueLabel(agreement.validUntil) : "auf Widerruf"}
          </span>
          <br />
          angelegt {formatMoment(agreement.createdAt)} von {agreement.createdBy ?? "Login fehlt"} · Grund {agreement.reason}
        </Hinweis> : null}
        {inactiveText ? <Hinweis ton="warn"><span data-spec-id="rauspruefen.absprache-hinweis">{inactiveText}</span></Hinweis> : null}
        {noPaymentPath ? <Hinweis ton="warn">{GOODS_OUT_DIALOG_COPY.paymentMissing}</Hinweis> : null}
        {mode === null ? <Hinweis ton="warn">{GOODS_OUT_DIALOG_COPY.handoverModeMissing}</Hinweis> : null}
        {noPaymentPath && actions.agreement?.visible ? <Button
          data-spec-id="rauspruefen.absprache-festlegen"
          art="sekundaer"
          icon="receipt"
          text="Absprache festlegen"
          disabled={!actions.agreement.enabled || busy}
          onClick={actions.agreement.onCreate}
        /> : null}
      </div>
      {busy ? <Zustand art="laedt" text={actions.feedback.message} /> : null}
    </div>
  </Dialog>;
}

function OrderItemDialog({ card, itemId, onClose, onSave }: { card: Extract<OrderCardState, { kind: "data" }>["card"]; itemId: string | "new"; onClose: () => void; onSave: (items: NonNullable<Parameters<NonNullable<OrderCardActionPorts["onSaveContent"]>>[0]>["items"]) => void }) {
  const existing = itemId === "new" ? null : card.items.find((item) => item.id === itemId) ?? null;
  const [serviceId, setServiceId] = useState(existing?.catalogServiceId ?? "");
  const [name, setName] = useState(existing?.name ?? "");
  const suggestion=existing?.surfaceAssignmentRequired?suggestOrderPositionSurface(existing.surfaceAssignmentRequired):null;
  const [surface, setSurface] = useState(existing?.surfaceAssignmentRequired
    ? suggestion?orderPositionSurfaceLabel(suggestion):"" :existing?.surface??"");
  const service = card.catalog?.find((entry) => entry.id === serviceId);
  const surfaces = [...new Set([...SURFACE_OPTIONS, ...(existing?.surface&&!existing.surfaceAssignmentRequired ? [existing.surface] : []), ...(card.catalog ?? []).map((entry) => entry.surface)])];
  const selectName = (value: string) => {
    const matches = (card.catalog ?? []).filter((entry) => entry.name.localeCompare(value.trim(), "de-DE", { sensitivity: "base" }) === 0);
    const selected = matches.length === 1 ? matches[0] : null;
    setName(value);
    setServiceId(selected?.id ?? "");
    if (selected) setSurface(selected.surface);
  };
  return <Dialog titel={existing ? "Teil bearbeiten" : "Teil hinzufügen"} icon={existing ? "edit" : "plus"} groesse="schmal" onSchliessen={onClose}><form className="kr-stapel" onSubmit={(event) => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const base = service ? { catalogServiceId: service.id, name: service.name, surface: service.surface, unit: service.unit, unitPriceCents: service.netPriceCents, vatRateBasisPoints: service.vatRateBasisPoints } : { catalogServiceId: null, name: String(form.get("name") ?? ""), surface: String(form.get("surface") ?? ""), unit: existing?.surfaceAssignmentRequired?existing.unit??null:null, unitPriceCents: existing?.surfaceAssignmentRequired?existing.unitPriceCents??null:null, vatRateBasisPoints: existing?.surfaceAssignmentRequired?existing.vatRateBasisPoints??null:null };
    const changed = { id: existing?.id ?? crypto.randomUUID(), ...base, quantity: Number(form.get("quantity")), material: String(form.get("material") ?? "").trim() || null };
    const current = card.items.map((item) => ({ id: item.id, catalogServiceId: item.catalogServiceId ?? null, name: item.name, quantity: item.quantity, material: item.material, surface: item.surface, unit: item.unit ?? null, unitPriceCents: item.unitPriceCents ?? null, vatRateBasisPoints: item.vatRateBasisPoints ?? null }));
    onSave(existing ? current.map((item) => item.id === existing.id ? changed : item) : [...current, changed]);
  }}><datalist id="kr-order-item-catalog">{(card.catalog ?? []).map((entry) => <option key={entry.id} value={entry.name}>{entry.surface}</option>)}</datalist><Feld label="Teil / Bezeichnung"><Eingabe name="name" list="kr-order-item-catalog" placeholder="Katalog oder Freitext" value={name} onChange={(event) => selectName(event.target.value)} required minLength={2} maxLength={160} /></Feld><Feld label="Oberfläche"><Auswahl name="surface" value={surface} onChange={(event) => { setSurface(event.target.value); if (service?.surface !== event.target.value) setServiceId(""); }} optionen={[{ wert: "", text: "Bitte wählen" }, ...surfaces.map((entry) => ({ wert: entry, text: entry }))]} required /></Feld><Feld label="Menge"><Eingabe name="quantity" type="number" min={1} max={1_000_000} defaultValue={existing?.quantity ?? 1} required /></Feld><Feld label="Material"><Eingabe name="material" defaultValue={existing?.material ?? ""} maxLength={120} /></Feld><Button art="primaer" icon="check" text={existing ? "Teil speichern" : "Teil hinzufügen"} type="submit" /></form></Dialog>;
}
