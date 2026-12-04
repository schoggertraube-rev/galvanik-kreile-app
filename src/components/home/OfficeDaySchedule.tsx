'use client';

import {useEffect,useState,type ReactNode} from 'react';
import type {projectOrderSchedule,readTodayCalendar,TodayOrderScheduleRow} from '@/lib/today/todayDashboardPolicy';
import {APP_SHELL_COPY,PAGE_READ_COPY,TODAY_PLAN_COPY} from '@/ui/situationCatalog';
import {Button,Hinweis} from '@/ui/kr';
import {Tagesband,type TagesbandTermin} from '@/ui/kr/design-final/Tagesband';

const periods=[{id:'today',label:TODAY_PLAN_COPY.today},{id:'week',label:TODAY_PLAN_COPY.week}];
const dateLabel=new Intl.DateTimeFormat('de-DE',{day:'numeric',month:'short',timeZone:'UTC'});
const weekday=new Intl.DateTimeFormat('de-DE',{weekday:'short',timeZone:'UTC'});
const clock=new Intl.DateTimeFormat('de-DE',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'});
const berlinDate=new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/Berlin'});
function clockHour(time:string) {
 const [hours,minutes]=time.split(':').map(Number);
 return hours+minutes/60;
}
const dayMs=86400000;

export function OfficeDaySchedule({calendar,schedule,orders,period,onPeriod,onOpen,onEdit,onReload,pending,deviceStand,outlook}:{
 calendar:ReturnType<typeof readTodayCalendar>;
 schedule:ReturnType<typeof projectOrderSchedule>;
 orders:readonly TodayOrderScheduleRow[];
 period:string;
 onPeriod:(period:string)=>void;
 onOpen:(orderId:string)=>void;
 deviceStand?:boolean;
 outlook?:ReactNode;
 pending:boolean;
 onReload:()=>void;
 onEdit:(opener:HTMLButtonElement)=>void;
}){
 const [now,setNow]=useState<number|null>(null);
 useEffect(()=>{
  if(deviceStand)return;
  const tick=()=>setNow(Date.now());
  tick();
  const timer=window.setInterval(tick,30_000);
  return ()=>window.clearInterval(timer);
 },[deviceStand]);
 const numberByVersion=new Map(orders.map(order=>[`${order.orderId}:${order.version}`,
  order.read.erstblick.find(field=>field.key==='auftrag.lage')?.werte.nummer]));
 const dates=schedule.sources.filter(source=>period==='today'?source.dueDate===calendar.today:
  source.dueDate>calendar.today&&source.dueDate<=calendar.throughDate);
 const datesInOrder=dates.sort((left,right)=>left.dueDate.localeCompare(right.dueDate)||(left.startsAt??'').localeCompare(right.startsAt??''));
 const firstDay=Date.parse(calendar.today+'T00:00:00Z');
 const week=Array.from({length:7},(_,index)=>({position:index/6,label:weekday.format(firstDay+(index+1)*dayMs)}));
 const instant=deviceStand ? Date.parse(calendar.readStartedAt) : now;
 const bandTime=instant!==null && Number.isFinite(instant) && berlinDate.format(instant)===calendar.today ? clock.format(instant) : '';
 const timed=datesInOrder.filter(source=>source.startsAt && Number.isFinite(Date.parse(source.startsAt)));
 const byId=new Map(timed.map(source=>[source.id,clock.format(Date.parse(source.startsAt!))]));
 const times=Array.from(byId.values(),clockHour);
 const start=Math.min(8,...times.map(Math.floor)),end=Math.max(16,...times.map(Math.ceil));
 const hours=Array.from({length:end-start+1},(_,index)=>({position:index/(end-start),label:String(start+index)}));
 const dayPosition=(clockHour(bandTime)-start)/(end-start);
 const next=period==='today' && bandTime && instant!==null ? timed.find(source=>Date.parse(source.startsAt!)>=instant) : undefined;
 const nextNumber=next && numberByVersion.get(`${next.id}:${next.version}`);
 const terms=datesInOrder.flatMap<TagesbandTermin>(source=>{
  const number=numberByVersion.get(`${source.id}:${source.version}`);
  const time=byId.get(source.id);
  return typeof number==='string'&&number.length>0?[{
   id:source.id,position:period==='week'?(Date.parse(source.dueDate+'T00:00:00Z')-firstDay-dayMs)/(6*dayMs):time?(clockHour(time)-start)/(end-start):undefined,
   vorZeitachse:period==='today'&&Boolean(source.appointmentEventId)&&!time,
   uhrzeit:period==='today'&&source.appointmentEventId?(time??TODAY_PLAN_COPY.pickupTimeOpen):dateLabel.format(new Date(source.dueDate+'T12:00:00Z')),
   titel:number,onOpen:()=>onOpen(source.id),
  }]:[];
 });
 const incomplete=schedule.code!=='OK'||terms.length!==dates.length;
 return <Tagesband titel={TODAY_PLAN_COPY.title} zeitraumName={TODAY_PLAN_COPY.period} zeitraeume={periods}
  zeitBandLabel={APP_SHELL_COPY.timeBand}
  kontext={next && typeof nextNumber==='string' && instant!==null
   ? TODAY_PLAN_COPY.nextPickup(Math.ceil((Date.parse(next.startsAt!)-instant)/60_000),nextNumber) : undefined}
  markenBedienbar={period==='today' && timed.length===1}
  aktuellerZeitraum={period} onZeitraum={onPeriod} termine={terms} skala={period==='week'?week:hours}
  jetzt={period==='today' && bandTime && dayPosition>=0 && dayPosition<=1 ? {
   position:dayPosition,label:deviceStand?TODAY_PLAN_COPY.asOf(bandTime):TODAY_PLAN_COPY.now(bandTime),
  } : undefined}
  bearbeitung={<Button art="leise" disabled={deviceStand} aria-busy={deviceStand || undefined} text={TODAY_PLAN_COPY.edit} onClick={event=>onEdit(event.currentTarget)}/>}
  leermeldung={!pending&&!incomplete?<p>{TODAY_PLAN_COPY.empty}</p>:null}
  belegung={<>{outlook}{pending?<p role="status">{TODAY_PLAN_COPY.loading}</p>:incomplete?<Hinweis ton="warn">
   {terms.length?TODAY_PLAN_COPY.partial:TODAY_PLAN_COPY.unavailable}
   {!deviceStand?<Button art="leise" text={PAGE_READ_COPY.reload} onClick={onReload}/>:null}
  </Hinweis>:null}</>}/>;
}
