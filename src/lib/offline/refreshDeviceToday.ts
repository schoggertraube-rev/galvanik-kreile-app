import {refreshDevicePortCohort,type CollectedDeviceReads,type DeviceReadFence} from './devicePortRead';
import {readPendingDeviceRead,type PendingDeviceRead} from './pendingStore';

type TodayDashboard=Extract<PendingDeviceRead,{port:'today.u3'}>['response'];
type OfficeHomeModel=Awaited<ReturnType<typeof import('@/lib/server/officeHomeRead').loadOfficeHome>>;
type Source=
 |{code:'OK';dashboard:TodayDashboard;serverReadAt:string;cacheLoginScope:string;etag?:string}
 |{code:'UNCHANGED';etag:string;serverReadAt:string}
 |{code:'FORBIDDEN'|'UNAUTHENTICATED'|'UNAVAILABLE'|'STALE'};
export type DeviceTodayRefreshPorts={read:(fence:DeviceReadFence)=>Promise<Source>;currentScope:()=>string|null};

export async function readTodayDeviceResponse(response:Response,etag?:string):Promise<Source>{
 if(response.status===304){
  const serverReadAt=response.headers.get('X-Kreile-Read-At');
  return etag&&etag===response.headers.get('ETag')&&serverReadAt&&Number.isFinite(Date.parse(serverReadAt))
   ?{code:'UNCHANGED',etag,serverReadAt}:{code:'UNAVAILABLE'};
 }
 if(response.status===401)return {code:'UNAUTHENTICATED'};
 if(response.status===403)return {code:'FORBIDDEN'};
 if(!response.ok)return {code:'UNAVAILABLE'};
 const {model}=await response.json() as {model?:OfficeHomeModel};
 if((model?.kind!=='data'&&model?.kind!=='empty')||!model.cacheLoginScope)return {code:'UNAVAILABLE'};
 const receivedEtag=response.headers.get('ETag');
 return {code:'OK',dashboard:model.dashboard,serverReadAt:model.projection.loadedAt,
  cacheLoginScope:model.cacheLoginScope,...(receivedEtag&&/^"[a-f0-9]{64}"$/.test(receivedEtag)?{etag:receivedEtag}:{})};
}

export async function fetchDeviceToday(fence:DeviceReadFence):Promise<Source>{
 const saved=await readPendingDeviceRead(fence.scope,fence.loginScope,fence.generation,{port:'today.u3',objectId:'today'});
 if(saved.code==='STALE')return {code:'STALE'};
 const etag=saved.code==='OK'&&saved.value.port==='today.u3'?saved.value.etag:undefined;
 const controller=new AbortController();
 const abort=()=>controller.abort();
 window.addEventListener('pagehide',abort,{once:true});
 try{
  const response=await fetch('/api/heute/modell?nur=veraltet',{credentials:'same-origin',cache:'no-store',signal:controller.signal,
   headers:{'X-Kreile-Login-Scope':fence.loginScope,...(etag?{'If-None-Match':etag}:{})}});
  return await readTodayDeviceResponse(response,etag);
 }finally{
  window.removeEventListener('pagehide',abort);
 }
}

export async function collectDeviceToday(fence:DeviceReadFence,ports:DeviceTodayRefreshPorts):Promise<CollectedDeviceReads>{
 const read=await ports.read(fence);
 if(ports.currentScope()!==fence.scope||read.code==='STALE')return {code:'STALE'};
 if(read.code==='UNCHANGED')return read;
 if(read.code!=='OK'||!read.cacheLoginScope||!Number.isFinite(Date.parse(read.serverReadAt)))return {code:'SOURCE_INCOMPLETE'};
 if(read.cacheLoginScope!==fence.loginScope)return {code:'STALE'};
 return {code:'COLLECTED',values:[{port:'today.u3',portVersion:1,objectId:'today',serverReadAt:read.serverReadAt,
  sourceLoginScope:read.cacheLoginScope,response:read.dashboard,...(read.etag?{etag:read.etag}:{})}],serverReadAt:read.serverReadAt};
}
export async function refreshDeviceToday(scope:string,enabled:boolean,ports:DeviceTodayRefreshPorts){return refreshDevicePortCohort(scope,enabled,'today.u3',ports.currentScope,fence=>collectDeviceToday(fence,ports));}
