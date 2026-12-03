'use client';
import {useEffect,useState} from 'react';
import {readDayCalendarSettingsAction,saveDayCalendarSettingsAction} from '@/app/actions/settings.actions';
import {Button,Eingabe,Feld} from '@/ui/kr';
import {DAY_CALENDAR_SETTINGS_COPY as copy} from '@/ui/situationCatalog';

export function DayCalendarSettings(){
 const [source,setSource]=useState<{calendarId:string|null;showTitles:boolean}|null>(null);
 const [calendarId,setId]=useState(''),[showTitles,setTitles]=useState(false);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [revision,reload]=useState(0);
 useEffect(()=>{
  let active=true;
  readDayCalendarSettingsAction().then(result=>{
   if(!active)return;
   if(result.code!=='OK'){setMessage(copy.unavailable);return;}
   setSource(result.source);setId(result.source.calendarId??'');setTitles(result.source.showTitles);setMessage('');
  }).catch(()=>{if(active)setMessage(copy.loadFailed);});
  return ()=>{active=false;};
 },[revision]);
 return <form className="kr-stapel" onSubmit={async event=>{
  event.preventDefault();if(!source||busy)return;
  const next={calendarId:calendarId.trim()||null,showTitles};
  setBusy(true);
  try{
   const result=await saveDayCalendarSettingsAction(source,next);
   if(result.code==='OK'){setSource(next);setMessage(copy.saved);}
   else setMessage(result.code==='CONFLICT'?copy.conflict:copy.saveFailed);
  }catch{setMessage(copy.confirmFailed);}
  finally{setBusy(false);}
 }}>
  <h3>{copy.title}</h3>
  <Feld label={copy.calendarId}><Eingabe maxLength={512} disabled={!source||busy} value={calendarId} onChange={e=>setId(e.target.value)}/></Feld>
  <label><input type="checkbox" disabled={!source||busy} checked={showTitles} onChange={e=>setTitles(e.target.checked)}/> {copy.showTitles}</label>
  <Button type="submit" text={copy.save} disabled={!source||busy}/>
  {message && <div role="status">{message} <Button text={copy.reload} disabled={busy} onClick={()=>reload(n=>n+1)}/></div>}
 </form>;
}
