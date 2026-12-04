'use client';
import {useEffect,useState} from 'react';
import type {readTodayOutlookAction} from '@/app/actions/today.actions';
import {Button} from '@/ui/kr';
import {TODAY_OUTLOOK_COPY as copy} from '@/ui/situationCatalog';

const stamp=new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',weekday:'short',hour:'2-digit',minute:'2-digit'});
type Read=Awaited<ReturnType<typeof readTodayOutlookAction>>;
export function OfficeOutlookBusy({period}:{period:'today'|'week'}){
 const [result,setResult]=useState<Read|null>(null),[revision,reload]=useState(0);
 useEffect(()=>{
  let active=true;
  import('@/app/actions/today.actions').then(actions=>actions.readTodayOutlookAction(period)).then(value=>{if(active)setResult(value);})
   .catch(()=>{if(active)setResult({code:'UNAVAILABLE',message:copy.loadFailed});});
  return ()=>{active=false;};
 },[period,revision]);
 if(result?.code==='FORBIDDEN')return null;
 return <div aria-label={copy.aria}><strong>{copy.title}</strong>
  {!result ? <p role="status">{copy.loading}</p> :
   result.code==='UNCONFIGURED' ? <p>{copy.unconfigured}</p> :
   result.code!=='OK' ? <p role="status">{copy.unavailable} <Button art="leise" text={copy.reload} onClick={()=>reload(n=>n+1)}/></p> :
   !result.data.length ? <p>{copy.empty}</p> :
   <ul>{result.data.map((slot,index)=><li key={index}><time dateTime={slot.start}>{stamp.format(new Date(slot.start))}</time>
    {copy.rangeSeparator}<time dateTime={slot.end}>{stamp.format(new Date(slot.end))}</time>{slot.title && copy.separator+slot.title}</li>)}</ul>}
 </div>;
}
