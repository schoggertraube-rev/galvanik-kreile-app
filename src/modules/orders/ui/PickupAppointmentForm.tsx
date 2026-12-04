'use client';

import {useRef,useState} from 'react';
import {berlinCalendarDay,berlinUhrzeit} from '@/lib/domain/workingDays';
import {Button,Eingabe,Feld} from '@/ui/kr';
import {PICKUP_APPOINTMENT_COPY as copy} from '@/ui/situationCatalog';

type Channel='telefon'|'persoenlich'|'mail';
export type PickupValues={date:string;channel:Channel;startsAt?:string};

/** Resolve a Berlin wall time independently of the tablet's timezone. A clock
 * change can yield zero or two instants. Only the user can choose the latter. */
export function pickupInstants(day:string,time:string):string[]{
 const wall=Date.parse(day+'T'+time+':00Z');
 if(!Number.isFinite(wall))return [];
 return [2,1].map(offset=>new Date(wall-offset*3_600_000))
  .filter(value=>berlinCalendarDay(value)===day && berlinUhrzeit(value)===time)
  .map(value=>value.toISOString());
}

export function PickupAppointmentForm({current,save}:{current:PickupValues|null;save:(input:PickupValues)=>Promise<void>}){
 const [date,setDate]=useState(current?.date??'');
 const [time,setTime]=useState(current?.startsAt?berlinUhrzeit(new Date(current.startsAt)):'');
 const [choice,setChoice]=useState(current?.startsAt??'');
 const [channel,setChannel]=useState<Channel|''>(current?.channel??'');
 const [busy,setBusy]=useState(false);
 const sending=useRef(false);
 const instants=time?pickupInstants(date,time):[];
 const startsAt=instants.length===1?instants[0]:instants.find(value=>value===choice);
 return <details><summary>{current?copy.edit:copy.create}{current && copy.separator+current.date+(current.startsAt?copy.separator+berlinUhrzeit(new Date(current.startsAt)):'')}</summary>
  <form className="kr-stapel" onSubmit={async event=>{
   event.preventDefault();
   if(sending.current || !date || !channel || (time&&!startsAt))return;
   sending.current=true;
   setBusy(true);
   try{await save({date,channel,...(startsAt?{startsAt}:{})});}
   finally{sending.current=false;setBusy(false);}
  }}>
   <fieldset disabled={busy} className="kr-stapel">
    <Feld label={copy.date}><Eingabe type="date" required value={date} onChange={event=>{setDate(event.target.value);setChoice('');}}/></Feld>
    <Feld label={copy.time}><Eingabe type="time" value={time} onChange={event=>{setTime(event.target.value);setChoice('');}}/></Feld>
    {time&&date&&instants.length===0 && <p role="alert">{copy.missingWallTime}</p>}
    {instants.length===2 && <Feld label={copy.clockChange}><select required value={choice} onChange={event=>setChoice(event.target.value)}>
     <option value="">{copy.chooseTime}</option><option value={instants[0]}>{copy.summerTime}</option><option value={instants[1]}>{copy.winterTime}</option>
    </select></Feld>}
    <Feld label={copy.channel}><select required value={channel} onChange={event=>setChannel(event.target.value as Channel)}>
     <option value="">{copy.chooseChannel}</option><option value="telefon">{copy.phone}</option><option value="persoenlich">{copy.inPerson}</option><option value="mail">{copy.mail}</option>
    </select></Feld>
    <Button type="submit" text={copy.save} disabled={busy||!date||!channel||Boolean(time&&!startsAt)}/>
   </fieldset>
  </form></details>;
}
