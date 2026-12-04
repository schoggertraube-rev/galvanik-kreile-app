"use client";

import { useEffect, useMemo, useState } from "react";
import {foldedIncludes,foldSearchText,nameSearchAlternative} from '@/lib/domain/searchText';
import {ORDER_STATION_COPY,ORDER_TEMPLATE_COPY,PAGE_READ_COPY,SEARCH_NAME_MATCH_COPY} from '@/ui/situationCatalog';
import { getOrdersDb } from "@/app/actions/orders.actions";
import type { OrderResponse } from "@/lib/server/ordersListRead";
import { fetchOrdersBaseList } from "@/lib/offline/ordersListClient";
import {readDeviceFirst,readServerReachability,subscribeServerReachability} from '@/lib/offline/serverReachability';
import { requestGlobalCreate } from "@/components/layout/GlobalCreateFlow";
import { usePermissions } from "@/lib/auth/PermissionsContext";
import {captureDeviceReadFence,retainDevicePortResponse,readDevicePortResponse} from '@/lib/offline/devicePortRead';
import { useOverlayStore } from "@/lib/overlayStore";
import type { OrdersListItem } from "@/modules/orders/public";
import {
  SeitenKopf,
  Segment,
  SuchFeld,
  Terminuebersicht,
  Terminzeile,
  Zustand,
  Button,
} from "@/ui/kr";
import {Arbeitsliste,Glasknopf,type FallzeileModel,type Arbeitston} from '@/ui/kr/design-final';

const KEY = "path1.orders.filter";
type ViewMode = "liste" | "woche" | "monat";
type OrderFilter = "alle" | "galvanik" | "angenommen" | "fertig";

type OrdersState =
  | { kind: "loading" }
  | { kind: "denied" | "error" | "conflict"; message: string }
  | { kind: "data"; orders: OrderListRow[]; loadedAt: string;source: "online"|"device"; qualification: "pending"|"ready"|"unknown" };

type OrderListRow =
  & Pick<OrdersListItem, "id" | "orderNumber" | "station" | "status" | "risk">
  & Pick<OrderResponse,'customerId'>
  & {offlineMatchReason?:string}
  & Pick<
    OrderResponse,
    | "customerName"
    | "title"
    | "task"
    | "itemDescription"
    | "surfaceRequested"
    | "parts"
    | "statusText"
    | "dueDate"
    | "dueValue"
    | "cardReadErrorCode"
  >;

function toOrderListRow(order: OrderResponse): OrderListRow {
  return {
    id: order.id,
    customerId:order.customerId,
    orderNumber: order.orderNumber,
    station: order.station,
    status: order.status,
    risk: order.risk,
    customerName: order.customerName,
    title: order.title,
    task: order.task,
    itemDescription: order.itemDescription,
    surfaceRequested: order.surfaceRequested,
    parts: order.parts,
    statusText: order.statusText,
    dueDate: order.dueDate,
    dueValue: order.dueValue,
    cardReadErrorCode: order.cardReadErrorCode,
  };
}

function matchesQuery(order: OrderListRow, query: string): boolean {
  if (!query) return true;
  return foldedIncludes([
    order.orderNumber,
    order.customerName ?? "",
    order.title,
    order.task ?? "",
    order.itemDescription ?? "",
    order.station,
    order.status,
    order.statusText,
    order.surfaceRequested ?? "",
    order.cardReadErrorCode ?? "",
    ...order.parts.flatMap((part) => [part.name, part.material ?? "", part.surfaceRequested ?? ""]),
  ].join(" "),query);
}

function matchesFilter(order: OrderListRow, filter: OrderFilter): boolean {
  if (filter === "alle") return true;
  if (filter === "angenommen") return order.station === "angenommen" || order.station === "wareneingang";
  if (filter === "fertig") return ["fertig", "raus", "abgeholt", "versendet"].includes(order.station);
  return order.station === "galvanik";
}

function orderSubject(order: OrderListRow): string {
  const customer = order.customerName?.trim();
  const title = order.title.trim();
  if (customer && title.toLocaleLowerCase("de-DE").startsWith(customer.toLocaleLowerCase("de-DE"))) {
    const remainder = title.slice(customer.length).replace(/^[\s·—–-]+/, "").trim();
    if (remainder) return remainder;
  }
  return order.itemDescription?.trim() || title || "Auftrag";
}

