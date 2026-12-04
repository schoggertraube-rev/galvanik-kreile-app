"use client";
import {createPortal} from "react-dom";
import {useEffect,useState,type ComponentProps} from 'react';
import {useOverlayStore} from "@/lib/overlayStore";
import {KrApp,useKrGeraet,Button,Dialog,Hinweis} from "@/ui/kr";
import dynamic from 'next/dynamic';
import {importWithRetry} from '@/lib/client/deferredDialogEvents';
import {getInvoiceSummariesAction,getInvoiceTruthAction} from '@/app/actions/invoices.actions';
import {DIALOG_LOAD_COPY,INVOICE_TEMPLATE_COPY,PAGE_READ_COPY} from '@/ui/situationCatalog';
import styles from './EntityOverlayStack.module.css';
function EntityLoadFailure(){return <Hinweis ton="warn">{DIALOG_LOAD_COPY.unavailable}<Button text={DIALOG_LOAD_COPY.reload} onClick={()=>location.reload()}/></Hinweis>;}
const OrderCardAppAdapter=dynamic<ComponentProps<typeof import('@/app/orders/OrderCardAppAdapter').OrderCardAppAdapter>>(()=>importWithRetry(()=>import('@/app/orders/OrderCardAppAdapter')).then(module=>module.OrderCardAppAdapter,()=>EntityLoadFailure),{ssr:false,loading:()=> <p role="status">{PAGE_READ_COPY.loading}</p>});
const QuoteCardAppAdapter=dynamic<ComponentProps<typeof import('@/app/quotes/QuoteCardAppAdapter').QuoteCardAppAdapter>>(()=>importWithRetry(()=>import('@/app/quotes/QuoteCardAppAdapter')).then(module=>module.QuoteCardAppAdapter,()=>EntityLoadFailure),{ssr:false,loading:()=> <p role="status">{PAGE_READ_COPY.loading}</p>});
const CustomerCardAppAdapter=dynamic<ComponentProps<typeof import('@/app/customers/CustomerCardAppAdapter').CustomerCardAppAdapter>>(()=>importWithRetry(()=>import('@/app/customers/CustomerCardAppAdapter')).then(module=>module.CustomerCardAppAdapter,()=>EntityLoadFailure),{ssr:false,loading:()=> <p role="status">{PAGE_READ_COPY.loading}</p>});

export function EntityOverlayStack(){
 const device=useKrGeraet();
 const stack=useOverlayStore(state=>state.stack);
 const pop=useOverlayStore(state=>state.pop);
 const openOrder=useOverlayStore(state=>state.openOrder);
 const openCustomer=useOverlayStore(state=>state.openCustomer);
 const top=stack.at(-1);
 if(!top||(top.type!=="order"&&top.type!=="customer"&&top.type!=="quote"&&top.type!=="invoice")||typeof document==="undefined")return null;
 const card=top.type==="invoice"?<InvoiceOriginal invoiceId={top.id} onClose={pop} onOpenCustomer={openCustomer} onOpenOrder={openOrder}/>:top.type==="quote"?<QuoteCardAppAdapter key={top.id} quoteId={top.id} onOpenCustomer={openCustomer} onOpenOrder={openOrder} onClose={pop}/>:top.type==="order"?<OrderCardAppAdapter key={top.id} orderId={top.id} initialFocus={top.focus} initialItemId={top.itemId} onOpenCustomer={openCustomer} onClose={pop}/>:<CustomerCardAppAdapter key={top.id} customerId={top.id} takeover={top.prefill} onOpenOrder={openOrder} onClose={pop}/>;
 // One existing stack, mounted above the invoking dialog; its state stays underneath.
 return createPortal(<KrApp geraet={device} portal>{card}</KrApp>,document.body,`${top.type}:${top.id}:${stack.length}`);
}

type InvoiceTruth=Extract<Awaited<ReturnType<typeof getInvoiceTruthAction>>,{code:'OK'}>['data'][number];
type InvoiceSummary=Extract<Awaited<ReturnType<typeof getInvoiceSummariesAction>>,{code:'OK'}>['data'][number];
type InvoiceState={kind:'loading'}|{kind:'error'}|{kind:'data';truth:InvoiceTruth;summary:InvoiceSummary|null};
const euro=(cents:number)=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(cents/100);
const invoiceDate=(value:string)=>new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin'}).format(new Date(value));

