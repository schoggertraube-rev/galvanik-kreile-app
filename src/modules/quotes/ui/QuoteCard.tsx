'use client';
import {useCallback,useEffect,useRef,useState,type ComponentType} from 'react';
import {Dialog,Rueckfrage} from '@/ui/kr';
import {readServerReachability,subscribeServerReachability} from '@/lib/offline/serverReachability';
import type {ConvertQuoteInput,QuoteReadback,QuoteUiReadback,QuotePositionInput,ReadQuoteResult,UpdateQuoteInput,UpdateQuoteResult} from '../public';
import type {QuoteLifecycleInput} from '../server/quoteLifecycle';
import styles from './QuoteCard.module.css';
import {ACTOR_COPY,quoteCardSentence,quoteProgressPresentation,type QuoteProgressFacts,SITUATION_COPY,QUOTE_COPY_TEXT,QUOTE_CHANGE_COPY,QUOTE_REPLY_COPY,QUOTE_UNDO_COPY,QUOTE_RECOVERY_COPY,QUOTE_CYCLE_COPY,quoteReplyPresentation} from '@/ui/situationCatalog';

type Proposal={dateOnly?:boolean;before:QuoteReadback;after:{dueDate:string;positions:QuotePositionInput[];totalNetCents?:number;calculation:unknown};changes:string[];missing:string[];canApply:boolean;candidate:Omit<UpdateQuoteInput,'clientEventId'>|null};
type Failure={code:Exclude<ReadQuoteResult['code'],'OK'>|'UNAUTHENTICATED';message:string};
export type QuoteMailDraft={subject:string;body:string;onSubject:(value:string)=>void;onBody:(value:string)=>void;onSend:()=>void;busy:boolean};
type QuoteReply={source:{itemId:string;version:number;message:boolean};text:string|null;concerns:string[];files:Array<{id:string;name:string}>};
type CopySource={source:{number:string;version:number};positions:Array<{name:string;quantity:number;surfaceRequested:string|null}>;missing:string[]};
type CopyRequest={kind:'quote';id:string;customerId:string;expectedSourceVersion:number;clientEventId:string;dueDate:string};
type GoodsReturn={eventId:string;receiptId:string;quoteNumber:string;quantity:number;location:string;reason:string;actorName:string;returnedAt:string};
type UndoContext={ready:boolean;canUndo:boolean;reason:string|null;automaticSuppressed:boolean};
type QuoteCardRead={code:'OK';quote:QuoteUiReadback;canEdit:boolean;goodsReturns?:GoodsReturn[];undo?:UndoContext;canOperate?:boolean;canReceive?:boolean;reply?:QuoteReply;progress?:QuoteProgressFacts|null;progressError?:string;conversion?:{handoverMode:'pickup'|'shipping'|null;paymentMode:'vorkasse'|'abholung'|'rechnung'|null};source?:'device'};
export type QuoteCardPorts={
 returnGoods?:(input:{quoteId:string;receiptId:string;expectedVersion:number;expectedQuoteVersion:number;clientEventId:string;reason:string})=>Promise<Failure|{code:'OK'}>;
 clarify?:(input:{command:'clarify';quoteId:string;receiptId:string;expectedVersion:number;expectedQuoteVersion:number;clientEventId:string;reason:string})=>Promise<Failure|{code:'OK'}>;
 undo?:(input:{quoteId:string;expectedVersion:number;clientEventId:string;reason:string})=>Promise<Failure|{code:"OK";quote:QuoteUiReadback}>;
 copySource?:(input:{kind:'quote';id:string;customerId:string})=>Promise<Failure|{code:'OK';preparation:CopySource}>;
 duplicate?:(input:CopyRequest)=>Promise<Failure|{code:'OK';quote:QuoteReadback}>;
 send?:(input:{customerId:string;quoteId:string;clientRequestId:string;subject:string;body:string;confirmedResend?:true})=>Promise<{code:'OK'}|{code:'ERROR';message:string;unclear:boolean;resend?:{requestId:string;label:string};newPrepare?:{requestId:string}}>;
 read:(quoteId:string,showDevice?:(result:QuoteCardRead)=>void)=>Promise<Failure|QuoteCardRead>;
 convert?:(input:ConvertQuoteInput,telephone:{clientEventId:string;edition:number;evidence:string})=>Promise<Failure|{code:'OK';quote:QuoteUiReadback;orderReceipt:{orderId:string;orderNumber:string}}> ;
 startGalvanik?:(input:{orderId:string;expectedVersion:number;clientEventId:string})=>Promise<Failure|{code:'OK';replayed:boolean}>;
 change:(input:QuoteLifecycleInput)=>Promise<Failure|{code:'OK';quote:QuoteUiReadback}>;
 prepare:(input:{quoteId:string;text:string})=>Promise<Failure|{code:'OK';preparation:Proposal}>;
 update:(input:UpdateQuoteInput)=>Promise<UpdateQuoteResult|Failure>;
};
const euro=(cents:number)=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(cents/100);
const date=(value:string|null|undefined)=>value?new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin'}).format(new Date(value)):'Datum fehlt';