function detailText(order: OrderListRow): string | undefined {
  if (order.cardReadErrorCode) return PAGE_READ_COPY.qualificationUnknown;
  const subject = orderSubject(order);
  const surface = order.surfaceRequested?.trim();
  const quantity = order.parts.length > 0 ? `${order.parts.length} ${order.parts.length === 1 ? "Teil" : "Teile"}` : null;
  return [subject, surface, quantity, order.statusText].filter(Boolean).join(" · ") || undefined;
}

function rowTone(order: OrderListRow): "ok" | "warn" | "rot" | "info" {
  if (order.cardReadErrorCode) return "rot";
  if (order.risk === "red" || order.risk === "blocked") return "rot";
  if (order.risk === "orange" || order.risk === "yellow") return "warn";
  return order.station === "fertig" ? "ok" : "info";
}

function listTone(order: OrderListRow): Arbeitston {
  const tone=rowTone(order);
  return tone==='rot'?'sperre':tone==='warn'?'frist':tone==='ok'?'fertig':'offen';
}

function failureMessage(kind: Exclude<OrdersState["kind"], "loading" | "data">): string {
  if (kind === "denied") return "Aufträge sind für diese Sitzung nicht freigegeben.";
  if (kind === "conflict") return "Der Auftragsstand hat sich geändert. Bitte neu laden.";
  return "Aufträge konnten nicht geladen werden.";
}

function calendarDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  return Number.isNaN(date.getTime()) ? null : date;
}

function berlinDate(value: string): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  return new Date(Date.UTC(
    Number(parts.find((part) => part.type === "year")?.value),
    Number(parts.find((part) => part.type === "month")?.value) - 1,
    Number(parts.find((part) => part.type === "day")?.value),
    12,
  ));
}

function dateKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function startOfWeek(date: Date): Date {
  const day = date.getUTCDay() || 7;
  const monday = new Date(date);
  monday.setUTCDate(date.getUTCDate() - day + 1);
  return monday;
}

function dueOrdersFor(orders: readonly OrderListRow[], date: Date): OrderListRow[] {
  const key = dateKey(date);
  return orders.filter((order) => dateKey(calendarDate(order.dueDate) ?? new Date(0)) === key);
}

function orderModel(order: OrderListRow, qualification: "pending"|"ready"|"unknown", onOpen: (id: string) => void,onCustomer?:()=>void,onPhoto?:()=>void):FallzeileModel {
  const qualified=qualification==='ready';
  const station=ORDER_STATION_COPY[order.station]??ORDER_STATION_COPY.unknown;
  return {id:order.id,groupLabel:ORDER_TEMPLATE_COPY.orderGroup(order.orderNumber),oeffnenLabel:ORDER_TEMPLATE_COPY.orderGroup(order.orderNumber),
    titel:`${order.customerName??'Kunde nicht hinterlegt'} · ${qualified?orderSubject(order):station}`,
    meta:<><span>{order.orderNumber}</span>{order.offlineMatchReason?<span> · {order.offlineMatchReason}</span>:null}</>,
    detail:qualified?detailText(order):undefined,zeit:order.dueValue||undefined,
    status:qualified?{text:order.cardReadErrorCode?PAGE_READ_COPY.qualificationUnknown:station,ton:listTone(order)}:qualification==='unknown'?{text:PAGE_READ_COPY.qualificationUnknown,ton:'neutral'}:undefined,
    onOeffnen:()=>onOpen(order.id),
    statusaktionen:<>{onCustomer?<Button icon="users" text={ORDER_TEMPLATE_COPY.customerCard} onClick={onCustomer}/>:null}{onPhoto?<Button icon="camera" text={ORDER_TEMPLATE_COPY.photo} onClick={onPhoto}/>:null}<Button icon="open" art="primaer" text={ORDER_TEMPLATE_COPY.open} onClick={()=>onOpen(order.id)}/></>,
  };
}

