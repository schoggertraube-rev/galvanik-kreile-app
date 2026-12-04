"use client";

import { type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import type {
  CustomerAgreementCommandResult,
  CustomerAgreementRecord,
  CustomerAgreementSummary,
  CustomerCardState,
  RevokeCustomerAgreementInput,
  SaveCustomerAgreementInput,
  UpdateCustomerInput,
} from "../server/types";
import { kundeVollstaendigkeit } from "../orderReadiness";
import { customerCountryLabel } from "../customerFormContract";
import {customerPaymentLabel} from "../paymentPreferenceContract";
import { CustomerEditor, type CustomerEditorSaveResult } from "./CustomerEditor";
import type { CustomerCardModel } from "../server/types";
import { CustomerAgreementDialog } from "./CustomerAgreementDialog";
import type { CustomerAddressInput, CustomerAddressResult } from "../customerAddress";
import { GERAET_ZUERST_COPY } from "@/ui/offlineCopy";
import {CUSTOMER_CARD_TEMPLATE_COPY} from '@/ui/customersCopy';
import {
  Auftragszeile,
  Button,
  Chip,
  Fakten,
  Hinweis,
  Icon,
  Karte,
  KartenBlock,
  NaechsteAktion,
  Notiz,
  Schnellaktionen,
  Seitenblatt,
  Zustand,
  Verlauf,
  Toast,
  type Geraet,
  type SchnellAktion,
} from "@/ui/kr";
import styles from './customers.module.css';

function due(value: string | null) {
  if (!value) return "Kein Termin";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" })
    : "Termin nicht lesbar";
}

function moment(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })
    : "Zeitpunkt nicht lesbar";
}

function euro(cents: number) {
  return (cents / 100).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
}

function berlinDay() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const byType = new Map(parts.map((part) => [part.type, part.value]));
  return `${byType.get("year")}-${byType.get("month")}-${byType.get("day")}`;
}

function day(value: string) {
  const [year, month, date] = value.split("-");
  return year && month && date ? `${date}.${month}.${year}` : "Datum fehlt";
}

function isTypedAgreement(agreement: CustomerAgreementSummary): agreement is CustomerAgreementRecord {
  return agreement.type !== null && typeof agreement.reason === "string";
}

function isCurrentAgreement(agreement: CustomerAgreementSummary, today: string) {
  return agreement.revokedAt === null && (agreement.validUntil === null || agreement.validUntil >= today);
}

type AgreementDialogState = {
  mode: "new" | "edit" | "revoke";
  agreement?: CustomerAgreementRecord;
  initialReason?: string;
};

function readDevice(): Geraet {
  if (window.innerWidth <= 699) return "handy";
  if (window.innerWidth <= 1399 && window.matchMedia?.("(pointer: coarse)").matches) return "tablet";
  return "desktop";
}

function subscribeDevice(onChange: () => void) {
  const coarse = window.matchMedia?.("(pointer: coarse)");
  window.addEventListener("resize", onChange);
  coarse?.addEventListener("change", onChange);
  return () => {
    window.removeEventListener("resize", onChange);
    coarse?.removeEventListener("change", onChange);
  };
}

const readServerDevice = (): Geraet => "desktop";

function isClosedStation(station: string) {
  return ["abgeholt", "versendet", "raus"].includes(station);
}

function stateKind(state: Exclude<CustomerCardState, { kind: "data" }>) {
  if (state.kind === "loading") return "laedt" as const;
  if (state.kind === "denied") return "gesperrt" as const;
  return "fehler" as const;
}

