"use client";

import {ORDER_TERM_COPY, WORKSHOP_QUOTE_COPY, WORKSHOP_TEMPLATE_COPY} from '@/ui/situationCatalog';
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Auftragszeile,
  Button,
  Dialog,
  Kachel,
  SeitenKopf,
  WipMenge,
  Zustand,
  type Geraet,
  useKrGeraet,
} from "@/ui/kr";
import { Ausgangslager } from "./Ausgangslager";
import { HandyPlattenbibliothek } from "./HandyPlattenbibliothek";
import { HandyNavigation, useFeststandHandy } from "@/ui/kr/design-final/FeststandHandy";
import { Arbeitsliste, Glasknopf, type Arbeitston } from "@/ui/kr/design-final";
import type {
  WorkshopOrderCard,
  WorkshopViewModel,
  WerkstattViewPorts,
} from "../server/types";

const PICKER_DIALOG_ID = "werkstatt-order-picker";
type PickerKind = "order" | "goods-out";

const lieferdatum = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });

function terminImUeberblick(order: WorkshopOrderCard) {
  if (order.risk === "blocked") return order.statusText;
  if (order.risk !== "unknown") return order.kurzfrist || order.dueValue || order.statusText;
  // Der Liefertermin ist gespeichert, auch wenn der Betriebskalender keine Bewertung erlaubt.
  const datum = Date.parse(order.dueDate);
  return Number.isFinite(datum) ? `${ORDER_TERM_COPY.deliveryDate} ${lieferdatum.format(datum)}` : ORDER_TERM_COPY.status.unbekannt;
}

function readDevice(): Geraet {
  if (window.innerWidth <= 699) return "handy";
  if (
    window.innerWidth <= 1399 &&
    window.matchMedia?.("(pointer: coarse)").matches
  )
    return "tablet";
  return "desktop";
}

