'use client';
import {FINANCIAL_ACCESS_COPY} from '@/ui/financialAccessCopy';
import {useCallback,useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Button,Dialog,Hinweis,KrApp,Toast,useKrGeraet} from '@/ui/kr';
import type {InvoicePageRange,InvoicePorts,InvoiceView} from '../invoiceContract';
import {IncomingInvoiceDialog} from './IncomingInvoiceDialog';

export function IncomingInvoiceDialogs({ports,allowed,onRefresh}:{ports:InvoicePorts;allowed:boolean;onRefresh:()=>void}){
 const [entry,setEntry]=useState<{key:string;view:InvoiceView}|null>(null),[loading,setLoading]=useState(false),[failure,setFailure]=useState<string|null>(null);
 const [message,setMessage]=useState<{text:string;taskId?:string}|null>(null),device=useKrGeraet(),generation=useRef(0);
 const open=useCallback(async(arg:string,fileId?:string,pages?:InvoicePageRange)=>{
  if(!allowed){setMessage({text:FINANCIAL_ACCESS_COPY.bookkeepingMissing});return false;}
  const id=arg.split('#',2)[0];if(!id)return false;const current=++generation.current;setLoading(true);setFailure(null);
  try{const result=await ports.read({id,...(fileId&&{fileId}),...(pages&&{pages})});if(current!==generation.current)return false;
   if(result.code!=='OK'){if(result.code==='FORBIDDEN'||fileId)setMessage({text:result.message});else setFailure(result.message);return false;}
   setEntry({key:crypto.randomUUID(),view:result.view});
   const saved=result.view.invoice;
   if(fileId&&saved?.file_id===fileId)ports.openOriginal(result.view.item.id,fileId,saved.id);
   else if(fileId&&!pages)ports.openOriginal(result.view.item.id,fileId);
   return true;
  }catch(error){console.error('[INVOICE_DIALOG_OPEN_FAILED]',error);if(current===generation.current){
   const text='Rechnung konnte nicht gelesen werden · Fehlercode: INVOICE_DIALOG_OPEN_FAILED.';
   if(fileId)setMessage({text});else setFailure(text);
  }return false;}
  finally{if(current===generation.current)setLoading(false);}
 },[allowed,ports]);
 useEffect(()=>{
  const handler=(event:Event)=>{const value=(event as CustomEvent<{ziel?:string;arg?:unknown}>).detail;if(value?.ziel==='rechnungein'&&typeof value.arg==='string'){event.preventDefault();void open(value.arg);}};
  const fromHash=()=>{const match=/^#rechnungein:(.+)$/u.exec(location.hash);if(match)void open(decodeURIComponent(match[1]));};
  window.addEventListener('kreile:oeffne',handler);window.addEventListener('hashchange',fromHash);const timer=setTimeout(fromHash,0);
  return()=>{clearTimeout(timer);window.removeEventListener('kreile:oeffne',handler);window.removeEventListener('hashchange',fromHash);};
 },[open]);
 const close=()=>{generation.current++;setEntry(null);setLoading(false);setFailure(null);if(location.hash.startsWith('#rechnungein:'))history.replaceState(history.state,'',location.pathname+location.search);};
 const notify=(text:string,taskId?:string)=>{setMessage({text,taskId});onRefresh();};
 return <>{message?<Toast text={message.text} aktion={message.taskId?{text:'Aufgabe ansehen',onClick:()=>ports.openTask(message.taskId!)}:undefined}/>:null}
  {(entry||loading||failure)&&typeof document!=='undefined'?createPortal(<KrApp geraet={device} portal>
   {entry?<IncomingInvoiceDialog key={entry.key} initial={entry.view} ports={ports} onClose={close} onMessage={notify}
    selectingOriginal={loading} onSelectOriginal={({fileId,pages,invoiceId})=>open(invoiceId??entry.view.item.id,fileId,pages)}/>:<Dialog titel="Rechnung prüfen" onSchliessen={close} fuss={<Button text="Schließen" onClick={close}/>}>
    {loading?<p role="status">Rechnung wird geladen …</p>:<Hinweis ton="warn">{failure}</Hinweis>}</Dialog>}
  </KrApp>,document.body):null}</>;
}
