"use client";

import { useEffect, useMemo, useState } from "react";
import {captureDeviceReadFence,retainDevicePortResponse,readDevicePortResponse} from '@/lib/offline/devicePortRead';
import {foldedIncludes,nameSearchAlternative} from '@/lib/domain/searchText';
import {SEARCH_NAME_MATCH_COPY} from '@/ui/situationCatalog';
import { fetchCustomersList } from "@/lib/offline/customersListClient";
import type { CustomersListRead } from "@/lib/server/customersListRead";
import {readDeviceFirst,subscribeServerReachability} from '@/lib/offline/serverReachability';
import { requestGlobalCreate } from "@/components/layout/GlobalCreateFlow";
import { usePermissions } from "@/lib/auth/PermissionsContext";
import { useOverlayStore } from "@/lib/overlayStore";
import type { CustomerListItem, CustomersViewState } from "@/modules/customers/public";
import {listOpenQuotesAction} from '@/app/actions/quotes.actions';
import {CUSTOMER_TEMPLATE_COPY} from '@/ui/customersCopy';
import {QUOTE_LIST_TEMPLATE_COPY} from '@/ui/quotesCopy';
import { Button, SeitenKopf, Segment, SuchFeld, Zustand } from "@/ui/kr";
import {Arbeitsliste,type FallzeileModel} from '@/ui/kr/design-final';

function matchesFilter(customer: CustomerListItem, query: string) {
  return foldedIncludes([customer.customerNumber, customer.name, customer.type, customer.city ?? "",customer.contactPerson??'',customer.email??'',...(customer.hints?.map(hint=>hint.text)??[])].join(" "),query);
}