function subscribeDevice(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

function rowTone(order: WorkshopOrderCard): "ok" | "warn" | "rot" | "info" {
  if (order.risk === "red" || order.risk === "blocked") return "rot";
  if (order.risk === "orange" || order.risk === "yellow") return "warn";
  return order.station === "fertig" ? "ok" : "info";
}

function arbeitsTon(order: WorkshopOrderCard): Arbeitston {
  if (order.risk === "red" || order.risk === "blocked") return "sperre";
  if (order.risk === "orange" || order.risk === "yellow") return "frist";
  return order.station === "fertig" ? "fertig" : "offen";
}

function stationLabel(station: string): string {
  if (station === "wareneingang" || station === "angenommen") return WORKSHOP_TEMPLATE_COPY.incoming;
  if (station === "fertig" || station === "raus" || station === "abgeholt" || station === "versendet") return WORKSHOP_TEMPLATE_COPY.outgoing;
  if (station === "galvanik") return WORKSHOP_TEMPLATE_COPY.galvanic;
  return station || WORKSHOP_TEMPLATE_COPY.stationMissing;
}

function orderSubject(order: WorkshopOrderCard): string {
  const customer = order.customerName?.trim() || "Kunde nicht hinterlegt";
  const title = order.title.trim();
  if (title.toLocaleLowerCase("de-DE").startsWith(customer.toLocaleLowerCase("de-DE"))) {
    const remainder = title.slice(customer.length).replace(/^[\s·—–-]+/, "").trim();
    return remainder || order.itemDescription?.trim() || "Auftrag";
  }
  return title || order.itemDescription?.trim() || "Auftrag";
}

function customerTitle(order: WorkshopOrderCard): string {
  const customer = order.customerName?.trim() || "Kunde nicht hinterlegt";
  const subject = orderSubject(order);
  return subject === "Auftrag" ? customer : `${customer} — ${subject}`;
}

function shortOrderTitle(order: WorkshopOrderCard): string {
  return orderSubject(order);
}

function displayName(name: string | null): string | null {
  return name?.trim().split(/\s+/)[0] || null;
}

function DayStatus({
  view,
}: {
  view: Extract<WorkshopViewModel, { kind: "data" }>;
}) {
  const name = displayName(view.greetingName);
  return (
    <span className="kr-sr" data-testid="werkstatt-status">
      {name ? `Servus ${name}. ` : ""}
      {view.dringendCount > 0 ? `${view.dringendCount} dringend` : ""}
      {view.dringendCount > 0 && view.weitereCount > 0 ? " · " : ""}
      {view.weitereCount > 0 ? `${view.weitereCount} weitere` : ""}
      {view.dringendCount === 0 && view.weitereCount === 0
        ? "Heute keine Termine."
        : ""}
    </span>
  );
}

function Picker({
  kind,
  orders,
  onClose,
  onSelect,
  onScan,
}: {
  kind: PickerKind;
  orders: readonly WorkshopOrderCard[];
  onClose: () => void;
  onSelect: (orderId: string) => void;
  onScan: () => void;
}) {
  const title = kind === "goods-out" ? "Ware raus" : "Auftrag öffnen";
  const emptyText =
    kind === "goods-out"
      ? "Keine fertig gemeldete Ware zur Ausgabe vorhanden."
      : "Keine Aufträge vorhanden.";

  return (
    <Dialog
      titel={title}
      icon={kind === "goods-out" ? "truck" : "open"}
      onSchliessen={onClose}
    >
      <div className="kr-stapel" id={PICKER_DIALOG_ID}>
        {kind === "order" ? (
          <Button
            art="sekundaer"
            icon="scan"
            text="Nummer, Kunde oder Scan …"
            block
            onClick={onScan}
          />
        ) : null}
        {orders.length === 0 ? (
          <div data-testid={kind === "goods-out" ? "goods-out-picker-empty" : "order-picker-empty"}>
            <Zustand art="leer" text={emptyText} />
          </div>
        ) : (
          orders.map((order) => (
            <div
              key={order.id}
              data-testid={`${kind === "goods-out" ? "goods-out" : "order"}-picker-order-${order.id}`}
            >
              <Auftragszeile
                id={order.orderNumber}
                kundeKurz={order.customerName ?? "Kunde nicht hinterlegt"}
                titel={shortOrderTitle(order)}
                meta={
                  (order.itemDescription ?? order.statusText) || order.status
                }
                ton={rowTone(order)}
                status={{
                  text: order.statusText || order.status,
                  ton: rowTone(order),
                }}
                onOeffnen={() => onSelect(order.id)}
              />
            </div>
          ))
        )}
      </div>
    </Dialog>
  );
}

export function WerkstattView({
  view,
  ports,
  onRetry,
}: {
  view: WorkshopViewModel;
  ports: WerkstattViewPorts;
  onRetry: () => void;
}) {
  const handy = useFeststandHandy(useKrGeraet());
  const navigation = useContext(HandyNavigation);
  const device = useSyncExternalStore(
    subscribeDevice,
    readDevice,
    () => "desktop" as const,
  );
  const[quoteFilter,setQuoteFilter]=useState<'all'|'expected'|'blocked'|'here'>('all');
  const [activePicker, setActivePicker] = useState<PickerKind | null>(null);
  const [bundleFilterActive, setBundleFilterActive] = useState(false);
  const [stationFilter, setStationFilter] = useState<"alle" | "eingang" | "galvanik" | "ausgang">("alle");
  const pickerTriggerRef = useRef<HTMLElement | null>(null);
  const restoreFocusRef = useRef(false);

  const isData = view.kind === "data";
  const isEmpty = view.kind === "empty";
  const authorized = isData || isEmpty;
  const pickerOrders: readonly WorkshopOrderCard[] = isData
    ? activePicker === "goods-out"
      ? view.goodsOutCandidates
      : view.pickerOrders
    : [];

  useEffect(() => {
    if (activePicker === null && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      pickerTriggerRef.current?.focus();
      return;
    }
    if (activePicker === null) return;

    const title = activePicker === "goods-out" ? "Ware raus" : "Auftrag öffnen";
    const dialog = document.querySelector<HTMLElement>(`[role="dialog"][aria-label="${title}"]`);
    const focusable = () => dialog?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    focusable()?.item(0)?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const controls = focusable();
      if (!controls?.length) return;
      const first = controls.item(0);
      const last = controls.item(controls.length - 1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [activePicker]);

  const openPicker = (
    event: { currentTarget: HTMLElement },
    kind: PickerKind,
  ) => {
    pickerTriggerRef.current = event.currentTarget;
    restoreFocusRef.current = false;
    setActivePicker(kind);
  };
  const closePicker = () => {
    restoreFocusRef.current = true;
    setActivePicker(null);
  };
  const selectOrder = (orderId: string) => {
    restoreFocusRef.current = false;
    setActivePicker(null);
    if (activePicker === "goods-out") ports.onOpenGoodsOut(orderId);
    else ports.onOpenOrder(orderId);
  };
  const scanOrder = () => {
    restoreFocusRef.current = false;
    setActivePicker(null);
    ports.onScanOrder();
  };

  if (!authorized) {
    return (
      <section data-testid="werkstatt-v11">
        <SeitenKopf titel="Werkstatt" />
        <Zustand
          art={
            view.kind === "error" || view.kind === "conflict"
              ? "fehler"
              : "gesperrt"
          }
          text={view.message}
          aktion={
            view.kind === "error" || view.kind === "conflict"
              ? { text: "Erneut laden", onClick: onRetry }
              : undefined
          }
        />
      </section>
    );
  }

  if (isEmpty) {
    return (
      <section data-testid="werkstatt-v11">
        <SeitenKopf titel="Werkstatt" />
        <span className="kr-sr" data-testid="werkstatt-status">
          Heute keine Termine.
        </span>
        <Zustand
          art="leer"
          text="Keine laufenden Aufträge."
          aktion={
            view.canCreateOrder
              ? {
                  text: "Neu erfassen",
                  icon: "inbox",
                  onClick: ports.onCreateOrder,
                }
              : undefined
          }
        />
        <div className="kr-sr" role="group" aria-label="Werkstattaktionen" />
      </section>
    );
  }

  const bundleIds = new Set(view.bundleSuggestion?.orders.map((order) => order.id) ?? []);
  const stationCounts = view.pickerOrders.reduce((counts, order) => {
    const key = stationLabel(order.station);
    if (key === WORKSHOP_TEMPLATE_COPY.incoming) counts.eingang += 1;
    else if (key === WORKSHOP_TEMPLATE_COPY.outgoing) counts.ausgang += 1;
    else if (key === WORKSHOP_TEMPLATE_COPY.galvanic) counts.galvanik += 1;
    return counts;
  }, { eingang: 0, galvanik: 0, ausgang: 0 });
  const shownOrders = view.pickerOrders.filter((order) => {
    if (bundleFilterActive && !bundleIds.has(order.id)) return false;
    if (stationFilter === "alle") return true;
    return stationFilter === "eingang" ? stationLabel(order.station) === WORKSHOP_TEMPLATE_COPY.incoming
      : stationFilter === "ausgang" ? stationLabel(order.station) === WORKSHOP_TEMPLATE_COPY.outgoing
        : stationLabel(order.station) === WORKSHOP_TEMPLATE_COPY.galvanic;
  });

  if (handy && navigation) return <HandyPlattenbibliothek auftraege={shownOrders} station={stationFilter} terminFuer={terminImUeberblick}
    onStation={station => { setStationFilter(station); setBundleFilterActive(false); }} ports={ports} />;

  return (
    <section data-testid="werkstatt-v11">
      <SeitenKopf titel="Werkstatt" />
      <DayStatus view={view} />
      {view.quoteGoods?.length||view.quoteGoodsError||view.quoteGoodsLimited?<section aria-label={WORKSHOP_QUOTE_COPY.title} className="kr-stapel"><h2>{WORKSHOP_QUOTE_COPY.title}</h2>{view.quoteGoodsError?<p role="alert">{view.quoteGoodsError}</p>:null}<div role="group" aria-label={WORKSHOP_QUOTE_COPY.title}>{(['all','expected','blocked','here'] as const).map(key=><Button key={key} text={WORKSHOP_QUOTE_COPY.filters[key]+' · '+(view.quoteGoods??[]).filter(row=>key==='all'||row.kind===key).length} aria-pressed={quoteFilter===key} onClick={()=>setQuoteFilter(key)}/>)}</div>{(view.quoteGoods??[]).filter(row=>quoteFilter==='all'||row.kind===quoteFilter).map(row=><Kachel key={row.id} titel={row.number+' · '+row.customer}><p>{row.parts}</p><p>{WORKSHOP_QUOTE_COPY.state(row.kind,row.locations,row.reason)}</p>{ports.onOpenQuote?<Button text={WORKSHOP_QUOTE_COPY.open} onClick={()=>ports.onOpenQuote!(row.id)}/>:null}</Kachel>)}{!(view.quoteGoods??[]).some(row=>quoteFilter==='all'||row.kind===quoteFilter)?<p role="status">{WORKSHOP_QUOTE_COPY.empty}</p>:null}{view.quoteGoodsLimited?<p role="status">{WORKSHOP_QUOTE_COPY.limited}</p>:null}</section>:null}

      <div className="kr-schnellleiste" role="group" aria-label={WORKSHOP_TEMPLATE_COPY.stationPicker}>
        {([
          ["alle", WORKSHOP_TEMPLATE_COPY.all, view.pickerOrders.length],
          ["eingang", WORKSHOP_TEMPLATE_COPY.incoming, stationCounts.eingang],
          ["galvanik", WORKSHOP_TEMPLATE_COPY.galvanic, stationCounts.galvanik],
          ["ausgang", WORKSHOP_TEMPLATE_COPY.outgoing, stationCounts.ausgang],
        ] as const).map(([key, label, count]) => <Glasknopf key={key} text={WORKSHOP_TEMPLATE_COPY.count(label, count)}
          title={label} aria-pressed={stationFilter === key} ton={stationFilter === key ? "haupt" : "leise"}
          onClick={() => setStationFilter(key)} />)}
      </div>
      {stationFilter === "ausgang" && device === "tablet" ? <Ausgangslager
        auftraege={view.pickerOrders.filter(order => order.station === "fertig")} ports={ports} /> : <>
      {view.bundleSuggestion ? <div data-testid="werkstatt-bundle" className="kr-stapel">
        <span className="kr-sr">{WORKSHOP_TEMPLATE_COPY.bundleStatus(view.bundleSuggestion.surfaceRequested, view.bundleSuggestion.orders.length)}</span>
        <Glasknopf volleBreite ton="erfassung"
          text={WORKSHOP_TEMPLATE_COPY.bundleText(view.bundleSuggestion.surfaceRequested, view.bundleSuggestion.orders.length)}
          bezeichnung={WORKSHOP_TEMPLATE_COPY.bundleLabel(view.bundleSuggestion.surfaceRequested, view.bundleSuggestion.orders.length)}
          onClick={() => setBundleFilterActive((active) => !active)} />
        <Button text={bundleFilterActive ? WORKSHOP_TEMPLATE_COPY.showAll : device === "handy" ? WORKSHOP_TEMPLATE_COPY.bundleMobile : WORKSHOP_TEMPLATE_COPY.showBundle}
          onClick={() => setBundleFilterActive((active) => !active)} />
      </div> : null}
      <div data-testid="werkstatt-held-list">
        <Arbeitsliste layout="werkstatt" label={WORKSHOP_TEMPLATE_COPY.orders} eintraege={shownOrders.map((order) => ({
          id: order.id,
          testId: `werkstatt-held-${order.id}`,
          titel: customerTitle(order),
          meta: `${order.orderNumber} · ${order.itemDescription?.trim() || orderSubject(order)}`,
          detail: order.surfaceRequested || undefined,
          zeit: order.dueValue || undefined,
          status: { text: stationLabel(order.station), ton: arbeitsTon(order) },
          hinweis: order.risk === "green" ? undefined : { text: `${order.statusText || order.status} · ${order.dueLabel} ${order.dueValue}`, ton: arbeitsTon(order) },
          onOeffnen: () => ports.onOpenOrder(order.id),
          oeffnenLabel: WORKSHOP_TEMPLATE_COPY.openOrder,
          statusaktionen: <><Glasknopf text={WORKSHOP_TEMPLATE_COPY.workTime} ton="erfassung" onClick={() => ports.onOpenOrder(order.id)} />
            <Glasknopf text={WORKSHOP_TEMPLATE_COPY.extraWork} ton="erfassung" onClick={() => ports.onOpenOrder(order.id)} /></>,
          hauptaktion: <Glasknopf volleBreite ton="haupt" text={order.statusText || WORKSHOP_TEMPLATE_COPY.openOrder}
            onClick={() => ports.onOpenOrder(order.id)} />,
          fuss: <Glasknopf text={shortOrderTitle(order)} onClick={() => ports.onOpenOrder(order.id)} />,
        }))} leer={<Zustand art="leer" text={WORKSHOP_TEMPLATE_COPY.noOrders} />} />
      </div>
      </>}
      <div data-testid="werkstatt-wip-tile" className="kr-sr">
        <WipMenge anzahl={view.wipCount} meta={`${view.dueThisWeekCount} diese Woche`} onOeffnen={ports.onOpenWip} />
      </div>

      <div className="kr-sr" role="group" aria-label="Werkstattaktionen">
        <button
          type="button"
          aria-controls={PICKER_DIALOG_ID}
          aria-expanded={activePicker === "order"}
          onClick={(event) => openPicker(event, "order")}
        >
          Auftrag öffnen
        </button>
        <button type="button" onClick={(event) => openPicker(event, "order")}>
          Mehrarbeit
        </button>
        <button type="button" onClick={(event) => openPicker(event, "order")}>
          Fertig melden
        </button>
        {view.canCreateOrder ? (
          <button type="button" onClick={ports.onCreateOrder}>
            Neu erfassen
          </button>
        ) : null}
        <button
          type="button"
          aria-controls={PICKER_DIALOG_ID}
          aria-expanded={activePicker === "goods-out"}
          onClick={(event) => openPicker(event, "goods-out")}
        >
          Ware raus
        </button>
      </div>

      {activePicker ? (
        <Picker
          kind={activePicker}
          orders={pickerOrders}
          onClose={closePicker}
          onSelect={selectOrder}
          onScan={scanOrder}
        />
      ) : null}
    </section>
  );
}
