
import {reportProtocolClientError} from '@/modules/logging/public';
import {revokePendingShells,readPendingEntries} from './pendingStore';

const manualShipmentPrefix='karte:versand-vorgang:';
const scopePattern=/^[a-f0-9]{64}$/;

export function manualShipmentStorageKey(orderId:string,scope:string|null):string|null{
 const state=document.documentElement.dataset;
 const loginScope=state.offlineLoginScope;
 if(state.authStatus!=='authenticated'||!scope||state.offlineScope!==scope||
  !scopePattern.test(scope)||!loginScope||!scopePattern.test(loginScope))return null;
 return manualShipmentPrefix+scope+':'+loginScope+':'+orderId;
}

export function clearManualShipmentStorage(scope:string|null=null,loginScope?:string):boolean{
 try{
  for(let index=sessionStorage.length-1;index>=0;index--){
   const key=sessionStorage.key(index);
   if(!key?.startsWith(manualShipmentPrefix))continue;
   const [storedScope,storedLogin]=key.slice(manualShipmentPrefix.length).split(':');
   const legacy=storedLogin===undefined;
   if(legacy||(!scope||storedScope===scope)&&(!loginScope||storedLogin===loginScope))sessionStorage.removeItem(key);
  }
  return true;
 }catch{
  return false;
 }
}

/** Private reading caches only. Public build assets and every queued original survive. */
export function privateReadCachePrefix(scope:string,loginScope?:string):string{
 if(!scopePattern.test(scope))throw Error('OFFLINE_PARTITION_REQUIRED');
 if(loginScope!==undefined&&!scopePattern.test(loginScope))throw Error('OFFLINE_LOGIN_SCOPE_REQUIRED');
 return loginScope===undefined?`kreile-private-${scope}-`:`kreile-private-${scope}-${loginScope}-`;
}
export async function deletePrivateReadCaches(scope:string,loginScope?:string):Promise<void>{
 const prefix=privateReadCachePrefix(scope,loginScope);
 if(typeof caches==='undefined')return;
 const names=await caches.keys();
 await Promise.all(names.filter(name=>name.startsWith(prefix)).map(async name=>{
  if(!await caches.delete(name)&&(await caches.keys()).includes(name))throw Error('OFFLINE_CACHE_DELETE_NOT_CONFIRMED');
 }));
}
export type LogoutReadState={cacheCleared:boolean;pendingCount:number|null};
/** Called after the real server logout. Local failure can never prevent logout. */
export async function clearLoggedOutReadState(scope:string|null,loginScope?:string):Promise<LogoutReadState>{
 const shipmentCleared=clearManualShipmentStorage(scope,loginScope);
 if(!scope){
  if(!shipmentCleared)reportProtocolClientError('OFFLINE_LOGOUT_CACHE_DELETE_FAILED');
  return {cacheCleared:shipmentCleared,pendingCount:null};
 }
 const results=await Promise.allSettled([
  revokePendingShells(scope,false,loginScope),deletePrivateReadCaches(scope,loginScope),readPendingEntries(scope),
 ]);
 const cacheCleared=shipmentCleared&&results[0].status==='fulfilled'&&results[1].status==='fulfilled';
 if(!cacheCleared)reportProtocolClientError('OFFLINE_LOGOUT_CACHE_DELETE_FAILED');
 if(results[2].status==='rejected')reportProtocolClientError('OFFLINE_LOGOUT_PENDING_READ_FAILED');
 return {cacheCleared,pendingCount:results[2].status==='fulfilled'?results[2].value.length:null};
}