function InvoiceOriginal({invoiceId,onClose,onOpenCustomer,onOpenOrder}:{invoiceId:string;onClose:()=>void;onOpenCustomer:(id:string)=>void;onOpenOrder:(id:string)=>void}){
 const[state,setState]=useState<InvoiceState>({kind:'loading'});
 const original=`/api/invoices/${encodeURIComponent(invoiceId)}/pdf?kind=original&disposition=inline`;
 useEffect(()=>{let active=true;void Promise.all([getInvoiceTruthAction(),getInvoiceSummariesAction()]).then(([truth,summaries])=>{
  if(!active)return;
  if(truth.code!=='OK'||summaries.code!=='OK'){setState({kind:'error'});return;}
  const row=truth.data.find(item=>item.invoiceId===invoiceId);
  if(!row){setState({kind:'error'});return;}
  setState({kind:'data',truth:row,summary:summaries.data.find(item=>item.invoiceId===invoiceId)??null});
 }).catch(()=>{if(active)setState({kind:'error'});});return()=>{active=false;};},[invoiceId]);
 if(state.kind!=='data')return <Dialog titel="Rechnung" icon="file" groesse="breit" onSchliessen={onClose}><p role={state.kind==='error'?'alert':'status'}>{state.kind==='error'?INVOICE_TEMPLATE_COPY.unavailable:INVOICE_TEMPLATE_COPY.loading}</p></Dialog>;
 const{truth,summary}=state,customer=truth.customerName??summary?.customerName??null;
 const payment=truth.status==='cancelled'?INVOICE_TEMPLATE_COPY.payment.cancelled:truth.paymentStatus==='offen'?INVOICE_TEMPLATE_COPY.payment.open:truth.paymentStatus==='teilbezahlt'?INVOICE_TEMPLATE_COPY.payment.partial:truth.paymentStatus==='bezahlt'?INVOICE_TEMPLATE_COPY.payment.paid:null;
 return <Dialog titel={INVOICE_TEMPLATE_COPY.title(truth.invoiceNumber)} icon="file" groesse="breit" onSchliessen={onClose}>
  <div className={styles.invoice}>
   <header className={styles.invoiceHead}><p>{[customer,summary?.orderNumber].filter(Boolean).join(' · ')}</p><nav aria-label={INVOICE_TEMPLATE_COPY.title(truth.invoiceNumber)}>{customer?<button type="button" onClick={()=>onOpenCustomer(truth.customerId)}>{customer}</button>:null}{truth.orderId&&summary?.orderNumber?<button type="button" onClick={()=>onOpenOrder(truth.orderId!)}>{summary.orderNumber}</button>:null}{truth.orderId?<button type="button" onClick={()=>onOpenOrder(truth.orderId!)}>{INVOICE_TEMPLATE_COPY.caseFile}</button>:null}</nav></header>
   <section className={styles.invoiceMeta}><h3>{[INVOICE_TEMPLATE_COPY.invoiceDate(invoiceDate(truth.issuedAt)),summary?.serviceDate?INVOICE_TEMPLATE_COPY.serviceDate(invoiceDate(summary.serviceDate)):null].filter(Boolean).join(' · ')}</h3>{customer?<p>{customer}</p>:<p data-source-empty="kunde"/>}{summary?.orderNumber?<p>{INVOICE_TEMPLATE_COPY.order(summary.orderNumber)}</p>:<p data-source-empty="auftrag-kv"/>}</section>
   <section className={styles.invoicePositions}><h3>{INVOICE_TEMPLATE_COPY.positions}</h3><div data-source-empty="positionen"/><strong>{INVOICE_TEMPLATE_COPY.totals(euro(truth.netAmountCents),euro(truth.vatAmountCents),euro(truth.grossAmountCents))}</strong></section>
   {payment?<span className={styles.invoiceStatus} data-status={truth.paymentStatus??truth.status}>{payment}</span>:<span data-source-empty="zahlstatus"/>}
   <a className={styles.invoiceOriginal} href={original} target="_blank" rel="noreferrer">{INVOICE_TEMPLATE_COPY.original(truth.invoiceNumber)}</a>
  </div>
 </Dialog>;
}
