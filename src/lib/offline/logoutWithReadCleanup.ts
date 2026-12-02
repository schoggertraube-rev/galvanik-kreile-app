'use client';
import {reportProtocolClientError} from '@/modules/logging/public';

import {logout,type InactivityLogoutResult,type LogoutResult} from '@/app/actions/auth';
import {clearLoggedOutReadState} from './logoutReadState';
import {OFFLINE_LOGOUT_COPY} from '@/ui/situationCatalog';
import {endCacheScopePause,hasCacheScopeMarker,pauseCacheScopeMarker,resumeCacheScopeMarker} from './cacheScopeMarker';
import {syncOriginals} from './syncOriginals';
import {readServerReachability} from './serverReachability';
import {LOGOUT_RESPONSE_TIMEOUT_MS} from '@/lib/auth/sessionInactivity';

export const PENDING_QUOTE_KEY = 'path1.global-create.pending-quote';
export const PENDING_QUOTE_CONVERSION_KEY = 'path1.global-create.pending-quote-conversion';
type UnconfirmedLogout = {ok:false;code:'UNCONFIRMED'};
type ManualLogoutResult = LogoutResult | UnconfirmedLogout;
type ClientInactivityLogoutResult = InactivityLogoutResult | UnconfirmedLogout | {ok:false;code:'OFFLINE_ACTIVE';remainingMs:number};
type InactivityWait = {signal:AbortSignal;readOfflineTime?:()=>Promise<number|null>};

let notice='';
const listeners=new Set<()=>void>();
export const subscribeLogoutNotice=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};};
export const readLogoutNotice=()=>notice;

async function requestManualLogout(scope:string|null,currentScope:()=>string|null,sessionScope:string|undefined){
 if(!sessionScope||!/^[a-f0-9]{64}$/.test(sessionScope))return;
 let expired=false;
 let timer:ReturnType<typeof setTimeout>|undefined;
 const deadline=new Promise<undefined>(resolve=>{
  timer=setTimeout(()=>{expired=true;resolve(undefined);},LOGOUT_RESPONSE_TIMEOUT_MS);
 });
 const attempt=async()=>{
  if(scope&&readServerReachability())try{await syncOriginals(scope,currentScope,{flushDelayed:true,workshopOnly:true});}
  catch{reportProtocolClientError('OFFLINE_LOGOUT_FLUSH_FAILED');}
  if(!expired)return logout({sessionScope,manual:true});
 };
 try{return await Promise.race([attempt(),deadline]);}
 finally{clearTimeout(timer);}
}

