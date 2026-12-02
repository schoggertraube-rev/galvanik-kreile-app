'use server';
import {resolveAuthorization} from '@/lib/server/authorization';
import {readLog,logClientDiagnostics,logTechnical,observeAction,subjectForAction} from '@/modules/logging/server-public';
import {readLoggingSettings} from '@/modules/fundament/server-public';
import {readIntakeCapture,readDomainIntakeOriginals} from '@/modules/eingang/server-public';
import type {LogFilter} from '@/modules/logging/public';
import {offlinePartition} from '@/lib/server/offlinePartition';
import {configurePageReadBudget,DEFAULT_PAGE_READ_SETTINGS,hasPageReadBudget,withPageReadBudget} from '@/db/readBudget';
import {leseObjektVerlauf,OBJEKT_VERLAUF_TYPEN} from '@/lib/server/objektVerlauf';
import {getCustomerSummaryAction} from '@/app/actions/customers.actions';
import {readQuoteAction} from '@/app/actions/quotes.actions';
import {leseVorgangsakte} from '@/lib/server/vorgangsakteRead';
import {readOfficeHomeModelAction,readPageReadSettingsAction} from '@/app/actions/orders.actions';
import {z} from 'zod';

const objektBezug = z.object({typ:z.enum(OBJEKT_VERLAUF_TYPEN),id:z.string().min(1).max(128)}).strict();

function objektLesestatus({code}:{code:string}) {
 return code==='OK'||code==='NOT_FOUND'||code==='FORBIDDEN'||code==='VALIDATION_ERROR' ? code : 'UNAVAILABLE' as const;
}

const objektLeser = {
 eingang:readIntakeCapture,
 kv:async (quoteId:string)=>objektLesestatus(await readQuoteAction({quoteId})),
 kunde:async (customerId:string)=>objektLesestatus(await getCustomerSummaryAction({customerId})),
};

function mitAktenLesefrist<T>(lesen:()=>Promise<T>):Promise<T>{
 const geerbt=hasPageReadBudget();
 return withPageReadBudget(async()=>{
  if(!geerbt){
   const einstellung=await readPageReadSettingsAction();
   if(einstellung.code==='OK')configurePageReadBudget(einstellung.settings.queryTimeoutMs);
  }
  return lesen();
 },DEFAULT_PAGE_READ_SETTINGS.queryTimeoutMs);
}

export async function leseObjektVerlaufAction(input: unknown) {
 return observeAction('leseObjektVerlaufAction',subjectForAction('leseObjektVerlaufAction',input),async()=>{
  const bezug=objektBezug.safeParse(input);
  if(!bezug.success)return {code:'VALIDATION_ERROR' as const};
  const auth=await resolveAuthorization();
  if(!auth.ok)return {code:'UNAUTHENTICATED' as const};
  try{return await mitAktenLesefrist(()=>leseObjektVerlauf(auth.data,bezug.data,objektLeser));}
  catch{return {code:'SOURCE_INCOMPLETE' as const};}
 },readLoggingSettings);
}

export async function leseVorgangsakteAction(input: unknown) {
 return observeAction('leseVorgangsakteAction',subjectForAction('leseVorgangsakteAction',input),async()=>{
  const bezug=objektBezug.safeParse(input);
  if(!bezug.success||bezug.data.typ!=='auftrag')return {code:'VALIDATION_ERROR' as const};
  const auth=await resolveAuthorization();
  if(!auth.ok)return {code:'UNAUTHENTICATED' as const};
  const {id}=bezug.data;
  try{return await mitAktenLesefrist(()=>leseVorgangsakte(auth.data,id,{
   verlauf:()=>leseObjektVerlauf(auth.data,bezug.data,objektLeser),
   originale:async()=>{const result=await readDomainIntakeOriginals('ORDER',id);return result.code==='OK'?{code:'OK',originale:result.originals}:{code:'SOURCE_INCOMPLETE'};},
   grund:async()=>{const tag=await readOfficeHomeModelAction();return 'dashboard'in tag?{code:'OK',grund:tag.dashboard.items.find(zeile=>zeile.field==='action'&&zeile.orderId===id)?.title??null}:{code:'SOURCE_INCOMPLETE'};},
  }));}catch{return {code:'SOURCE_INCOMPLETE' as const};}
 },readLoggingSettings);
}

type CaptureState={code:'OK';enabled:boolean;scope:string}|{code:'UNAUTHENTICATED'|'SOURCE_INCOMPLETE'|'UNAVAILABLE'};
type ProtocolRead=Awaited<ReturnType<typeof readLog>>|{code:'UNAUTHENTICATED'};
export async function getProtocolLogAction(filter:{capture:true}):Promise<CaptureState>;
export async function getProtocolLogAction(filter?:LogFilter):Promise<ProtocolRead>;
export async function getProtocolLogAction(filter:LogFilter|{capture:true}={}):Promise<ProtocolRead|CaptureState>{
 const auth=await resolveAuthorization();
 if(!auth.ok)return {code:'UNAUTHENTICATED' as const};
 // Transport metadata only, never the restricted protocol contents. Every batch
 // still verifies the current login; no second authority or public read route.
 if(filter&&typeof filter==='object'&&'capture'in filter){
  if(Object.keys(filter).length!==1||filter.capture!==true)return {code:'VALIDATION_ERROR' as const};
  try{const settings=await readLoggingSettings(auth.data);return settings?{code:'OK',enabled:settings.enabled,scope:offlinePartition(auth.data)}:{code:'SOURCE_INCOMPLETE'};}
  catch{return {code:'UNAVAILABLE'};}
 }
 return readLog(auth.data,filter,readLoggingSettings);
}

export async function recordProtocolClicksAction(input:unknown,scope?:string|null){
 // Explicitly unattributed capture is only counted, even if another login is
 // now present. It must never be assigned to that later login.
 if(scope===null)return logClientDiagnostics(null,input,readLoggingSettings);
 const auth=await resolveAuthorization();
 if(!auth.ok){await logTechnical(null,{type:'server_error',command:'recordProtocolClicksAction',subject:{type:'action',id:'recordProtocolClicksAction'},reason:'UNAUTHENTICATED'});return {code:'UNAUTHENTICATED' as const};}
 if(scope!==undefined&&scope!==offlinePartition(auth.data))return {code:'FORBIDDEN' as const};
 if(typeof scope!=='string'&&Array.isArray(input)&&input.some(row=>row&&typeof row==='object'&&(row.kind==='error'||row.kind==='missed')))return {code:'FORBIDDEN' as const};
 return logClientDiagnostics(auth.data,input,readLoggingSettings);
}