export function CustomerCardView({
  state,
  standVom,
  onOpenOrder,
  onClose,
  onSaveCustomer,
  onReloadCustomer,
  onNewOrder,
  documentsPanel,
  complaintsPanel,
  canManageMoney=false,
  canManageSupplierBank=false,
  canDecide=false,
  initialEdit=false,
  missingFirst=false,
  checkAddress,
  takeover,
  onSaveAgreement,
  onRevokeAgreement,
  onReload,
}: {
  state: CustomerCardState;
  standVom?: string;
  onOpenOrder: (id: string) => void;
  onClose: () => void;
  onSaveCustomer?: (input: UpdateCustomerInput) => Promise<CustomerEditorSaveResult>;
  onReloadCustomer?: () => Promise<CustomerCardModel|null>;
  onNewOrder?: () => void;
  documentsPanel?: ReactNode;
  complaintsPanel?: ReactNode;
  takeover?:unknown;
  canManageMoney?:boolean;canManageSupplierBank?:boolean;canDecide?:boolean;initialEdit?:boolean;missingFirst?:boolean;
  checkAddress?:(input:CustomerAddressInput)=>Promise<{code:"OK";data:CustomerAddressResult}|{code:string;message:string}>;
  onSaveAgreement?: (input: SaveCustomerAgreementInput) => Promise<CustomerAgreementCommandResult>;
  onRevokeAgreement?: (input: RevokeCustomerAgreementInput) => Promise<CustomerAgreementCommandResult>;
  onReload?: () => Promise<void>;
}) {
  const device = useSyncExternalStore(subscribeDevice, readDevice, readServerDevice);
  const [editOpen, setEditOpen] = useState(initialEdit);
  const [saveMessage, setSaveMessage] = useState("");
  const [agreementDialog, setAgreementDialog] = useState<AgreementDialogState | null>(null);
  const [tab,setTab]=useState<'overview'|'payments'|'agreements'|'history'>('overview');
  const documentsRef=useRef<HTMLDivElement>(null);

  if (state.kind !== "data") {
    const text = state.kind === "loading" ? "Kundenkarte wird geladen." : state.message;
    const art = stateKind(state);
    return <Seitenblatt
      dataSpecId="kunde"
      titel="Kundenkarte"
      onSchliessen={onClose}
      zustand={art}
      texte={art === "laedt" ? { laedtText: text } : art === "gesperrt" ? { gesperrtText: text } : { fehlerText: text }}
    >{null}</Seitenblatt>;
  }

  const card = state.card;
  const displayName=card.companyName ?? card.name;
  const serverBusy = standVom !== undefined;
  const readiness=kundeVollstaendigkeit({customerType:card.type==="privat"||card.type==="lieferant"?card.type:"business",companyName:card.companyName,firstName:card.firstName,lastName:card.lastName,phone:card.phone,email:card.email,street:card.address,houseNumber:card.houseNumber,zipCode:card.zipCode,city:card.city,country:card.country,paymentPreference:card.paymentPreference,invoiceTermsEnabled:card.invoiceTermsEnabled},{geld:canManageMoney});
  const missingForOrder=readiness.fehlt;
  const active = card.orders.filter((order) => !isClosedStation(order.station));
  const history = card.orders.filter((order) => isClosedStation(order.station));
  const today = berlinDay();
  const customerAgreements = (card.agreements ?? []).filter((agreement) => agreement.orderId === null);
  const typedCustomerAgreements = customerAgreements.filter(isTypedAgreement);
  const activeAgreement = typedCustomerAgreements.find((agreement) => isCurrentAgreement(agreement, today)) ?? null;
  const earlierAgreements = typedCustomerAgreements.filter((agreement) => !isCurrentAgreement(agreement, today));
  const untypedMoneyAgreement = customerAgreements.find((agreement) => agreement.type === null && agreement.money && isCurrentAgreement(agreement, today)) ?? null;
  const agreementNotices = customerAgreements.filter((agreement) => agreement.type === null && agreement.notice && agreement.revokedAt === null);
  const canManageAgreement = canManageMoney && Boolean(onSaveAgreement && onRevokeAgreement);
  const next = active.slice().sort((a, b) => {
    const at = a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
    const bt = b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
    return at - bt;
  })[0];

  const openPhone = () => { if (card.phone) window.location.assign(`tel:${card.phone}`); };
  const openMail = () => { if (card.email) window.location.assign(`mailto:${card.email}`); };
  const quickActions: SchnellAktion[] = [
    ...(onNewOrder ? [{ key: "order", dataSpecId: "kunde.neuer-auftrag", text: `Warenauftrag für ${displayName} anlegen`, icon: "plus" as const, primaer: true, busy: serverBusy, onClick: onNewOrder }] : []),
    ...(onSaveCustomer ? [{ key: "edit", dataSpecId: "kunde.bearbeiten", text: "Bearbeiten", icon: "edit" as const, busy: serverBusy, onClick: () => setEditOpen(true) }] : []),
    ...(card.phone ? [{ key: "phone", text: "Anrufen", icon: "phone" as const, onClick: openPhone }] : []),
    ...(card.email ? [{ key: "mail", text: "E-Mail", icon: "mail" as const, onClick: openMail }] : []),
  ];
  const agreementAction: SchnellAktion | null = canManageAgreement
    ? {
      key: "agreement",
      dataSpecId: "kunde.absprache",
      text: "Zahlungsabsprache festlegen",
      icon: "receipt",
      busy: serverBusy,
      onClick: () => setAgreementDialog({ mode: activeAgreement ? "edit" : "new", agreement: activeAgreement ?? undefined }),
    }
    : null;

  const head = <>
    <header className={styles.templateHead}>
      <div><h2>{CUSTOMER_CARD_TEMPLATE_COPY.title(displayName)}</h2><p>{[CUSTOMER_CARD_TEMPLATE_COPY.customer(displayName),card.contactRole,card.contactPerson,card.phone].filter(Boolean).join(' · ')}</p>
        <nav aria-label={CUSTOMER_CARD_TEMPLATE_COPY.title(displayName)}><button type="button" onClick={()=>setTab('overview')}>{displayName}</button>{next?<button type="button" onClick={()=>onOpenOrder(next.id)}>{next.orderNumber}</button>:null}<button type="button" onClick={()=>{setTab('history');queueMicrotask(()=>documentsRef.current?.scrollIntoView({block:'start'}));}}>{CUSTOMER_CARD_TEMPLATE_COPY.caseFile}</button></nav>
      </div><button type="button" className={styles.templateClose} aria-label={CUSTOMER_CARD_TEMPLATE_COPY.close} onClick={onClose}><Icon name="x"/></button>
    </header>
    <div className={styles.templateMetrics} aria-label={CUSTOMER_CARD_TEMPLATE_COPY.summary}>
      <button type="button" onClick={()=>setTab('overview')}><b>{active.length}</b><small>{CUSTOMER_CARD_TEMPLATE_COPY.ordersInHouse(active.length)}</small></button>
      {canManageMoney&&typeof card.invoiceOpenCents==='number'?<button type="button" data-alert={card.invoiceOpenCents>0||undefined} onClick={()=>setTab('payments')}><b>{card.invoiceOpenCents>0?'–':0}</b><small>{card.invoiceOpenCents>0?CUSTOMER_CARD_TEMPLATE_COPY.invoiceOpen:CUSTOMER_CARD_TEMPLATE_COPY.noInvoiceOpen}</small></button>:null}
      <button type="button" onClick={()=>setTab('agreements')}><b>{customerAgreements.filter(agreement=>agreement.revokedAt===null).length}</b><small>{CUSTOMER_CARD_TEMPLATE_COPY.agreements}</small></button>
      <button type="button" onClick={()=>setTab('agreements')}><b>{missingForOrder.length?'–':'✓'}</b><small>{missingForOrder.length?CUSTOMER_CARD_TEMPLATE_COPY.detailsMissing:CUSTOMER_CARD_TEMPLATE_COPY.detailsComplete}</small></button>
    </div>
    <nav className={styles.templateTabs} aria-label={CUSTOMER_CARD_TEMPLATE_COPY.register}>{([
      ['overview',CUSTOMER_CARD_TEMPLATE_COPY.overview],['payments',CUSTOMER_CARD_TEMPLATE_COPY.payments],['agreements',CUSTOMER_CARD_TEMPLATE_COPY.masterData],['history',CUSTOMER_CARD_TEMPLATE_COPY.history],
    ] as const).map(([id,label])=><button type="button" key={id} aria-pressed={tab===id} onClick={()=>setTab(id)}>{label}</button>)}</nav>
  </>;

  const main = <>
    {tab==='overview'&&(card.hints?.length||card.email)?<KartenBlock label={CUSTOMER_CARD_TEMPLATE_COPY.behaviorNote}><div className="kr-stapel" aria-label="Kundenhinweise">{card.hints?.map((hint,index)=><Hinweis key={hint.kind+':'+index} ton="warn"><span style={hint.urgent?{color:'var(--ral)'}:undefined}>{hint.text}</span></Hinweis>)}{card.email?<Button text={CUSTOMER_CARD_TEMPLATE_COPY.replyDraft} onClick={openMail}/>:null}</div></KartenBlock>:null}
    {tab==='overview'?complaintsPanel:null}
    {tab==='overview'&&missingForOrder.length ? <KartenBlock><Hinweis ton="warn">{readiness.text}</Hinweis></KartenBlock> : null}
    {tab==='overview'&&next ? <KartenBlock><NaechsteAktion
      titel={`${next.orderNumber} · ${next.title} · Termin ${due(next.dueAt)}`}
      aktionen={<Button art="primaer" icon="open" text="Auftragskarte öffnen" onClick={() => onOpenOrder(next.id)} />}
    /></KartenBlock> : null}
    {tab==='overview'?<KartenBlock label="Aufträge im Haus">
      {active.length ? <div className="kr-stapel" style={{ gap: 8 }}>{active.map((order) => <Auftragszeile
        key={order.id}
        id={order.orderNumber}
        kundeKurz=""
        titel={order.title}
        meta={`${order.station} · Termin ${due(order.dueAt)}`}
        ton="info"
        status={{ text: order.status, ton: isClosedStation(order.station) ? "ok" : "info" }}
        karte
        onOeffnen={() => onOpenOrder(order.id)}
      />)}</div> : <Zustand art="leer" text="Keine aktiven Aufträge." />}
    </KartenBlock>:null}
    {tab==='history'?<KartenBlock label="Notizen & Telefonnotizen">
      {card.notes ? <Notiz text={card.notes} bezug={<Chip text="Kundennotiz" ton="teil" icon="phone" />} autor={`aktualisiert ${moment(card.updatedAt)}`} /> : <Zustand art="leer" text="Keine interne Kundennotiz hinterlegt." />}
      {card.tags.length ? <div className="kr-docs" style={{ marginTop: 8 }}>{card.tags.map((tag) => <Chip key={tag} text={tag} />)}</div> : null}
      {card.handoverPreference==='pickup'&&card.paymentPreference==='vorkasse'&&card.orders.some(order=>order.status==='angenommen')?<p>{CUSTOMER_CARD_TEMPLATE_COPY.acceptedPickupPrepayment}</p>:null}
    </KartenBlock>:null}
    {tab==='agreements'&&agreementNotices.length ? <KartenBlock label="Absprachen & Eigenheiten">
      <div className="kr-stapel">
        {agreementNotices.map((agreement) => <div key={agreement.id} data-spec-id="kunde.absprache-hinweis"><Hinweis ton="warn">{agreement.label}: {agreement.value ?? "fehlt"}</Hinweis></div>)}
      </div>
    </KartenBlock> : null}
    {tab==='payments'&&canManageMoney ? <KartenBlock label="Zahlung">
      {card.paymentPreference==='vorkasse'?<p>{CUSTOMER_CARD_TEMPLATE_COPY.prepaymentOnly}</p>:null}
      {activeAgreement ? <div data-spec-id="kunde.absprache-zeile" className="kr-stapel">
        <strong>Zahlungsabsprache · {activeAgreement.label} · gilt für ganzer Kunde {card.companyName ?? card.name} · bis {activeAgreement.validUntil ? day(activeAgreement.validUntil) : "auf Widerruf"}</strong>
        <span>Grund {activeAgreement.reason} · angelegt {moment(activeAgreement.createdAt)} von {activeAgreement.createdBy ?? "Login fehlt"}</span>
        {canManageAgreement ? <div className="kr-schnellleiste">
          <Button data-spec-id="kunde.absprache-aendern" art="sekundaer" icon="edit" text="Absprache ändern" disabled={serverBusy} aria-busy={serverBusy || undefined} onClick={() => setAgreementDialog({ mode: "edit", agreement: activeAgreement })} />
          <Button data-spec-id="kunde.absprache-widerrufen" art="leise" icon="x" text="Absprache widerrufen" disabled={serverBusy} aria-busy={serverBusy || undefined} onClick={() => setAgreementDialog({ mode: "revoke", agreement: activeAgreement })} />
        </div> : null}
      </div> : untypedMoneyAgreement ? <div className="kr-stapel">
        <strong>Absprache {untypedMoneyAgreement.label} · Typ festlegen</strong>
        {canManageAgreement ? <Button data-spec-id="kunde.absprache-typ-festlegen" art="sekundaer" icon="edit" text="Typ festlegen" disabled={serverBusy} aria-busy={serverBusy || undefined} onClick={() => setAgreementDialog({ mode: "new", initialReason: untypedMoneyAgreement.reason ?? untypedMoneyAgreement.label })} /> : null}
      </div> : <Zustand art="leer" text="Keine Zahlungsabsprache festgelegt." />}
      {earlierAgreements.length ? <details data-spec-id="kunde.absprache-frueher">
        <summary>Frühere Absprachen · {earlierAgreements.length}</summary>
        <div className="kr-stapel">
          {earlierAgreements.map((agreement) => <p key={agreement.id}>
            {agreement.label} · {agreement.revokedAt ? `widerrufen ${moment(agreement.revokedAt)} von ${agreement.revokedBy ?? "Login fehlt"}` : `abgelaufen am ${agreement.validUntil ? day(agreement.validUntil) : "Datum fehlt"}`} · Grund {agreement.revokeReason ?? agreement.reason ?? "fehlt"}
          </p>)}
        </div>
      </details> : null}
    </KartenBlock> : null}
    {tab==='agreements'?<KartenBlock label="Stammdaten">
      <Fakten zeilen={[
        { k: "Ansprechpartner", v: card.contactPerson ?? "Nicht hinterlegt" },
        { k: "Telefon", v: card.phone ?? "Nicht hinterlegt" },
        { k: "E-Mail", v: card.email ?? "Nicht hinterlegt" },
        { k: "Anschrift", v: [[card.address,card.houseNumber].filter(Boolean).join(" "), [card.zipCode, card.city].filter(Boolean).join(" "), customerCountryLabel(card.country)].filter(Boolean).join(", ") || "Nicht hinterlegt" },
        ...(canManageMoney?[{ k: "Zahlungsbedingung", v: customerPaymentLabel(card.paymentPreference,{invoiceTermDays:card.invoiceTermDays}) }]:[]),
        { k: "USt-ID", v: card.vatId ?? "Nicht hinterlegt" },
      ]} />
    </KartenBlock>:null}
    {tab==='history'?<div ref={documentsRef}><KartenBlock label="Fotos & Dokumente">{documentsPanel ?? <Zustand art="leer" text="Noch keine Dokumente vorhanden." />}</KartenBlock></div>:null}
    {tab==='history'&&history.length ? <KartenBlock label="Abgeschlossene Aufträge"><div className="kr-stapel" style={{ gap: 8 }}>{history.map((order) => <Auftragszeile
      key={order.id}
      id={order.orderNumber}
      kundeKurz=""
      titel={order.title}
      meta={`${order.station} · ${due(order.dueAt)}`}
      ton="ok"
      status={{ text: order.status, ton: "ok" }}
      onOeffnen={() => onOpenOrder(order.id)}
    />)}</div></KartenBlock> : null}
  </>;

  const rail = <>
    {device === "desktop" && quickActions.length ? <KartenBlock><Schnellaktionen aktionen={quickActions} als="raster" /></KartenBlock> : null}
    <KartenBlock label="Kundenstand"><Fakten zeilen={[
      { k: "Aufträge gesamt", v: card.orderCount },
      { k: "Ware im Haus", v: card.wareImHausCount },
      ...(canManageMoney&&typeof card.invoiceRevenueCents==='number'&&typeof card.invoiceOpenCents==='number'?[{ k: "Umsatz aus Rechnungen", v: euro(card.invoiceRevenueCents) },{ k: "Offene Posten", v: euro(card.invoiceOpenCents) }]:[]),
      { k: "Klassifikation", v: card.classification ?? "Nicht hinterlegt" },
    ]} /></KartenBlock>
    <KartenBlock label="Kontaktverlauf"><Verlauf eintraege={[
      { key: "updated", zeit: moment(card.updatedAt), text: "Kundenstand aktualisiert", icon: "edit", ton: "ok" },
      { key: "created", zeit: moment(card.createdAt), text: "Kunde angelegt", icon: "user" },
    ]} /></KartenBlock>
  </>;
  const footer = device === "desktop"
    ? <footer className="kr-kartenfuss">{agreementAction ? <Button data-spec-id="kunde.absprache" art="primaer" icon="receipt" text="Zahlungsabsprache festlegen" disabled={serverBusy} aria-busy={serverBusy || undefined} onClick={agreementAction.onClick} /> : null}<Button data-spec-id="kunde.schliessen" text="Schließen" onClick={onClose} /></footer>
    : agreementAction || quickActions.length ? <Schnellaktionen aktionen={agreementAction ? [agreementAction, ...quickActions] : quickActions} als="dock" /> : undefined;

  return <>
    <Seitenblatt dataSpecId="kunde" titel={CUSTOMER_CARD_TEMPLATE_COPY.title(displayName)} onSchliessen={onClose}>
      {standVom ? <p role="status">{GERAET_ZUERST_COPY.stand(new Date(standVom).toLocaleTimeString("de-DE", {hour:"2-digit",minute:"2-digit",timeZone:"Europe/Berlin"}))}</p> : null}
      <Karte kopf={head} haupt={main} rail={rail} fuss={footer} />
    </Seitenblatt>
    {!serverBusy && editOpen && onSaveCustomer ? <CustomerEditor takeover={takeover} card={card} canManageMoney={canManageMoney} canManageSupplierBank={canManageSupplierBank} canDecide={canDecide} missingFirst={missingFirst} checkAddress={checkAddress} onSave={onSaveCustomer} onReload={onReloadCustomer} onClose={()=>setEditOpen(false)} onSaved={message=>{setEditOpen(false);setSaveMessage(message)}}/>:null}
    {!serverBusy && agreementDialog && onSaveAgreement && onRevokeAgreement ? <CustomerAgreementDialog
      target={{customerId:card.id,customerNumber:card.customerNumber,customerName:card.companyName ?? card.name}}
      mode={agreementDialog.mode}
      agreement={agreementDialog.agreement}
      initialReason={agreementDialog.initialReason}
      onSave={onSaveAgreement}
      onRevoke={onRevokeAgreement}
      onReload={onReload}
      onClose={() => setAgreementDialog(null)}
      onMessage={setSaveMessage}
    /> : null}
    {saveMessage?<Toast text={saveMessage}/>:null}
  </>;
}