/** The existing action ends the session first; local storage is never authority. */
export async function logoutWithReadCleanup(reason?:'manual'):Promise<ManualLogoutResult>;
export async function logoutWithReadCleanup(reason:'inactivity',sessionScope?:string,wait?:InactivityWait):Promise<ClientInactivityLogoutResult>;
export async function logoutWithReadCleanup(reason:'manual'|'inactivity'='manual',sessionScope?:string,wait?:InactivityWait){
 const readState=document.documentElement.dataset;
 const scope=readState.offlineScope??null;
 const previousLoginScope=readState.offlineLoginScope;
 const requestedScope=reason==='manual'?previousLoginScope:sessionScope;
 // PL11:25/13:29: finish delayed commands with the original session before
 // ending it. Unavailable network/storage must not consume originals or stop logout.
 if(reason==='inactivity'){
  // The expired session cannot send a command. The next valid login can resume its queue.
  readState.authStatus='error';
  delete readState.offlineScope;
  delete readState.offlineLoginScope;
 }
 try{
  if(reason==='inactivity'&&sessionScope)pauseCacheScopeMarker(sessionScope);
 }catch{reportProtocolClientError('OFFLINE_CACHE_MARKER_REVOKE_FAILED');}
 // Start the server action before touching potentially broken local storage.
 let result:InactivityLogoutResult|undefined;
 let failure:unknown;
 try{
  result=reason==='inactivity'?await logout({sessionScope}):await requestManualLogout(scope,()=>readState.offlineScope??null,requestedScope);
 }catch(error){failure=error;}
 if(reason==='manual'&&result?.ok!==true){
  notice='';
  for(const listener of listeners)listener();
  return {ok:false,code:'UNCONFIRMED'} as const;
 }
 if(wait?.signal.aborted)return {ok:false,code:'UNCONFIRMED'} as const;
 if((readState.offlineLoginScope&&readState.offlineLoginScope!==requestedScope)||
   (requestedScope&&hasCacheScopeMarker()&&!hasCacheScopeMarker(requestedScope))){
  return reason==='manual'?{ok:false,code:'UNCONFIRMED'} as const:{ok:false,code:'SESSION_CHANGED'} as const;
 }
 const restoreLogin=()=>{
  if(!sessionScope||readState.offlineLoginScope&&readState.offlineLoginScope!==sessionScope||!resumeCacheScopeMarker(sessionScope))return false;
  readState.authStatus='authenticated';
  if(scope)readState.offlineScope=scope;
  if(previousLoginScope)readState.offlineLoginScope=previousLoginScope;
  return true;
 };
 if(!result&&sessionScope&&previousLoginScope===sessionScope&&wait?.readOfflineTime&&!readServerReachability()){
  const remainingMs=await wait.readOfflineTime();
  if(wait.signal.aborted)return {ok:false,code:'UNCONFIRMED'} as const;
  if(!hasCacheScopeMarker(sessionScope))return {ok:false,code:'SESSION_CHANGED'} as const;
  if(remainingMs!==null&&!readServerReachability()&&restoreLogin())return {ok:false,code:'OFFLINE_ACTIVE',remainingMs} as const;
 }
 if(result&&!result.ok){
  if(result.code==='ACTIVE'){
   if(!sessionScope||result.inactivity.sessionScope!==sessionScope||!restoreLogin()){
    return {ok:false,code:'SESSION_CHANGED'};
   }
  }
  return result;
 }
 if(reason==='inactivity'&&sessionScope){
  try{endCacheScopePause(sessionScope);}catch{reportProtocolClientError('OFFLINE_CACHE_MARKER_REVOKE_FAILED');}
 }
 if(result?.ok){
  if(reason==='manual'&&requestedScope)try{endCacheScopePause(requestedScope);}catch{reportProtocolClientError('OFFLINE_CACHE_MARKER_REVOKE_FAILED');}
  try{
   sessionStorage.removeItem(PENDING_QUOTE_KEY);
   sessionStorage.removeItem(PENDING_QUOTE_CONVERSION_KEY);
  }catch{reportProtocolClientError('OFFLINE_CACHE_MARKER_REVOKE_FAILED');}
 }
 // A lost server response is not a confirmed logout. Still fence local reads
 // and retain originals; do not publish the successful-logout wording.
 readState.authStatus=result?'unauthenticated':'error';
 delete readState.offlineScope;
 delete readState.offlineLoginScope;
 let timer:ReturnType<typeof setTimeout>|undefined;
 const clearReads=reason==='manual'
  ?clearLoggedOutReadState(scope,requestedScope)
  :clearLoggedOutReadState(sessionScope&&previousLoginScope===sessionScope?scope:null,sessionScope);
 const cleanup=await Promise.race([
  clearReads,
  new Promise<{cacheCleared:false;pendingCount:null}>(resolve=>{timer=setTimeout(()=>{reportProtocolClientError('OFFLINE_LOGOUT_CLEANUP_TIMEOUT');resolve({cacheCleared:false,pendingCount:null});},1500);}),
 ]);
 if(timer)clearTimeout(timer);
 notice=result?[!cleanup.cacheCleared?OFFLINE_LOGOUT_COPY.cachePending:null,cleanup.pendingCount?OFFLINE_LOGOUT_COPY.pending(cleanup.pendingCount):null].filter(Boolean).join(' '):'';
 for(const listener of listeners)listener();
 if(!result)throw failure;
 return result;
}
