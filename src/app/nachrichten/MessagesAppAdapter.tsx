'use client';
import {useCallback,useMemo,type ComponentProps} from 'react';
import {IntakeMessages,type IntakeMessagesPorts} from '@/modules/eingang/public';
import {usePermissions} from '@/lib/auth/PermissionsContext';
import {captureDeviceReadFence,retainDevicePortResponse} from '@/lib/offline/devicePortRead';
import {readCacheScopeMarker} from '@/lib/offline/cacheScopeMarker';
import {readPendingDeviceMessages} from '@/lib/offline/pendingStore';
import {readDeviceFirst} from '@/lib/offline/serverReachability';

type ReadList=NonNullable<ComponentProps<typeof IntakeMessages>['readList']>;
const text=(value:unknown)=>typeof value==='string'?value:null;

/** Keep the existing list and writers; retain only their U2 metadata projection. */
export function MessagesAppAdapter({ports,initialGroup}:{ports:IntakeMessagesPorts;initialGroup?:string}){
 const {offlineScope,offline24h,hasArea}=usePermissions();
 const enabled=!!offlineScope&&offline24h&&hasArea('mails');
 const online=useCallback(async(filter:Parameters<IntakeMessagesPorts['list']>[0],readFence:Awaited<ReturnType<typeof captureDeviceReadFence>>)=>{
  const result=await ports.list(filter);
  if(result.code==='OK'&&offline24h&&offlineScope){
   if(!result.serverReadAt||!result.cacheLoginScope)console.error('[OFFLINE_MESSAGE_U2_SOURCE_INCOMPLETE]');
   else for(const row of result.messages){
    if(row.nextActionRule)await retainDevicePortResponse(offlineScope,true,{port:'message.u2',portVersion:1,objectId:row.id,serverChangedAt:row.serverChangedAt??null,serverReadAt:result.serverReadAt,sourceLoginScope:result.cacheLoginScope,response:row.nextActionRule},readFence);
    else console.error('[OFFLINE_MESSAGE_U2_SOURCE_INCOMPLETE]');
   }
  }
  return result;
 },[ports,offlineScope,offline24h]);
 const wrapped=useMemo<IntakeMessagesPorts>(()=>({...ports,list:async filter=>{
  const fence=offlineScope?await captureDeviceReadFence(offlineScope,offline24h):null;
  return online(filter,fence);
 }}),[ports,online,offlineScope,offline24h]);
 const readList=useCallback<ReadList>(async(filter,showDevice)=>{
  const login=readCacheScopeMarker();
  const fence=offlineScope?captureDeviceReadFence(offlineScope,enabled):Promise.resolve(null);
  const device=async()=>{
   const current=await fence;
   if(!current)throw Error('OFFLINE_DEVICE_READ_STALE');
   const snapshot=await readPendingDeviceMessages(current.scope,current.loginScope,current.generation);
   const messages=snapshot.rows.flatMap(row=>{
    if(row.port!=='message.u2')return [];
    const fields=row.response.erstblick.find(field=>field.key==='nachrichten.inhalt')?.werte;
    if(!fields)return [];
    const at=text(fields.zeit);
    return [{id:row.objectId,sender:text(fields.absenderName)??text(fields.absenderAdresse),subject:text(fields.betreff),
     at:at&&Number.isFinite(Date.parse(at))?at:null,read:typeof fields.gelesen==='boolean'?fields.gelesen:null}];
   });
   return {code:'DEVICE' as const,messages,serverReadAt:snapshot.serverReadAt};
  };
  const result=await readDeviceFirst<Awaited<ReturnType<ReadList>>>(async()=>online(filter,await fence),device,enabled,read=>{
   if(read.code==='DEVICE'&&login===readCacheScopeMarker())showDevice(read);
  });
  if(result.value.code==='DEVICE'&&login!==readCacheScopeMarker())throw Error('OFFLINE_DEVICE_READ_STALE');
  return result.value;
 },[enabled,offlineScope,online]);
 return <IntakeMessages ports={wrapped} initialGroup={initialGroup} readList={enabled?readList:undefined}/>;
}
