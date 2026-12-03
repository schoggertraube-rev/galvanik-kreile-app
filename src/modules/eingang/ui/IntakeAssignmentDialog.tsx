'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Button,Dialog,Fakten,Hinweis} from '@/ui/kr';
import type {AssignmentCustomer,AssignmentLookupCustomer,AssignmentMode,AssignmentPorts,AssignmentView,NoBusinessInput} from '../assignmentContract';

export function IntakeAssignmentDialog({itemId,mode,sourceChannel,ports,onClose,onMessage}:{itemId:string;mode:AssignmentMode;sourceChannel?:string;ports:AssignmentPorts;onClose:()=>void;onMessage:(message:string)=>void}){
 const [view,setView]=useState<AssignmentView|null>(null),[state,setState]=useState<'daten'|'kundesuche'|'kein'|'doppelt'|'erfolg'|'schon'>(mode==='kein'?'kein':'daten'),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[query,setQuery]=useState(''),[hits,setHits]=useState<AssignmentLookupCustomer[]>([]),[searching,setSearching]=useState(false),[target,setTarget]=useState<AssignmentCustomer|null>(null),[retry,setRetry]=useState<(()=>void)|null>(null);
 const inFlight=useRef(false),keys=useRef(new Map<string,string>()),searchRequest=useRef(0),searchInput=useRef<HTMLInputElement>(null);
 const key=(kind:string)=>{if(!keys.current.has(kind))keys.current.set(kind,crypto.randomUUID());return keys.current.get(kind)!;};
 const load=useCallback(async(signal?:AbortSignal)=>{
  setLoading(true);setError(null);setRetry(null);
  try{
   const result=await ports.read({itemId,mode});
   if(signal?.aborted)return;
   if(result.code!=='OK'){setError(result.message);return;}
   setView(result.view);
   setState(mode==='kein'?'kein':mode!=='umhaengen'&&result.view.assignment!=='offen'?'schon':'daten');
  }catch(failure){
   console.error('[INTAKE_ASSIGNMENT_UI_READ_FAILED]',failure);
   if(!signal?.aborted){
    // Opening the mail dialog by mail ID conveys no source channel until the first read succeeds.
    const mailbox=sourceChannel==='mail'||sourceChannel==='weitergeleitet'||(sourceChannel===undefined&&mode==='normal');
    setError((mailbox?'Postfach nicht erreichbar':'Eingang konnte nicht geladen werden')+' · Code: INTAKE_ASSIGNMENT_UI_READ_FAILED.');
   }
  }finally{
   if(!signal?.aborted)setLoading(false);
  }
 },[ports,itemId,mode,sourceChannel]);
 useEffect(()=>{const controller=new AbortController(),timer=setTimeout(()=>void load(controller.signal),0);return()=>{clearTimeout(timer);controller.abort();};},[load]);
 useEffect(()=>{if(state==='kundesuche')searchInput.current?.focus();},[state]);
 useEffect(()=>{const request=++searchRequest.current;if(state!=='kundesuche'||query.trim().length<2)return;let active=true;const timer=setTimeout(async()=>{setSearching(true);try{const result=await ports.search(query.trim());if(!active||request!==searchRequest.current)return;if(result.code!=='OK'||!('customers' in result)){setError(result.message);return;}setHits(result.customers);}catch(failure){console.error('[INTAKE_ASSIGNMENT_SEARCH_FAILED]',failure);if(active)setError('Suche nicht verfügbar · Code: INTAKE_ASSIGNMENT_SEARCH_FAILED.');}finally{if(active)setSearching(false);}},180);return()=>{active=false;clearTimeout(timer);};},[query,state,ports]);
 const assign=async(customerId:string,confirmed:boolean)=>{
  if(!view||inFlight.current)return;inFlight.current=true;setBusy(true);setError(null);setRetry(null);
  const assignmentMode=mode==='umhaengen'?'move':confirmed?'confirm':'manual';
  try{const result=await ports.assign({itemId,version:view.version,customerId,mode:assignmentMode,clientEventId:key('assign:'+customerId+':'+assignmentMode)});
   if(result.code==='ALREADY_ASSIGNED'){setTarget(result.customer);setState('schon');return;}
   if(result.code!=='OK'){setError('Nicht gespeichert · alle Eingaben sind noch da · '+result.message);setRetry(()=>()=>void assign(customerId,confirmed));return;}
   setTarget(result.customer);setView({...view,customer:result.customer,version:result.version,assignment:confirmed?'bestaetigt':'hand'});
   setState('erfolg');
  }catch(failure){console.error('[INTAKE_ASSIGNMENT_UI_SAVE_FAILED]',failure);setError('Nicht gespeichert · alle Eingaben sind noch da · Code: INTAKE_ASSIGNMENT_UI_SAVE_FAILED.');setRetry(()=>()=>void assign(customerId,confirmed));}finally{inFlight.current=false;setBusy(false);}
 };
 const noBusiness=async(reason:NoBusinessInput['reason'],originalId?:string)=>{
  if(!view||inFlight.current)return;inFlight.current=true;setBusy(true);setError(null);setRetry(null);
  try{const result=await ports.noBusiness({itemId,version:view.version,reason,...(originalId?{originalId}:{}),clientEventId:key('kein:'+reason+':'+(originalId??''))});if(result.code!=='OK'){setError('Nicht gespeichert · alle Eingaben sind noch da · '+result.message);setRetry(()=>()=>void noBusiness(reason,originalId));return;}
   onMessage(reason==='info'?'Als Info vermerkt':reason==='doppelt'?'Als doppelt abgelegt · mit Verweis':'Kein Geschäftsvorgang · '+({werbung:'Werbung',privat:'privat',fehlzustellung:'Fehlzustellung'} as const)[reason]);onClose();
  }catch(failure){console.error('[INTAKE_NO_BUSINESS_UI_FAILED]',failure);setError('Nicht gespeichert · alle Eingaben sind noch da · Code: INTAKE_NO_BUSINESS_UI_FAILED.');setRetry(()=>()=>void noBusiness(reason,originalId));}finally{inFlight.current=false;setBusy(false);}
 };
 const area=(name:'eingang'|'kunden'|'auftraege'|'buchhaltung'|'mails'|'wartung')=>view?.areas.includes(name)===true,proposal=view?.proposals.length===1?view.proposals[0]:null,canAssign=area('kunden')||area('auftraege'),shownCustomer=target??view?.customer;
 const create=(supplier=false)=>{if(!view||busy)return;ports.openNewCustomer(view,supplier);onClose();};
 const capture=()=>{if(!view||busy)return;ports.openCapture({...view,customer:shownCustomer??proposal});onClose();};
 const next=()=>{if(!view)return;if(view.concerns.includes('kv_anfrage'))capture();else if(shownCustomer){ports.openConversation(shownCustomer.id);onClose();}else{setError('Weiterer Weg benötigt eine Zuordnung · Code: INTAKE_NEXT_CONTEXT_MISSING.');}};
 let footer;
 if(state==='erfolg')footer=<>{view?.usage==='offen'?<Button data-spec-id="mailein.weiter" art="primaer" text="Weiter" disabled={busy} onClick={next}/>:null}{shownCustomer&&area('kunden')?<Button data-spec-id="mailein.kundenkarte-oeffnen" text="Kundenkarte öffnen" onClick={()=>{ports.openCustomer(shownCustomer.id);onClose();}}/>:null}<Button data-spec-id="mailein.fertig" text="Fertig" onClick={onClose}/></>;
 else if(state==='schon')footer=<Button data-spec-id="mailein.fertig" text="Fertig" onClick={onClose}/>;
 else if(state==='kein'||state==='doppelt'||state==='kundesuche')footer=<Button data-spec-id="mailein.zurueck-daten" text="Zurück" disabled={busy} onClick={()=>{setState(state==='doppelt'?'kein':'daten');setError(null);}}/>;
 else if(view&&!loading)footer=<><Button data-spec-id="mailein.spaeter" art="leise" text={canAssign?'Später':'Später · fürs Büro'} disabled={busy} onClick={()=>{if(!canAssign)onMessage('Gespeichert · Büro ordnet zu');onClose();}}/>{area('mails')&&canAssign?<Button data-spec-id="mailein.nicht-zuordnen" art="leise" text="Kein Geschäftsvorgang" disabled={busy} onClick={()=>setState('kein')}/>:null}{canAssign&&mode!=='rein'&&mode!=='umhaengen'?<Button data-spec-id="mailein.neuer-eingang-aus-mail" art="primaer" icon="inbox" text="Auftrag oder KV erfassen" disabled={busy} onClick={capture}/>:null}</>;
 return <Dialog titel="Wem gehört das?" icon="mail" groesse="breit" schliessenSpecId="mailein.schliessen" onSchliessen={onClose} vorSchliessen={()=>!busy} fuss={footer}>
  <div data-spec-id="mailein" className="kr-stapel">{loading?<p role="status">Wird geladen …</p>:null}{error?<div role="alert" data-spec-id="mailein.zustand.fehler"><Hinweis ton="warn">{error}</Hinweis><Button data-spec-id="mailein.erneut" text="Erneut" disabled={busy} onClick={()=>retry?retry():void load()}/></div>:null}
   {view&&!loading?<>
    {state==='erfolg'?<div data-spec-id="mailein.zustand.erfolg"><Hinweis ton="ok">Abgelegt bei {shownCustomer?.name??'Kundenname fehlt'}</Hinweis></div>:state==='schon'?<div data-spec-id="mailein.zustand.schon_zugeordnet"><Hinweis>Mail ist schon zugeordnet · {shownCustomer?.name??'Zuordnung nicht freigegeben'}</Hinweis></div>:null}
    {state==='kein'?<section data-spec-id="mailein.zustand.kein" className="kr-stapel"><h3>Kein Geschäftsvorgang · Grund</h3>{area('mails')?<div className="kr-form">{([['werbung','Werbung / Spam'],['privat','Privat'],['falsch','Fehlzustellung'],['doppelt','Doppelt'],['info','Nur Info']] as const).map(([id,label])=><Button key={id} data-spec-id={'mailein.kein-'+id} text={label} disabled={busy} onClick={()=>id==='doppelt'?setState('doppelt'):void noBusiness(id==='falsch'?'fehlzustellung':id)}/>)}</div>:<Hinweis>Kein Geschäftsvorgang benötigt Mails.</Hinweis>}</section>
     :state==='doppelt'?<section className="kr-stapel"><h3>Doppelt · welches ist das Original?</h3>{view.duplicates.map(original=><Button key={original.id} data-spec-id="mailein.original-waehlen" text={(original.title??'Inhalt fehlt')+' · '+original.at} disabled={busy} onClick={()=>void noBusiness('doppelt',original.id)}/>)}{!view.duplicates.length?<p>Kein früherer Eingang gefunden</p>:null}</section>
     :<><Fakten zeilen={[{k:'Herkunft',v:`${view.channel} · ${view.senderName??view.senderAddress??'Absender fehlt'}${view.senderName&&view.senderAddress?' · '+view.senderAddress:''} · ${view.at}`},{k:'Inhalt',v:view.restricted?'Mail · Inhalt nur fürs Büro':view.subject??view.text??'Inhalt fehlt'},{k:'Originale',v:view.restricted?'Mail · Inhalt nur fürs Büro':view.files.length?view.files.map(file=>file.name).join(', '):'Keine Originaldatei'},...(proposal?[{k:'Vorschlag',v:proposal.name+(proposal.reason?' · '+proposal.reason:'')}]:[])]}/>
      {state!=='erfolg'&&state!=='schon'?<>{!proposal&&state!=='kundesuche'?<div data-spec-id="mailein.zustand.teilweise"><Hinweis>Kein eindeutiger Vorschlag · Absender unbekannt oder mehrere Kandidaten</Hinweis></div>:null}
       {state==='kundesuche'?<section data-spec-id="mailein.zustand.kundesuche"><p>Kunde wählen · die Wahl legt den Eingang beim Kunden ab</p><input ref={searchInput} data-spec-id="mailein.kunde-suche" className="kr-input" aria-label="Kunde oder Lieferant suchen" value={query} onChange={event=>{setQuery(event.target.value);setHits([]);}}/>{searching?<p role="status">Wird gesucht …</p>:null}{query.trim().length>=2?hits.map(hit=><Button key={hit.id} data-spec-id="mailein.kunde-waehlen" text={[hit.name,hit.city].filter(Boolean).join(' · ')} disabled={busy} onClick={()=>void assign(hit.id,false)}/>):null}</section>:null}
       {canAssign?<section><h3>Zuordnen zu</h3><div className="ev-g-knoepfe">{proposal&&area('kunden')?<Button data-spec-id="mailein.kunde-zuordnen" text="Kunde zuordnen" disabled={busy} onClick={()=>void assign(proposal.id,true)}/>:null}{area('kunden')?<Button data-spec-id="mailein.kunde-suchen" text="Kunde suchen" disabled={busy} onClick={()=>setState('kundesuche')}/>:null}{!proposal&&area('eingang')&&area('kunden')?<Button data-spec-id="mailein.neukunde-aus-absender" art="leise" text="Neukunde aus Absender" disabled={busy} onClick={()=>create()}/>:null}{!proposal&&area('eingang')&&area('kunden')?<Button data-spec-id="mailein.als-lieferant" art="leise" text="Als Lieferant anlegen" disabled={busy} onClick={()=>create(true)}/>:null}</div></section>:null}
      </>:null}
     </>}
   </>:null}
  </div>
 </Dialog>;
}