const readOpenQuotes = () => listOpenQuotesAction();
type QuoteReadback = Extract<Awaited<ReturnType<typeof readOpenQuotes>>, { code: "OK" }>["quotes"][number];
type QuoteTemplateState='sent'|'accepted'|'promised'|'other';
function quoteTemplateState(quote:QuoteReadback):QuoteTemplateState{
  if(quote.lifecycle?.stage==='zugesagt')return 'accepted';
  if(quote.lifecycle?.stage==='versendet')return 'sent';
  if(quote.termStatus==='bestaetigt')return 'promised';
  return 'other';
}
function quoteTemplateStatus(quote:QuoteReadback){
  const state=quoteTemplateState(quote);
  if(state!=='other')return QUOTE_LIST_TEMPLATE_COPY.status[state];
  const stage=quote.lifecycle?.stage;
  return stage==='geaendert_seit_versand'?QUOTE_LIST_TEMPLATE_COPY.status.changed
    :stage==='umgewandelt'?QUOTE_LIST_TEMPLATE_COPY.status.converted
    :stage==='abgesagt'?QUOTE_LIST_TEMPLATE_COPY.status.declined
    :stage==='abgelaufen'?QUOTE_LIST_TEMPLATE_COPY.status.expired
    :QUOTE_LIST_TEMPLATE_COPY.status.draft;
}
function shortDate(value:string){return new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',timeZone:'Europe/Berlin'}).format(new Date(`${value}T12:00:00+01:00`));}

export function CustomersAppAdapter() {
  const openCustomer = useOverlayStore((state) => state.openCustomer);
  const openQuote = useOverlayStore((state) => state.openQuote);
  const { canAction, loading: permissionsLoading,offlineScope,offline24h } = usePermissions();
  const [state, setState] = useState<CustomersViewState>({ kind: "loading" });
  const [quotes,setQuotes]=useState<{kind:'loading'|'error'|'data';rows:QuoteReadback[]}>({kind:'loading',rows:[]});
  const [view,setView]=useState<'customers'|'quotes'>('customers');
  const [quoteFilter,setQuoteFilter]=useState<'all'|'sent'|'accepted'|'promised'>('all');
  const [query, setQuery] = useState("");

  useEffect(()=>{
    let active=true;
    void readOpenQuotes().then(result=>{
      if(!active)return;
      setQuotes(result.code==='OK'?{kind:'data',rows:result.quotes}:{kind:'error',rows:[]});
    }).catch(()=>{if(active)setQuotes({kind:'error',rows:[]});});
    return()=>{active=false;};
  },[]);

  useEffect(() => {
    let active = true;
    let loadRevision=0;
    const controller = new AbortController();
    const load = async () => {
      const revision=++loadRevision;
      setState({ kind: "loading" });
      try {
        const readDevice=async()=>{
          if(!offlineScope)throw Error('OFFLINE_CUSTOMER_SCOPE_REQUIRED');
          const read=await readDevicePortResponse(offlineScope,true,{port:'customers.list',objectId:'customers'});
          if(read.code!=='OK'||read.value.port!=='customers.list')throw Error('OFFLINE_CUSTOMER_LIST_SOURCE_INCOMPLETE');
          return read.value.response.result;
        };
        const showCustomers = (read: CustomersListRead) => {
          if (!active || revision !== loadRevision || !read.ok) return;
          setState({
            kind: "data",
            customers: read.data.map((customer) => ({
              id: customer.id,
              customerNumber: customer.customerNumber,
              name: customer.name,
              type: customer.type,
              city: customer.city ?? null,
              activeOrderCount: customer.activeOrderCount,
              activeQuoteCount:customer.activeQuoteCount,contactPerson:customer.contactPerson,email:customer.email,
              paymentPreference:customer.paymentPreference,invoiceTermDays:customer.invoiceTermDays,hints:customer.hints,complete:customer.complete,
            })),
          });
        };
        let fence: Awaited<ReturnType<typeof captureDeviceReadFence>> = null;
        const readOnline = async () => {
          if (offlineScope) fence = await captureDeviceReadFence(offlineScope, offline24h);
          return fetchCustomersList(controller.signal);
        };
        const { value: result, source } = await readDeviceFirst<CustomersListRead>(
          readOnline, readDevice, !!(offline24h&&offlineScope), showCustomers,
        );
        if(!active||revision!==loadRevision)return;
        if(source==='online'&&offline24h&&offlineScope&&result.serverReadAt&&result.cacheLoginScope&&(result.ok||result.error==='FORBIDDEN'||result.error==='UNAUTHORIZED'))await retainDevicePortResponse(offlineScope,true,{port:'customers.list',portVersion:1,objectId:'customers',serverReadAt:result.serverReadAt,sourceLoginScope:result.cacheLoginScope,response:{result:result.ok?{ok:true,data:result.data}:{ok:false,error:result.error,message:result.message},datenluecken:[]}},fence);
        if(!active||revision!==loadRevision)return;
        if (!result.ok) {
          setState(
            result.error === "UNAUTHORIZED" || result.error === "FORBIDDEN"
              ? { kind: "denied", message: "Kundenstamm ist für diese Sitzung nicht freigegeben." }
              : result.error === "CONFLICT"
                ? { kind: "conflict", message: "Kundenstand hat sich geändert. Bitte neu laden." }
                : { kind: "error", message: "Kundenstamm konnte nicht sicher geladen werden." },
          );
          return;
        }
        showCustomers(result);
      } catch(error) {
        if (controller.signal.aborted) return;
        console.error('[CUSTOMER_LIST_READ_FAILED]',error);
        if (active&&revision===loadRevision) setState({ kind: "error", message: "Kundenstamm konnte nicht sicher geladen werden." });
      }
    };
    void load();
    window.addEventListener("kreile-sync-customers", load);
    const unsubscribe=subscribeServerReachability(()=>void load());
    return () => {
      active = false;
      controller.abort();
      window.removeEventListener("kreile-sync-customers", load);
      unsubscribe();
    };
  }, [offline24h,offlineScope]);

  const canCreate = !permissionsLoading && canAction("createCustomer");
  const customers = useMemo(() => state.kind === "data"
    ? state.customers.filter((customer) => matchesFilter(customer, query)||nameSearchAlternative(customer.name,query)!==null)
    : [], [query, state]);
  const createAction = canCreate ? { text: "Kunde anlegen", icon: "plus" as const, onClick: () => requestGlobalCreate("CUSTOMER") } : undefined;
  const orderCount=state.kind==='data'?state.customers.reduce((sum,customer)=>sum+customer.activeOrderCount,0):0;
  const customerCount=state.kind==='data'?state.customers.length:0;
  const quoteCount=quotes.kind==='data'?quotes.rows.length:state.kind==='data'?state.customers.reduce((sum,customer)=>sum+(customer.activeQuoteCount??0),0):0;
  const register=<Segment<'orders'|'customers'|'quotes'> label={CUSTOMER_TEMPLATE_COPY.register} optionen={[
    {wert:'orders',text:CUSTOMER_TEMPLATE_COPY.orders(orderCount)},
    {wert:'customers',text:CUSTOMER_TEMPLATE_COPY.customers(customerCount)},
    {wert:'quotes',text:CUSTOMER_TEMPLATE_COPY.quotes(quoteCount)},
  ]} wert={view} onWert={next=>{if(next==='orders'){window.location.assign('/orders');return;}setView(next);setQuery('');}}/>;
  const heading=<><SeitenKopf titel={CUSTOMER_TEMPLATE_COPY.title}/>{register}</>;

  if (state.kind === "loading") return <section data-testid="customers-v11">
    {heading}
    <Zustand art="laedt" text="Kunden werden geladen." />
  </section>;

  if (state.kind !== "data") return <section data-testid="customers-v11">
    {heading}
    <Zustand art={state.kind === "error" ? "fehler" : "gesperrt"} text={state.message} />
  </section>;

  if (state.customers.length === 0 && view==='customers') return <section data-testid="customers-v11">
    {heading}
    <Zustand art="leer" text="Noch keine Kunden." aktion={createAction} />
  </section>;

  const customerRows:FallzeileModel[]=customers.map(customer=>{
    const alternative=!matchesFilter(customer,query)?nameSearchAlternative(customer.name,query):null;
    return {
    id:customer.id,
    groupLabel:customer.name,
    oeffnenLabel:customer.name,
    titel:customer.name,
    meta:<>{CUSTOMER_TEMPLATE_COPY.payment(customer.paymentPreference)??customer.city??undefined}</>,
    detail:[alternative?SEARCH_NAME_MATCH_COPY[alternative]:null,customer.hints?.map(hint=>hint.text).join(' · '),customer.city].filter(Boolean).join(' · ')||undefined,
    status:{text:CUSTOMER_TEMPLATE_COPY.inHouse(customer.activeOrderCount),ton:customer.hints?.some(hint=>hint.urgent)?'sperre':customer.activeOrderCount?'frist':'neutral'},
    onOeffnen:()=>openCustomer(customer.id),
    menue:{label:CUSTOMER_TEMPLATE_COPY.customerActions(customer.name),symbol:'…',onOeffnen:()=>openCustomer(customer.id)},
  }});
  const quoteCounts={all:quotes.rows.length,sent:quotes.rows.filter(quote=>quoteTemplateState(quote)==='sent').length,accepted:quotes.rows.filter(quote=>quoteTemplateState(quote)==='accepted').length,promised:quotes.rows.filter(quote=>quoteTemplateState(quote)==='promised').length};
  const filteredQuotes=quotes.rows.filter(quote=>foldedIncludes([quote.quoteNumber,quote.customerDisplayName,...quote.positions.flatMap(position=>[position.name,position.surfaceRequested])].join(' '),query)&&(quoteFilter==='all'||quoteTemplateState(quote)===quoteFilter));
  const quoteRows:FallzeileModel[]=filteredQuotes.map(quote=>{const state=quoteTemplateState(quote),title=[quote.customerDisplayName,quote.positions.map(position=>`${position.quantity} ${position.name}`).join(', ')].filter(Boolean).join(' · ');return({id:quote.quoteId,groupLabel:quote.quoteNumber,oeffnenLabel:quote.quoteNumber,
    titel:title,
    meta:`KV ${quote.quoteNumber} · ${quoteTemplateStatus(quote)}`,
    detail:state==='sent'?[QUOTE_LIST_TEMPLATE_COPY.waiting,quote.validUntil?QUOTE_LIST_TEMPLATE_COPY.validUntil(shortDate(quote.validUntil)):null].filter(Boolean).join(' · '):state==='accepted'?QUOTE_LIST_TEMPLATE_COPY.acceptance:quote.positions.map(position=>position.surfaceRequested).filter(Boolean).join(' · ')||undefined,
    zeit:(quote.totalNetCents/100).toLocaleString('de-DE',{style:'currency',currency:'EUR'}),
    status:{text:quoteTemplateStatus(quote),ton:state==='accepted'||state==='promised'?'fertig':state==='sent'?'offen':'neutral'},
    onOeffnen:()=>openQuote(quote.quoteId),
    menue:{label:`Aktionen für ${title}`,symbol:'…',onOeffnen:()=>openQuote(quote.quoteId)},
  })});

  return <section data-testid="customers-v11">
    {heading}
    <div className="kr-stapel">
      <SuchFeld wert={query} onWert={setQuery} platzhalter={CUSTOMER_TEMPLATE_COPY.search} />
      {view==='quotes'&&quotes.kind==='data'?<Segment<'all'|'sent'|'accepted'|'promised'> label={QUOTE_LIST_TEMPLATE_COPY.filter} optionen={[
        {wert:'all',text:QUOTE_LIST_TEMPLATE_COPY.all(quoteCounts.all)},
        {wert:'sent',text:QUOTE_LIST_TEMPLATE_COPY.sent(quoteCounts.sent)},
        {wert:'accepted',text:QUOTE_LIST_TEMPLATE_COPY.accepted(quoteCounts.accepted)},
        {wert:'promised',text:QUOTE_LIST_TEMPLATE_COPY.promised(quoteCounts.promised)},
      ]} wert={quoteFilter} onWert={setQuoteFilter}/>:null}
      {view==='customers'?(customerRows.length?<Arbeitsliste layout="register" label={CUSTOMER_TEMPLATE_COPY.customers(customerCount)} eintraege={customerRows}/>:<Zustand art="leer" text={`Kein Kunde für „${query}“.`} />):
        quotes.kind==='loading'?<Zustand art="laedt" text="KVs werden geladen."/>:quotes.kind==='error'?<Zustand art="fehler" text="KVs konnten nicht sicher geladen werden."/>:
        quoteRows.length
          ? <Arbeitsliste layout="register" label={CUSTOMER_TEMPLATE_COPY.quotes(quoteCount)} eintraege={quoteRows}/>
          : <Zustand art="leer" text={query?`Kein KV für „${query}“.`:'Keine offenen KVs.'}/>
      }
      {createAction?<Button icon={createAction.icon} text={createAction.text} onClick={createAction.onClick}/>:null}
    </div>
  </section>;
}