/** The one quote card reads its persisted aggregate; no prototype state enters the app. */
export function QuoteCard({quoteId,ports,onClose,onCustomer,onOrder,onGoods,MailView,onQuote,onOriginal,initialIntent}:{initialIntent?:'send';quoteId:string;ports:QuoteCardPorts;onClose:()=>void;onCustomer:(id:string)=>void;onOrder:(id:string)=>void;onGoods?:(id:string)=>void;MailView?:ComponentType<{draft:QuoteMailDraft;customerId:string}>;onQuote?:(id:string)=>void;onOriginal?:(itemId:string,fileId:string)=>void}){
 const[recovery,setRecovery]=useState<{kind:'extend'|'return';receiptId?:string;date:string;reason:string}|null>(null),[goodsReturns,setGoodsReturns]=useState<GoodsReturn[]>([]);
 const[clarification,setClarification]=useState<{id:string;reason:string}|null>(null);
 const[editionConfirm,setEditionConfirm]=useState(false);
 const[undo,setUndo]=useState<UndoContext|null>(null),[undoOpen,setUndoOpen]=useState(false),[undoReason,setUndoReason]=useState('');
 const[reply,setReply]=useState<QuoteReply|null>(null);
 const[progress,setProgress]=useState<QuoteProgressFacts|null>(null),[progressError,setProgressError]=useState<string|null>(null);
 const[canOperate,setCanOperate]=useState(false),[canReceive,setCanReceive]=useState(false);
 const[conversion,setConversion]=useState<{handoverMode:'pickup'|'shipping'|null;paymentMode:'vorkasse'|'abholung'|'rechnung'|null}|null>(null);
 const [canEdit,setCanEdit]=useState(false),[error,setError]=useState<string|null>(null),[message,setMessage]=useState<string|null>(null),[mode,setMode]=useState<'read'|'edit'|'reject'|'send'|'copy'>('read'),[text,setText]=useState(''),[proposal,setProposal]=useState<Proposal|null>(null),[busy,setBusy]=useState(false),[closePrompt,setClosePrompt]=useState(false);
 const [deviceRead,setDeviceRead]=useState<QuoteCardRead|null>(null);
 const [liveQuote,setQuote]=useState<QuoteUiReadback|null>(null);
 const quote=liveQuote??deviceRead?.quote??null;
 const currentNetCents=liveQuote?.totalNetCents??null;
 const readOnly=!liveQuote&&Boolean(deviceRead);
 const[copySource,setCopySource]=useState<CopySource|null>(null),[copyDate,setCopyDate]=useState(''),[copyUnclear,setCopyUnclear]=useState(false);
 const pendingCopy=useRef<CopyRequest|null>(null);
 const copyDateField=useRef<HTMLInputElement>(null);
 const[mailCaption,setMailCaption]=useState<string|null>(null);
 const[mailSubject,setMailSubject]=useState(''),[mailBody,setMailBody]=useState(''),[mailUnclear,setMailUnclear]=useState(false);
 const mailForm=useRef<HTMLDivElement>(null);
 const pendingMail=useRef<Parameters<NonNullable<QuoteCardPorts['send']>>[0]|null>(null);
 const closeIntent=useRef<'close'|'read'>('close');
 const initialIntentUsed=useRef(false);
 const working=useRef(false),keys=useRef(new Map<string,string>());
 const requestKey=(intent:string)=>{let key=keys.current.get(intent);if(!key){key=crypto.randomUUID();keys.current.set(intent,key);}return key;};
 const readSequence=useRef(0);
 const load=useCallback(async()=>{
  const sequence=++readSequence.current;
  const current=()=>sequence===readSequence.current;
  const showDevice=(saved:QuoteCardRead)=>{
   if(!current()||saved.quote.quoteId!==quoteId)return;
   setDeviceRead(saved);
   setError(null);
  };
  try{
   const result=await ports.read(quoteId,showDevice);
   if(!current())return;
   if(result.code!=='OK'){setDeviceRead(null);setError(result.message);return;}
   if(result.source==='device'){showDevice(result);return;}
   if(initialIntent==='send'&&!initialIntentUsed.current){
    initialIntentUsed.current=true;
    if(result.canEdit&&MailView&&ports.send){setMode('send');setMailSubject(SITUATION_COPY.quote.mailSubject(result.quote.quoteNumber));}
   }
   setDeviceRead(null);
   setQuote(result.quote);
   setGoodsReturns(result.goodsReturns??[]);
   setUndo(result.undo??null);
   setReply(result.reply??null);
   setProgress(result.progress??null);
   setProgressError(result.progressError??null);
   setCanEdit(result.canEdit);
   setCanOperate(result.canOperate??result.canEdit);
   setCanReceive(result.canReceive??result.canEdit);
   setConversion(result.conversion??null);
   setError(null);
  }catch(cause){
   if(!current())return;
   console.error('[QUOTE_CARD_READ_FAILED]',cause);
   setDeviceRead(null);
   setError('KV konnte nicht geladen werden · Erneut laden.');
  }
 },[ports,quoteId,MailView,initialIntent]);
 useEffect(()=>{
  let active=true;
  void Promise.resolve().then(()=>{if(active)void load();});
  return()=>{active=false;readSequence.current+=1;};
 },[load]);
 useEffect(()=>{
  if(!readOnly)return;
  let wasReachable=readServerReachability();
  return subscribeServerReachability(()=>{
   const reachable=readServerReachability();
   if(reachable&&!wasReachable)void load();
   wasReachable=reachable;
  });
 },[load,readOnly]);
 useEffect(()=>{const changed=()=>void load();window.addEventListener('kreile:intake-changed',changed);return()=>window.removeEventListener('kreile:intake-changed',changed);},[load]);
 const close=()=>{if(working.current)return;if(copyUnclear){setError(QUOTE_COPY_TEXT.unclear);return;}if(mailUnclear){setError('Sendeergebnis ungeklärt · mit derselben Kennung erneut senden.');return;}if(clarification?.reason.trim()||recovery?.reason.trim()||recovery?.date||undoReason.trim()||text.trim()||mailSubject.trim()||mailBody.trim()||copyDate){closeIntent.current='close';setClosePrompt(true);return;}onClose();};
 const run=async(work:()=>Promise<void>)=>{if(readOnly||working.current)return;working.current=true;setBusy(true);setError(null);try{await work();}catch(cause){console.error('[QUOTE_CARD_ACTION_FAILED]',cause);setError('Speicherergebnis unklar · alle Eingaben sind noch da. Erneut mit derselben Anfrage versuchen.');}finally{working.current=false;setBusy(false);}};
 const change=(action:'accept'|'reject'|'conditional')=>{if(!quote)return;const current=quote;
  if(reply&&(!reply.text?.trim()||reply.text.trim().length>4000)){setError(reply.text?.trim()?QUOTE_REPLY_COPY.tooLong:QUOTE_REPLY_COPY.missing);return;}
  if(action==='reject'&&!reply&&text.trim().length<3){setError('Grund der Absage wählen');return;}
  const identity={quoteId,expectedVersion:current.version,edition:current.lifecycle?.edition??1,clientEventId:requestKey(current.version+':'+action+':'+(reply?reply.source.itemId+':'+reply.source.version:text.trim())),...(reply?{source:reply.source}:{})};
  const goods=current.lifecycle?.goods?.filter(row=>!row.orderId)??[];
  if(action==='accept'&&goods.length&&!reply){
   if(!conversion?.handoverMode||!conversion.paymentMode||!ports.convert){onGoods?.(quoteId);return;}
   const handoverMode=conversion.handoverMode,paymentMode=conversion.paymentMode,convert=ports.convert;
   void run(async()=>{const result=await convert({quoteId,clientEventId:requestKey(current.version+':conversion'),expectedVersion:current.version,confirmedAward:true,confirmedOrderDueDate:current.dueDate,handoverMode,paymentMode,goodsReceiptId:goods[0].id},{clientEventId:identity.clientEventId,edition:identity.edition,evidence:'Am Telefon zugesagt · von der angemeldeten Person bestätigt'});if(result.code!=='OK'){setError(result.message);return;}setQuote(result.quote);setMessage('Aus '+current.quoteNumber+' ist Auftrag '+result.orderReceipt.orderNumber+' geworden');window.dispatchEvent(new Event('kreile:intake-changed'));});return;
  }
  void run(async()=>{const proof=reply?.text?.trim()??text.trim();const result=await ports.change(action==='accept'?{...identity,action,evidence:reply?proof:'Am Telefon zugesagt · von der angemeldeten Person bestätigt'}:action==='conditional'?{...identity,action,evidence:proof}:{...identity,action,reason:proof});if(result.code!=='OK'){setError(result.message);return;}setQuote(result.quote);setText('');setMode('read');setMessage(reply?action==='accept'?QUOTE_REPLY_COPY.accepted:action==='conditional'?QUOTE_REPLY_COPY.conditionalSaved:QUOTE_REPLY_COPY.rejected:action==='accept'?'Zusage gespeichert · Ware erwartet.':'Absage gespeichert.');if(reply)await load();window.dispatchEvent(new Event('kreile:intake-changed'));});
 };
 const reverse=()=>{if(!quote||!undo?.ready||!undo.canUndo||!ports.undo)return;if(undoReason.trim().length<3){setError(QUOTE_UNDO_COPY.missing);return;}const input={quoteId,expectedVersion:quote.version,clientEventId:requestKey('undo:'+quote.version+':'+undoReason.trim()),reason:undoReason.trim()};void run(async()=>{const result=await ports.undo!(input);if(result.code!=='OK'){setError(result.message);return;}setUndoOpen(false);setUndoReason('');setMessage(QUOTE_UNDO_COPY.saved);await load();window.dispatchEvent(new Event('kreile:intake-changed'));});};
 const recover=()=>{if(!recovery||!quote)return;if(recovery.reason.trim().length<3||recovery.kind==='extend'&&!recovery.date){setError(QUOTE_RECOVERY_COPY.missing);return;}const request={quoteId,expectedVersion:quote.version,edition:quote.lifecycle!.edition,clientEventId:requestKey('recover:'+quote.version+':'+JSON.stringify(recovery))};void run(async()=>{let result;if(recovery.kind==='extend')result=await ports.change({...request,action:'extend',validUntil:recovery.date,evidence:recovery.reason.trim()});else{const receipt=quote.lifecycle?.goods?.find(row=>row.id===recovery.receiptId);if(!receipt||!ports.returnGoods)return;result=await ports.returnGoods({quoteId,receiptId:receipt.id,expectedQuoteVersion:quote.version,expectedVersion:receipt.version,clientEventId:request.clientEventId,reason:recovery.reason.trim()});}if(result.code!=='OK'){setError(result.message);return;}setRecovery(null);await load();setMessage(recovery.kind==='extend'?QUOTE_RECOVERY_COPY.extended:QUOTE_RECOVERY_COPY.returned);window.dispatchEvent(new Event('kreile:intake-changed'));});};
 const clarify=()=>{if(!clarification||!quote||!ports.clarify)return;const receipt=quote.lifecycle?.goods?.find(row=>row.id===clarification.id);if(!receipt)return;if(clarification.reason.trim().length<3){setError(QUOTE_CYCLE_COPY.clarificationMissing);return;}const input={command:'clarify' as const,quoteId,receiptId:receipt.id,expectedVersion:receipt.version,expectedQuoteVersion:quote.version,clientEventId:requestKey('clarify:'+receipt.id+':'+receipt.version+':'+clarification.reason.trim()),reason:clarification.reason.trim()};void run(async()=>{const result=await ports.clarify!(input);if(result.code!=='OK'){setError(result.message);return;}setClarification(null);await load();setMessage(QUOTE_CYCLE_COPY.clarificationSaved);window.dispatchEvent(new Event('kreile:intake-changed'));});};
 const prepare=()=>void run(async()=>{const result=await ports.prepare({quoteId,text});if(result.code!=='OK'){setError(result.message);return;}setProposal(result.preparation);});
 const apply=(confirmed=false)=>{if(!proposal?.candidate)return;if(!confirmed&&!proposal.dateOnly&&quote?.lifecycle?.acceptedEdition===quote?.lifecycle?.edition){setEditionConfirm(true);return;}setEditionConfirm(false);const candidate={...proposal.candidate,...(reply?.concerns.includes('aenderung')?{source:reply.source}:{})};void run(async()=>{const result=await ports.update({...candidate,clientEventId:requestKey('update:'+JSON.stringify(candidate))});if(result.code!=='OK'){setError(result.message);return;}setQuote(result.quote);setText('');setProposal(null);setMode('read');setMessage(proposal.dateOnly&&result.quote.lifecycle?.edition===quote?.lifecycle?.edition?QUOTE_CHANGE_COPY.dateSaved(Boolean(result.quote.lifecycle&&result.quote.lifecycle.acceptedEdition===result.quote.lifecycle.edition)):result.quote.lifecycle?.edition!==quote?.lifecycle?.edition?QUOTE_CHANGE_COPY.editionSaved:QUOTE_CHANGE_COPY.draftSaved);if(candidate.source)await load();window.dispatchEvent(new Event('kreile:intake-changed'));});};
 const sendMail=()=>{if(!quote||!ports.send)return;if(!mailSubject.trim()||!mailBody.trim()){setError(SITUATION_COPY.quote.mailMissing);mailForm.current?.querySelector<HTMLElement>(!mailSubject.trim()?'input[name=subject]':'textarea')?.focus();return;}const input=pendingMail.current??{customerId:quote.customerId,quoteId,clientRequestId:crypto.randomUUID(),subject:mailSubject,body:mailBody};pendingMail.current=input;void run(async()=>{const result=await ports.send!(input);if(result.code!=='OK'){
 setError(result.message);setMailUnclear(result.unclear);setMailCaption(result.resend?.label??(result.newPrepare?SITUATION_COPY.quote.sendNow:null));
 if(result.resend)pendingMail.current={...input,clientRequestId:result.resend.requestId,confirmedResend:true};
 else if(result.newPrepare){const next={...input,clientRequestId:result.newPrepare.requestId};delete next.confirmedResend;pendingMail.current=next;}
 else if(!result.unclear)pendingMail.current=null;
 return;
 }pendingMail.current=null;setMailCaption(null);setMailUnclear(false);setMailBody('');setMailSubject('');setMode('read');await load();window.dispatchEvent(new Event('kreile:intake-changed'));});};
 const openCopy=()=>{if(!quote||!ports.copySource||copyUnclear)return;void run(async()=>{const result=await ports.copySource!({kind:'quote',id:quoteId,customerId:quote.customerId});if(result.code!=='OK'){setError(result.message);return;}setCopySource(result.preparation);setCopyDate('');setMode('copy');});};
 const duplicate=()=>{if(!quote||!copySource||!ports.duplicate||!onQuote)return;if(!/^\d{4}-\d{2}-\d{2}$/.test(copyDate)){setError(QUOTE_COPY_TEXT.missingDate);copyDateField.current?.focus();return;}if(copySource.missing.length){setError(copySource.missing.join(' · '));return;}const request=pendingCopy.current??{kind:'quote' as const,id:quoteId,customerId:quote.customerId,expectedSourceVersion:copySource.source.version,clientEventId:crypto.randomUUID(),dueDate:copyDate};pendingCopy.current=request;void run(async()=>{try{const result=await ports.duplicate!(request);if(result.code!=='OK'){setCopyUnclear(result.code==='UNAVAILABLE');if(result.code!=='UNAVAILABLE')pendingCopy.current=null;setError(result.message);return;}pendingCopy.current=null;setCopyUnclear(false);setCopyDate('');window.dispatchEvent(new Event('kreile:intake-changed'));onQuote(result.quote.quoteId);}catch(cause){setCopyUnclear(true);throw cause;}});};
 const controls=deviceRead&&!liveQuote?deviceRead:{canEdit,canOperate,canReceive,undo};
 const lifecycle=quote?.lifecycle,edition=lifecycle?.edition??1,accepted=lifecycle?.acceptedEdition===edition,sent=lifecycle?.sentEdition===edition,fixed=Boolean(lifecycle?.sentAt||lifecycle?.acceptedAt),blockedGoods=lifecycle?.goods?.find(goods=>!goods.orderId),who=quote?.customerDisplayName??'Kunde';
 const progressView=quote?quoteProgressPresentation({accepted,acceptedAt:lifecycle?.acceptedAt??null,sentChannel:lifecycle?.sentChannel??null,due:quote.dueDate,order:progress,goodsLocation:blockedGoods?.location??null}):null;
 const startGalvanik=()=>{if(!progress||!progressView?.ready||!ports.startGalvanik)return;const input={orderId:progress.orderId,expectedVersion:progress.version,clientEventId:requestKey('galvanik:'+progress.orderId+':'+progress.version)};void run(async()=>{const result=await ports.startGalvanik!(input);if(result.code!=='OK'){setError(result.message);return;}await load();window.dispatchEvent(new Event('kreile:intake-changed'));});};
 const replyView=reply&&!quote?.linkedOrderId&&!quote?.lifecycle?.declinedAt&&quote?.lifecycle?.stage!=='abgelaufen'?quoteReplyPresentation(reply.concerns,reply.text):null;
 const sentence=replyView?.sentence??(quote?quoteCardSentence({number:quote.quoteNumber,customer:who,linkedOrder:Boolean(quote.linkedOrderId),declined:lifecycle?.stage==='abgesagt',location:blockedGoods?.location,accepted,acceptedDate:lifecycle?.acceptedAt?date(lifecycle.acceptedAt):null,sent,sentDate:lifecycle?.sentAt?date(lifecycle.sentAt):null}):SITUATION_COPY.quote.loading);
 return <><div className={styles.card}><Dialog titel={quote?`${quote.quoteNumber} · ${who}`:'KV wird geladen …'} groesse="breit" onSchliessen={onClose} vorSchliessen={()=>{if(working.current)return false;if(copyUnclear){setError(QUOTE_COPY_TEXT.unclear);return false;}if(mailUnclear){setError('Sendeergebnis ungeklärt · mit derselben Kennung erneut senden.');return false;}if(clarification?.reason.trim()||recovery?.reason.trim()||recovery?.date||undoReason.trim()||text.trim()||mailSubject.trim()||mailBody.trim()||copyDate){closeIntent.current='close';setClosePrompt(true);return false;}return true;}} meldung={error?{ton:'fehler',text:error}:message?{ton:'erfolg',text:message}:null} fuss={<><button className={styles.button} onClick={close} disabled={busy}>{SITUATION_COPY.back}</button>{currentNetCents!==null?<a className={styles.button} href={`/api/documents/${encodeURIComponent(quoteId)}/quote-pdf`} target="_blank" rel="noreferrer">{SITUATION_COPY.print}</a>:null}</>}>
 {!quote?<><p role="status">{error?'KV nicht verfügbar.':'KV wird geladen …'}</p>{error?<button className={styles.button} onClick={()=>void load()}>{SITUATION_COPY.reload}</button>:null}</>:<>
 <div className={styles.say}><p><strong>{sentence}</strong> {accepted&&!quote.linkedOrderId&&!blockedGoods?SITUATION_COPY.quote.waitingForGoods:sent&&!accepted?SITUATION_COPY.quote.canRecordPhone:null}</p>{!quote.linkedOrderId&&progressView?<section aria-label={progressView.title}><ul className={styles.glance}>{progressView.rows.map((row,index)=><li key={index}><span aria-hidden="true">{row.done?'✓':'○'}</span> {row.text}</li>)}</ul></section>:null}<div className={styles.actions}>
 {quote.linkedOrderId?<button className={styles.primary} onClick={()=>onOrder(quote.linkedOrderId!)}>{SITUATION_COPY.quote.openOrder}</button>:null}
 {quote.linkedOrderId&&controls.undo?.ready&&controls.undo.canUndo&&ports.undo?<button className={styles.button} aria-busy={readOnly||undefined} disabled={readOnly||busy} onClick={()=>setUndoOpen(true)}>{QUOTE_UNDO_COPY.open}</button>:null}
 {controls.canEdit&&ports.copySource&&ports.duplicate&&onQuote?<button className={styles.button} aria-busy={readOnly||undefined} disabled={readOnly||busy||copyUnclear} onClick={openCopy}>{QUOTE_COPY_TEXT.open}</button>:null}
 {controls.canEdit&&MailView&&ports.send&&!quote.linkedOrderId?<button className={styles.button} aria-busy={readOnly||undefined} disabled={readOnly||busy||copyUnclear} onClick={()=>{setMode('send');if(!mailSubject)setMailSubject(SITUATION_COPY.quote.mailSubject(quote.quoteNumber));}}>{SITUATION_COPY.quote.send}</button>:null}
 {(controls.canReceive||controls.canOperate&&Boolean(lifecycle?.goods?.some(row=>!row.orderId)))&&onGoods&&!quote.linkedOrderId&&lifecycle?.stage!=='abgesagt'?<button className={styles.primary} aria-busy={readOnly||undefined} disabled={readOnly||busy||copyUnclear} onClick={()=>onGoods(quoteId)}>{SITUATION_COPY.quote.goods}</button>:null}
 {controls.canOperate&&!quote.linkedOrderId&&lifecycle?.stage!=='abgesagt'&&quote.validUntil?<button className={styles.button} aria-busy={readOnly||undefined} disabled={readOnly||busy} onClick={()=>setRecovery({kind:'extend',date:'',reason:''})}>{QUOTE_RECOVERY_COPY.extend}</button>:null}
 {controls.canOperate&&!quote.linkedOrderId&&lifecycle?.stage==='abgesagt'&&ports.returnGoods?lifecycle.goods?.filter(row=>!row.orderId).map(row=><button key={row.id} className={styles.primary} aria-busy={readOnly||undefined} disabled={readOnly||busy} onClick={()=>setRecovery({kind:'return',receiptId:row.id,date:'',reason:''})}>{QUOTE_RECOVERY_COPY.return(who,row.location)}</button>):null}
 {!reply&&controls.canOperate&&sent&&!accepted&&lifecycle?.stage!=='abgesagt'?<button className={styles.soft} aria-busy={readOnly||undefined} disabled={readOnly||busy||copyUnclear} onClick={()=>change('accept')}>{busy?SITUATION_COPY.pendingSave:SITUATION_COPY.quote.phone(who)}</button>:null}
 {controls.canEdit&&!quote.linkedOrderId&&lifecycle?.stage!=='abgesagt'?<><button className={styles.button} aria-busy={readOnly||undefined} disabled={readOnly||busy||copyUnclear} onClick={()=>{setMode('edit');setProposal(null);setText('');}}>{fixed?SITUATION_COPY.quote.edit(edition+1):SITUATION_COPY.quote.editDraft}</button><button className={styles.button} aria-busy={readOnly||undefined} disabled={readOnly||busy||copyUnclear} onClick={()=>{setMode('reject');setProposal(null);setText('');}}>{SITUATION_COPY.quote.reject(who)}</button></>:null}
 </div></div>
 {recovery?<section className={styles.edit}>{recovery.kind==='extend'?<label>{QUOTE_RECOVERY_COPY.until}<input type="date" value={recovery.date} disabled={busy} onChange={event=>setRecovery({...recovery,date:event.target.value})}/></label>:null}<label>{QUOTE_RECOVERY_COPY.reason}<textarea value={recovery.reason} disabled={busy} maxLength={2000} onChange={event=>setRecovery({...recovery,reason:event.target.value})}/></label><button className={styles.primary} disabled={busy} onClick={recover}>{busy?SITUATION_COPY.pendingSave:recovery.kind==='extend'?QUOTE_RECOVERY_COPY.extend:QUOTE_RECOVERY_COPY.returnConfirm}</button><button className={styles.button} disabled={busy} onClick={()=>setRecovery(null)}>{SITUATION_COPY.back}</button></section>:null}
 {goodsReturns.map(receipt=><section key={receipt.eventId} className={styles.history}><h3>{QUOTE_RECOVERY_COPY.receipt+' · '+receipt.quoteNumber}</h3><p>{QUOTE_RECOVERY_COPY.receiptLine(receipt.quantity,receipt.location,receipt.actorName,date(receipt.returnedAt))}</p><p>{receipt.reason}</p></section>)}
 {canOperate&&!quote.linkedOrderId?lifecycle?.goods?.filter(row=>!row.orderId).map(row=><section key={row.id} className={styles.progress}><p>{QUOTE_CYCLE_COPY.discrepancy(row.location,row.packagesReceived,row.packagesTotal,row.deviations??[])}</p>{!row.clearance&&(row.condition&&row.condition!=='unauffaellig'||Boolean(row.deviations?.length)||row.packagesReceived!==undefined&&row.packagesTotal!==undefined&&row.packagesReceived!==row.packagesTotal)&&ports.clarify?<button className={styles.button} disabled={busy} onClick={()=>setClarification({id:row.id,reason:''})}>{QUOTE_CYCLE_COPY.clarify}</button>:null}{row.clearance?<p>{row.clearance.reason}</p>:null}</section>):null}
 {clarification?<section className={styles.edit}><label>{QUOTE_CYCLE_COPY.clarificationReason}<textarea value={clarification.reason} maxLength={2000} disabled={busy} onChange={event=>setClarification({...clarification,reason:event.target.value})}/></label><button className={styles.primary} disabled={busy} onClick={clarify}>{QUOTE_CYCLE_COPY.clarify}</button><button className={styles.button} disabled={busy} onClick={()=>setClarification(null)}>{SITUATION_COPY.back}</button></section>:null}
 {undoOpen?<section className={styles.edit}><label>{QUOTE_UNDO_COPY.reason}<textarea value={undoReason} maxLength={4000} disabled={busy} onChange={event=>setUndoReason(event.target.value)}/></label><button className={styles.primary} disabled={busy} onClick={reverse}>{busy?SITUATION_COPY.pendingSave:QUOTE_UNDO_COPY.confirm}</button><button className={styles.button} disabled={busy} onClick={()=>setUndoOpen(false)}>{SITUATION_COPY.back}</button></section>:null}
 {reply?<section className={styles.progress} aria-label={QUOTE_REPLY_COPY.title}><h3>{QUOTE_REPLY_COPY.title}</h3><p>{reply.text??QUOTE_REPLY_COPY.missing}</p>{reply.files.map(file=><button key={file.id} className={styles.button} onClick={()=>onOriginal?.(reply.source.itemId,file.id)}>{file.name+' · '+QUOTE_REPLY_COPY.original}</button>)}{replyView&&(replyView.action==='accept'?canOperate:canEdit)?<button className={styles.primary} disabled={busy||copyUnclear} onClick={()=>{if(replyView.action==='amend'){setMode('edit');setText(reply.text??'');setProposal(null);}else change(replyView.action);}}>{busy?SITUATION_COPY.pendingSave:replyView.primary}</button>:null}<button className={styles.button} disabled={busy} onClick={()=>void load()}>{SITUATION_COPY.reload}</button></section>:null}
 {quote.linkedOrderId&&progressView?<section className={styles.progress} aria-label={progressView.title}><h3>{progressView.title}</h3><ul>{progressView.rows.map((row,index)=><li key={index}><span aria-hidden="true">{row.done?'✓':'→'}</span> {row.text}</li>)}</ul>{progressError?<p role="status">{progressError}</p>:null}{progressView.sentence?<p>{progressView.sentence}</p>:null}{progressView.action&&ports.startGalvanik?<button className={styles.primary} disabled={busy} onClick={startGalvanik}>{busy?SITUATION_COPY.pendingSave:progressView.action}</button>:null}</section>:null}
 {mode==='copy'&&copySource?<div className={styles.edit}><p>{QUOTE_COPY_TEXT.title}</p><h3>{QUOTE_COPY_TEXT.source(copySource.source.number)}</h3>{copySource.positions.map((row,index)=><p key={index}>{row.quantity+' × '+row.name+' · '+row.surfaceRequested}</p>)}{copySource.missing.map(value=><p role="status" key={value}>{value}</p>)}<label>{QUOTE_COPY_TEXT.date}<input ref={copyDateField} type="date" value={copyDate} disabled={busy||copyUnclear} onChange={event=>setCopyDate(event.target.value)}/></label><button className={styles.primary} disabled={busy} onClick={duplicate}>{busy?SITUATION_COPY.pendingSave:copyUnclear?QUOTE_COPY_TEXT.retry:!copyDate?QUOTE_COPY_TEXT.missingDate:QUOTE_COPY_TEXT.confirm}</button><button className={styles.button} disabled={busy||copyUnclear} onClick={()=>{if(copyDate){closeIntent.current='read';setClosePrompt(true);}else setMode('read');}}>{SITUATION_COPY.quote.backToCard}</button></div>:mode==='send'&&MailView?<div className={styles.edit} ref={mailForm}><MailView customerId={quote.customerId} draft={{subject:mailSubject,body:mailBody,onSubject:setMailSubject,onBody:setMailBody,onSend:sendMail,busy:busy||mailUnclear}}/><button className={styles.primary} disabled={busy} onClick={sendMail}>{busy?SITUATION_COPY.pendingSave:mailCaption??(mailUnclear?SITUATION_COPY.quote.mailRetry:!mailSubject.trim()||!mailBody.trim()?SITUATION_COPY.quote.mailMissing:SITUATION_COPY.quote.sendNow)}</button></div>:mode==='read'?<dl className={styles.facts}><dt>Kunde</dt><dd><button className={styles.link} onClick={()=>onCustomer(quote.customerId)}>{who}</button></dd><dt>Teile</dt><dd>{quote.positions.map(row=><div key={row.id}>{row.quantity} × {row.name} – {row.surfaceRequested}</div>)}</dd><dt>Arbeitszeit</dt><dd>{(lifecycle?.calculation?.hours??quote.plannedHours)?Number(lifecycle?.calculation?.hours??quote.plannedHours).toLocaleString('de-DE',{maximumFractionDigits:4})+' Std.':'fehlt'}</dd>{currentNetCents!==null?<><dt>Preis</dt><dd>{euro(currentNetCents)} netto</dd></>:null}<dt>Fertig</dt><dd>{date(quote.dueDate)}{lifecycle?.deliveryWeeks?` · ${lifecycle.deliveryWeeks} Wochen ab Zusage und Ware`:''}</dd><dt>Fassung</dt><dd>{edition}{sent?` · gesendet am ${date(lifecycle?.sentAt)}${lifecycle?.sentChannel==='druck'?' per Post':' per E-Mail'}`:''}</dd>{lifecycle?.specialRequests||quote.note?<><dt>Wünsche</dt><dd>{lifecycle?.specialRequests??quote.note}</dd></>:null}</dl>:<div className={styles.edit}>
 <label>{mode==='reject'?SITUATION_COPY.quote.rejectionReason:SITUATION_COPY.quote.changeQuestion}<textarea value={text} onChange={event=>{setText(event.target.value);setProposal(null);}} maxLength={mode==='reject'?4000:6000} disabled={busy}/></label>
 {mode==='reject'?<button className={styles.primary} disabled={busy} onClick={()=>change('reject')}>{busy?SITUATION_COPY.pendingSave:text.trim().length<3?SITUATION_COPY.quote.chooseRejection:SITUATION_COPY.quote.saveRejection}</button>:<><button className={styles.button} disabled={busy||!text.trim()} onClick={prepare}>{SITUATION_COPY.quote.showChange}</button>{proposal?<div>{accepted&&!proposal.dateOnly?<p role="status">{QUOTE_CYCLE_COPY.editionWarning(edition,edition+1,who)}</p>:null}<h3>{QUOTE_CHANGE_COPY.comparison}</h3>{proposal.before.dueDate!==proposal.after.dueDate?<p>{QUOTE_CHANGE_COPY.dateComparison(date(proposal.before.dueDate),date(proposal.after.dueDate))}</p>:null}{proposal.after.positions.map((row,index)=>proposal.before.positions[index]&&row.quantity!==proposal.before.positions[index].quantity?<p key={index}>{QUOTE_CHANGE_COPY.quantityComparison(row.name,proposal.before.positions[index].quantity,row.quantity)}</p>:null)}{typeof proposal.after.totalNetCents==='number'&&proposal.after.totalNetCents!==proposal.before.totalNetCents?<p>{QUOTE_CHANGE_COPY.priceComparison(euro(proposal.before.totalNetCents),euro(proposal.after.totalNetCents))}</p>:null}{proposal.changes.map(value=><p key={value}>{value}</p>)}{proposal.missing.map(value=><p role="status" key={value}>{value}</p>)}<button className={styles.primary} disabled={busy||!proposal.canApply} onClick={()=>apply()}>{busy?SITUATION_COPY.pendingSave:proposal.dateOnly?QUOTE_CHANGE_COPY.saveDate(accepted):SITUATION_COPY.quote.newEdition(fixed?edition+1:edition)}</button></div>:null}</>}
 <button className={styles.button} disabled={busy} onClick={()=>{if(recovery?.reason.trim()||recovery?.date||clarification?.reason.trim()||undoReason.trim()||text.trim()||mailSubject.trim()||mailBody.trim()||copyDate){closeIntent.current='read';setClosePrompt(true);}else setMode('read');}}>{SITUATION_COPY.quote.backToCard}</button>
 </div>}
 {quote.actorReadError?<p role="status">{quote.actorReadError}</p>:quote.actorTrace?<section className={styles.history} data-spec-id="kv.akteure">{quote.actorTrace.createdBy?<p>{ACTOR_COPY.created(quote.actorTrace.createdBy.name??ACTOR_COPY.unknownLogin,date(quote.actorTrace.createdBy.at))}</p>:<p>{ACTOR_COPY.missingCase}</p>}{quote.actorTrace.lastActor?<p>{ACTOR_COPY.last(quote.actorTrace.lastActor.mailSender?ACTOR_COPY.mail(quote.actorTrace.lastActor.mailSender):quote.actorTrace.lastActor.name??ACTOR_COPY.unknownLogin,ACTOR_COPY.action(quote.actorTrace.lastActor.action,'quote'))}</p>:null}</section>:null}
 <details className={styles.history}><summary>Verlauf und Anfrage</summary>{quote.linkedOrderId&&undo?.reason?<p>{QUOTE_UNDO_COPY.unavailable(undo.reason)}</p>:null}<p>Erstellt am {date(quote.createdAt)} · {quote.actorDisplayName}</p>{lifecycle?.sentAt?<p>Gesendet am {date(lifecycle.sentAt)}</p>:null}{lifecycle?.acceptanceEvidence?<p>{lifecycle.acceptedEdition!==edition&&lifecycle.acceptedEdition!==null?QUOTE_CYCLE_COPY.acceptanceInvalid(lifecycle.acceptedEdition)+' · ':null}{lifecycle.acceptanceEvidence}</p>:null}{lifecycle?.declineReason?<p>{lifecycle.declineReason}</p>:null}{quote.note?<pre>{quote.note}</pre>:null}</details>
 </>}
 </Dialog></div>{editionConfirm&&quote?<Dialog titel={QUOTE_CYCLE_COPY.editionWarning(edition,edition+1,who)} onSchliessen={()=>setEditionConfirm(false)} fuss={<><button className={styles.button} disabled={busy} onClick={()=>setEditionConfirm(false)}>{SITUATION_COPY.back}</button><button className={styles.primary} disabled={busy} onClick={()=>apply(true)}>{busy?SITUATION_COPY.pendingSave:QUOTE_CYCLE_COPY.editionConfirm}</button></>}><p>{QUOTE_CYCLE_COPY.editionWarning(edition,edition+1,who)}</p></Dialog>:null}{closePrompt?<Rueckfrage felder={['Eingaben am KV']} beschaeftigt={busy} onVerwerfen={()=>{setRecovery(null);setClarification(null);setUndoReason('');setUndoOpen(false);setText('');setCopyDate('');setMailBody('');setMailSubject('');setProposal(null);setClosePrompt(false);if(closeIntent.current==='close')onClose();else setMode('read');}} onWeiter={()=>setClosePrompt(false)}/>:null}</>;
}
