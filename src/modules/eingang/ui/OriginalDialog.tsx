"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import Image from 'next/image';
import {Button,Dialog,Fakten,Hinweis} from '@/ui/kr';
import type {IntakeCapture,IntakeCaptureResult} from '../captureContract';
import type {OriginalReadResult,OriginalConfirmResult} from '../originalContract';
import {INTAKE_CHANGED_EVENT} from '../messageContract';
import {ORIGINAL_VIEW_COPY} from '@/ui/eingangCopy';
import styles from './OriginalDialog.module.css';

type OriginalRequest={fileId:string;clientEventId:string;invoiceId?:string};
export type OriginalPorts={open:(input:OriginalRequest)=>Promise<OriginalReadResult>;confirm:(input:OriginalRequest)=>Promise<OriginalConfirmResult>;capture:(itemId:string)=>Promise<IntakeCaptureResult>;retry:(input:{fileId:string;clientEventId:string})=>Promise<IntakeCaptureResult>};
type Data=Extract<OriginalReadResult,{code:'OK'}>['original'];
export function OriginalDialog({fileId,invoiceId,ports,onClose,onAssign,onMessage}:{fileId:string;invoiceId?:string;ports:OriginalPorts;onClose:()=>void;onAssign:(itemId:string,move:boolean)=>string|null;onMessage:(s:string)=>void}){
 const [data,setData]=useState<Data|null>(null),[capture,setCapture]=useState<IntakeCapture|null>(null),[failure,setFailure]=useState<{message:string;blocked:boolean}|null>(null);
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[message,setMessage]=useState<string|null>(null);
 const working=useRef(false),openKey=useRef(crypto.randomUUID()),confirmKey=useRef(crypto.randomUUID()),retryKey=useRef(crypto.randomUUID());
 const request=useCallback((clientEventId:string):OriginalRequest=>
  invoiceId?{fileId,clientEventId,invoiceId}:{fileId,clientEventId},[fileId,invoiceId]);
 const load=useCallback(async()=>{
  setLoading(true);setFailure(null);
  try{const result=await ports.open(request(openKey.current));if(result.code!=='OK'){setFailure({message:result.message,blocked:result.code==='FILE_BLOCKED'});return;}
   setData(result.original);if(invoiceId||result.original.restricted||result.original.invoiceOnly){setCapture(null);return;}const read=await ports.capture(result.original.itemId);
   if(read.code!=='OK'){setFailure({message:read.message,blocked:false});return;}setCapture(read.capture);
  }catch(error){console.error('[ORIGINAL_DIALOG_READ_FAILED]',error);setFailure({message:'Original nicht ladbar · Fehlercode: ORIGINAL_DIALOG_READ_FAILED.',blocked:false});}
  finally{setLoading(false);}
 },[invoiceId,ports,request]);
 useEffect(()=>{const timer=setTimeout(()=>void load(),0);return()=>clearTimeout(timer);},[load]);
 useEffect(()=>{const changed=()=>void load();window.addEventListener(INTAKE_CHANGED_EVENT,changed);return()=>window.removeEventListener(INTAKE_CHANGED_EVENT,changed);},[load]);
 const confirm=async()=>{
  if(working.current||!data||data.restricted)return;working.current=true;setBusy(true);setMessage(null);
  try{const result=await ports.confirm(request(confirmKey.current));if(result.code!=='OK'){setMessage(result.message);return;}
   if(invoiceId||data.invoiceOnly){const read=await ports.open(request(openKey.current));if(read.code!=='OK'){setMessage(read.message);return;}setData(read.original);}
   else{const read=await ports.capture(data.itemId);if(read.code!=='OK'){setMessage(read.message);return;}setCapture(read.capture);}
   const text='Am Original geprüft · Vorschläge bestätigt';setMessage(text);onMessage(text);window.dispatchEvent(new Event(INTAKE_CHANGED_EVENT));
  }catch(error){console.error('[ORIGINAL_DIALOG_CONFIRM_FAILED]',error);setMessage('Prüfung nicht gespeichert · Fehlercode: ORIGINAL_DIALOG_CONFIRM_FAILED.');}
  finally{working.current=false;setBusy(false);}
 };
 const retry=async()=>{
  if(working.current||!data||data.restricted)return;working.current=true;setBusy(true);setMessage(null);
  try{const result=await ports.retry({fileId,clientEventId:retryKey.current});if(result.code!=='OK'){setMessage(result.message);return;}
   if(invoiceId)await load();else setCapture(result.capture);
   retryKey.current=crypto.randomUUID();setMessage('Wird erneut gelesen');}
  catch(error){console.error('[ORIGINAL_DIALOG_RETRY_FAILED]',error);setMessage('Erkennung nicht erreichbar · Fehlercode: ORIGINAL_DIALOG_RETRY_FAILED.');}
  finally{working.current=false;setBusy(false);}
 };
 const suggestions=data?.invoiceSuggestions??capture?.suggestions?.filter(s=>s.fileId===fileId&&s.status==='offen')??[];
 const recognizedText=invoiceId
  ?data?.invoicePages===null&&!data.invoiceOnly?data.recognizedText:null
  :capture?.files.find(file=>file.id===fileId)?.recognizedText;
 const note=capture?.text??null;
 const needsCheck=suggestions.some(s=>s.confidence==='unsicher'&&!s.verifiedAt);
 const assigned=Boolean(data?.customerId||data?.orderId);
 const openReference=(ziel:'kunde'|'auftrag',id:string)=>window.dispatchEvent(new CustomEvent('kreile:oeffne',{cancelable:true,detail:{ziel,arg:id}}));
 const title=data?`Original · ${data.name}`:'Original';
 return <div className={styles.scope}><Dialog titel={title} unterzeile="Originaldokument" groesse="schmal" dataSpecId="original" schliessenSpecId="original.schliessen" onSchliessen={onClose} fuss={<div className={styles.footer}>
  <Button text="Schließen" onClick={onClose}/>
  {data?.downloadUrl&&!failure?.blocked?<a className="kr-btn" data-spec-id="original.herunterladen" href={data.downloadUrl} download={data.name} target="_blank" rel="noreferrer">Herunterladen</a>:null}
  {data&&!data.restricted&&!data.invoiceOnly&&!failure?.blocked?<Button data-spec-id="original.erneut-lesen" icon="refresh" text="Erneut lesen" disabled={busy} onClick={()=>void retry()}/>:null}
  {needsCheck&&data&&!data.restricted?<Button data-spec-id="original.am-original-geprueft" text="Am Original geprüft" icon="check" art="erledigen" disabled={busy} onClick={()=>void confirm()}/>:null}
  {data&&!data.restricted&&!data.invoiceOnly&&!failure?.blocked?<Button data-spec-id={assigned?'original.umhaengen':'original.wem-gehoert'} art={assigned?'sekundaer':'erledigen'} text={assigned?'Umhängen':'Wem gehört das?'} onClick={()=>setMessage(onAssign(data.itemId,assigned))}/>:null}
 </div>}>
 <div className={styles.content}>
  {loading?<p role="status">Original wird geladen …</p>:null}
  {failure?<div data-spec-id={failure.blocked?'original.zustand.gesperrt':'original.zustand.fehler'}><Hinweis ton="warn">{failure.blocked?'Nicht geöffnet':'Original nicht ladbar'} · {failure.message}</Hinweis>{!failure.blocked?<Button text="Erneut" data-spec-id="original.erneut" onClick={()=>void load()}/>:null}</div>:null}
  {data?<><nav className={styles.links} aria-label={ORIGINAL_VIEW_COPY.targets}>
    {data.customerId?<button type="button" onClick={()=>openReference('kunde',data.customerId!)}>{ORIGINAL_VIEW_COPY.customer}</button>:null}
    {data.orderId?<button type="button" onClick={()=>openReference('auftrag',data.orderId!)}>{ORIGINAL_VIEW_COPY.order}</button>:null}
    <button type="button" onClick={()=>setMessage(onAssign(data.itemId,assigned))}>{ORIGINAL_VIEW_COPY.record}</button>
   </nav><article className={styles.document}><header><strong>{data.name}</strong><span>unverändert · {new Intl.NumberFormat('de-DE',{maximumFractionDigits:1}).format(data.bytes/1024)} KB</span></header>
    <div className={styles.page}>{data.restricted?<Hinweis>Mail · Inhalt nur fürs Büro</Hinweis>:data.url&&data.previewable?data.mime.startsWith('image/')?<Image src={data.url} alt={data.name} width={1200} height={900} unoptimized/>:<iframe title={data.name} src={data.url}/>:null}
     {!data.restricted&&note&&(!recognizedText||!recognizedText.startsWith(note))?<pre>{note}</pre>:null}
     {!data.restricted&&recognizedText?<pre>{recognizedText}</pre>:null}
    </div></article>
    <details className={styles.details}><summary>{ORIGINAL_VIEW_COPY.details}</summary><div className={styles.detailBody}>
     <section>{suggestions.length?suggestions.map(s=><div key={s.id}><b>{s.field}: {typeof s.value==='string'?s.value:JSON.stringify(s.value)}</b><p>{s.verifiedAt?'geprüft':s.confidence==='unsicher'?'bitte prüfen':s.confidence==='sicher'?'sicher':'Vorschlag'} · {s.source?JSON.stringify(s.source):'Fundstelle fehlt'}</p></div>):<p>{data.restricted?'Mail · Inhalt nur fürs Büro':'Keine Vorschläge'}</p>}
      </section>
     <Fakten zeilen={[{k:'Herkunft',v:data.name},{k:'Prüfsumme',v:'SHA-256 '+data.sha256},{k:'Zuordnung',v:data.orderId?'Auftrag '+data.orderId:data.invoiceId?'Rechnung '+data.invoiceId:data.customerId?'Kunde '+data.customerId:'nicht zugeordnet'}]}/>
    </div></details></>:null}
  {message?<div role="status"><Hinweis>{message}</Hinweis></div>:null}
 </div></Dialog></div>;
}