export function OrdersAppAdapter({initialView}: {initialView?: 'woche'} = {}) {
  const openOrder = useOverlayStore((state) => state.openOrder);
  const openCustomer=useOverlayStore(state=>state.openCustomer);
  const { hasPermission, loading: permissionsLoading,offline24h,offlineScope,refreshPermissions } = usePermissions();
  const [state, setState] = useState<OrdersState>({ kind: "loading" });
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ViewMode>(initialView ?? "liste");
  const [filter, setFilter] = useState<OrderFilter>("alle");

  useEffect(() => {
    if(initialView)return;
    const stored = window.sessionStorage.getItem(KEY) ?? "";
    const search = new URLSearchParams(window.location.search);
    const requestedView = search.get("view");
    const requestedFilter = search.get("station");
    queueMicrotask(() => {
      setQuery(stored);
      if (requestedView === "woche" || requestedView === "monat") setView(requestedView);
      if (requestedFilter === "fertig" || requestedFilter === "galvanik" || requestedFilter === "angenommen") setFilter(requestedFilter);
    });
  }, [initialView]);

  useEffect(() => {
    let active = true;
    let loadRevision=0;
    let controller = new AbortController();
    let retryTimer:ReturnType<typeof setTimeout>|null=null;
    let retryAttempt=0;
    const load = async (retry=false) => {
      const { signal } = controller;
      if (signal.aborted) return;
      const revision=++loadRevision;
      if(retryTimer){clearTimeout(retryTimer);retryTimer=null;}
      if(!retry)retryAttempt=0;
      setState(previous=>retry&&previous.kind==='data'?previous:{kind:'loading'});
      let baseReady=false;
      const scheduleRetry=()=>{
        const delay=[5000,10000,20000,40000][retryAttempt++];
        if(delay!==undefined)retryTimer=setTimeout(()=>{if(active)void load(true);},delay);
      };
      try {
        const readDevice=async():Promise<Awaited<ReturnType<typeof getOrdersDb>>>=>{
          if(!offlineScope)throw Error('OFFLINE_ORDER_SCOPE_REQUIRED');
          const stored=await readDevicePortResponse(offlineScope,true,{port:'orders.list',objectId:'orders'});
          if(stored.code!=='OK'||stored.value.port!=='orders.list')throw Error('OFFLINE_ORDER_LIST_SOURCE_INCOMPLETE');
          return {...stored.value.response.result,serverReadAt:stored.value.serverReadAt};
        };
        let readFence: Awaited<ReturnType<typeof captureDeviceReadFence>> = null;
        const readOnline=async():Promise<Awaited<ReturnType<typeof getOrdersDb>>>=>{
          if (offlineScope) readFence = await captureDeviceReadFence(offlineScope, offline24h);
          const base=await fetchOrdersBaseList(signal);
          if(!active||revision!==loadRevision)throw Error('ORDER_READ_SUPERSEDED');
          if(!base.ok&&(base.error==='FORBIDDEN'||base.error==='UNAUTHORIZED'))return base;
          if(base.ok){
            baseReady=true;
            setState(previous=>({kind:'data',orders:base.data.map(toOrderListRow),loadedAt:base.serverReadAt??new Date().toISOString(),source:'online',qualification:retry&&previous.kind==='data'?'unknown':'pending'}));
          }
          return getOrdersDb();
        };
        const { value: result, source } = await readDeviceFirst(readOnline, readDevice, !!(offline24h&&offlineScope), saved => {
          if (!active || revision !== loadRevision || baseReady || !saved.ok) return;
          setState({
            kind: "data", source: "device", qualification: "unknown",
            orders: saved.data.map(toOrderListRow), loadedAt: saved.serverReadAt ?? new Date().toISOString(),
          });
        });
        if (!active||revision!==loadRevision) return;
        if(source==='device'&&(baseReady||(result.ok&&readServerReachability()))){
          if(baseReady)setState(previous=>previous.kind==='data'?{...previous,qualification:'unknown'}:previous);
          scheduleRetry();
          return;
        }
        if(source==='online'&&offline24h&&offlineScope&&result.serverReadAt&&result.cacheLoginScope&&(result.ok||result.error==='FORBIDDEN'||result.error==='UNAUTHORIZED'))await retainDevicePortResponse(offlineScope,true,{port:'orders.list',portVersion:1,objectId:'orders',serverReadAt:result.serverReadAt,sourceLoginScope:result.cacheLoginScope,response:{result:result.ok?{ok:true,data:result.data}:{ok:false,error:result.error,message:result.message},datenluecken:[]}},readFence);
        if(!active||revision!==loadRevision)return;
        if (!result.ok) {
          if (source === "online" && result.error === "UNAUTHORIZED") void refreshPermissions();
          if(baseReady&&result.error!=='FORBIDDEN'&&result.error!=='UNAUTHORIZED'){
            setState(previous=>previous.kind==='data'?{...previous,qualification:'unknown'}:previous);
            scheduleRetry();
            return;
          }
          setState({
            kind: result.error === "UNAUTHORIZED" || result.error === "FORBIDDEN" ? "denied" : result.error === "CONFLICT" ? "conflict" : "error",
            message: result.message,
          });
          if(result.error!=="UNAUTHORIZED"&&result.error!=="FORBIDDEN")scheduleRetry();
          return;
        }
        if (active && revision === loadRevision) {
          retryAttempt = 0;
          const qualification = source === "online" || !readServerReachability() ? "ready" : "unknown";
          setState({
            kind: "data", orders: result.data.map(toOrderListRow),
            loadedAt: result.serverReadAt ?? new Date().toISOString(), source, qualification,
          });
        }
      } catch (error) {
        if (signal.aborted) return;
        console.error('[ORDERS_READ_FAILED]',error instanceof Error?error.name:'UnknownError');
        if (active&&revision===loadRevision){
          if(baseReady){
            setState(previous=>previous.kind==='data'?{...previous,qualification:'unknown'}:previous);
            scheduleRetry();
          }else {setState({kind:'error',message:'Aufträge konnten nicht sicher geladen werden.'});scheduleRetry();}
        }
      }
    };
    void load();
    const abortRead = () => { loadRevision++; controller.abort(); };
    const restoreRead = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      controller = new AbortController();
      void load();
    };
    window.addEventListener("pagehide", abortRead);
    window.addEventListener("pageshow", restoreRead);
    const reload=()=>{void load();};
    window.addEventListener("kreile-sync-orders", reload);
    const unsubscribe=subscribeServerReachability(reload);
    return () => {
      active = false;
      abortRead();
      window.removeEventListener("pagehide", abortRead);
      window.removeEventListener("pageshow", restoreRead);
      if(retryTimer)clearTimeout(retryTimer);
      window.removeEventListener("kreile-sync-orders", reload);
      unsubscribe();
    };
  }, [offline24h,offlineScope,refreshPermissions]);

  const orders = useMemo(() => {
    if (state.kind !== "data") return [];
    const needle = foldSearchText(query);
    return state.orders.filter(order=>matchesFilter(order,filter)).flatMap(order=>{
      if(matchesQuery(order,needle))return [order];
      const alternative=nameSearchAlternative(order.customerName??null,query);
      return alternative?[{...order,offlineMatchReason:SEARCH_NAME_MATCH_COPY[alternative]}]:[];
    });
  }, [filter, query, state]);
  const canCreateOrder = !permissionsLoading && hasPermission("perm_data_orders");
  const updateQuery = (value: string) => {
    window.sessionStorage.setItem(KEY, value);
    setQuery(value);
  };

  const viewPicker = <Segment<ViewMode>
    label={ORDER_TEMPLATE_COPY.orderView}
    optionen={[
      { wert: "liste", text: ORDER_TEMPLATE_COPY.list },
      { wert: "woche", text: ORDER_TEMPLATE_COPY.week },
      { wert: "monat", text: ORDER_TEMPLATE_COPY.month },
    ]}
    wert={view}
    onWert={setView}
  />;
  const pageHeading = <SeitenKopf titel={view==='liste'?ORDER_TEMPLATE_COPY.legacyListTitle:ORDER_TEMPLATE_COPY.planningTitle} werkzeug={viewPicker} />;

  if (state.kind === "loading") return <section data-testid="orders-v11">
    {pageHeading}
    <Zustand art="laedt" text="Aufträge werden geladen." />
  </section>;

  if (state.kind !== "data") return <section data-testid="orders-v11">
    {pageHeading}
    <Zustand art={state.kind === "error" ? "fehler" : "gesperrt"} text={state.message || failureMessage(state.kind)} />
  </section>;

  if (state.orders.length === 0) return <section data-testid="orders-v11">
    {pageHeading}
    <Zustand art="leer" text="Noch keine Aufträge." aktion={!initialView && canCreateOrder ? { text: "Neu erfassen", icon: "inbox", onClick: () => requestGlobalCreate("DIRECT_INTAKE") } : undefined} />
  </section>;

  const now = berlinDate(state.loadedAt);
  const monday = startOfWeek(now);
  const weekDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday);
    date.setUTCDate(monday.getUTCDate() + index);
    const dayOrders = dueOrdersFor(state.orders, date);
    return {
      datum: dateKey(date),
      label: new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(date),
      heute: dateKey(date) === dateKey(now),
      eintraege: dayOrders.map((order) => <Terminzeile key={order.id} zeit="·" art="bestätigt" auftragNr={order.orderNumber} kundeKurz={order.customerName ?? orderSubject(order)} meta={orderSubject(order)} onOeffnen={() => openOrder(order.id)} />),
    };
  });
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 12));
  const monthLength = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const monthDays = Array.from({ length: monthLength }, (_, index) => {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), index + 1, 12));
    const dayOrders = dueOrdersFor(state.orders, date);
    return {
      datum: dateKey(date),
      label: String(index + 1),
      heute: dateKey(date) === dateKey(now),
      eintraege: dayOrders.map((order) => <span key={order.id}>{order.orderNumber}</span>),
    };
  });

  return <section data-testid="orders-v11">
    {pageHeading}
    {view === "liste" ? <div className="kr-stapel">
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 260px" }}><SuchFeld wert={query} onWert={updateQuery} platzhalter={ORDER_TEMPLATE_COPY.searchPlaceholder} /></div>
        <Segment<OrderFilter>
          label={ORDER_TEMPLATE_COPY.orderFilter}
          optionen={[
            { wert: "alle", text: ORDER_TEMPLATE_COPY.all },
            { wert: "galvanik", text: ORDER_TEMPLATE_COPY.working },
            { wert: "angenommen", text: ORDER_TEMPLATE_COPY.accepted },
            { wert: "fertig", text: ORDER_TEMPLATE_COPY.finished },
          ]}
          wert={filter}
          onWert={setFilter}
        />
      </div>
      {orders.length ? <div className="kr-stapel" style={{ gap: 16 }}>{[...orders.reduce((groups,order)=>{const group=groups.get(order.customerId)??[];group.push(order);groups.set(order.customerId,group);return groups;},new Map<string,OrderListRow[]>())].map(([customerId,group])=><section key={customerId} className="kr-stapel"><h2 className="kr-sr">{group[0].customerName??'Kundenname fehlt'}</h2><Arbeitsliste layout="register" label={ORDER_TEMPLATE_COPY.ordersFor(group[0].customerName??'Kundenname fehlt')} eintraege={group.map(order=>orderModel(order,state.qualification,openOrder,hasPermission('perm_view_customers')?()=>openCustomer(order.customerId):undefined,hasPermission('perm_op_photos')?()=>openOrder(order.id,'photos'):undefined))}/></section>)}</div> : <Zustand art="leer" text={query ? `Kein Auftrag für „${query}“.` : "Keine Aufträge in dieser Auswahl."} aktion={canCreateOrder ? { text: "Neu erfassen", icon: "inbox", onClick: () => requestGlobalCreate("DIRECT_INTAKE") } : undefined} />}
    </div> : null}
    {view === "woche" ? <div className="kr-stapel"><section aria-label={ORDER_TEMPLATE_COPY.planningSuggestions}><h2>{ORDER_TEMPLATE_COPY.planningSuggestions}</h2>{[...state.orders.reduce((groups,order)=>{const key=order.surfaceRequested?.trim();if(!key)return groups;const group=groups.get(key)??[];group.push(order);groups.set(key,group);return groups;},new Map<string,OrderListRow[]>())].filter(([,group])=>group.length>1).map(([surface,group])=><Glasknopf key={surface} volleBreite ton="erfassung" text={ORDER_TEMPLATE_COPY.bundle(surface,group.length)} onClick={()=>{setFilter('galvanik');setQuery(surface);setView('liste');}}/>)}{state.orders.filter(order=>order.surfaceRequested).length<2?<p>{ORDER_TEMPLATE_COPY.emptySuggestion}</p>:null}</section><Terminuebersicht ansicht="woche" tage={weekDays} /></div> : null}
    {view === "monat" ? <div className="kr-stapel">
      <h2 style={{ margin: 0, fontSize: 13 }}>{new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" }).format(monthStart)}</h2>
      <Terminuebersicht ansicht="monat" tage={monthDays} versatz={(monthStart.getUTCDay() + 6) % 7} onTag={() => setView("woche")} />
    </div> : null}
  </section>;
}
