'use client';

import type {projectOrderSchedule,readTodayCalendar,TodayOrderScheduleRow} from '@/lib/today/todayDashboardPolicy';
import {PAGE_READ_COPY,TODAY_PLAN_COPY} from '@/ui/situationCatalog';
import {Button,Hinweis} from '@/ui/kr';
import {Tagesband,type TagesbandTermin} from '@/ui/kr/design-final/Tagesband';

const periods=[{id:'today',label:TODAY_PLAN_COPY.today},{id:'week',label:TODAY_PLAN_COPY.week}];
const dateLabel=new Intl.DateTimeFormat('de-DE',{day:'numeric',month:'short',timeZone:'UTC'});

export function OfficeDaySchedule({calendar,schedule,orders,period,onPeriod,onOpen,onEdit,onReload,pending,deviceStand}:{
 calendar:ReturnType<typeof readTodayCalendar>;
 schedule:ReturnType<typeof projectOrderSchedule>;
 orders:readonly TodayOrderScheduleRow[];
 period:string;
 onPeriod:(period:string)=>void;
 onOpen:(orderId:string)=>void;
 deviceStand?:boolean;
 pending:boolean;
 onReload:()=>void;
 onEdit:(opener:HTMLButtonElement)=>void;
}){
 const numberByVersion=new Map(orders.map(order=>[`${order.orderId}:${order.version}`,
  order.read.erstblick.find(field=>field.key==='auftrag.lage')?.werte.nummer]));
 const dates=schedule.sources.filter(source=>period==='today'?source.dueDate===calendar.today:
  source.dueDate>calendar.today&&source.dueDate<=calendar.throughDate);
 const datesInOrder=dates.sort((left,right)=>left.dueDate.localeCompare(right.dueDate));
 const terms=datesInOrder.flatMap<TagesbandTermin>(source=>{
  const number=numberByVersion.get(`${source.id}:${source.version}`);
  return typeof number==='string'&&number.length>0?[{
   id:source.id,position:0,uhrzeit:dateLabel.format(new Date(source.dueDate+'T12:00:00Z')),
   titel:number,onOpen:()=>onOpen(source.id),
  }]:[];
 });
 const incomplete=schedule.code!=='OK'||terms.length!==dates.length;
 return <Tagesband titel={TODAY_PLAN_COPY.title} zeitraumName={TODAY_PLAN_COPY.period} zeitraeume={periods}
  aktuellerZeitraum={period} onZeitraum={onPeriod} termine={terms} skala={[]} zeigeZeitachse={false}
  bearbeitung={<Button art="leise" disabled={deviceStand} aria-busy={deviceStand || undefined} text={TODAY_PLAN_COPY.edit} onClick={event=>onEdit(event.currentTarget)}/>}
  leermeldung={!pending&&!incomplete?<p>{TODAY_PLAN_COPY.empty}</p>:null}
  belegung={pending?<p role="status">{TODAY_PLAN_COPY.loading}</p>:incomplete?<Hinweis ton="warn">
   {terms.length?TODAY_PLAN_COPY.partial:TODAY_PLAN_COPY.unavailable}
   {!deviceStand?<Button art="leise" text={PAGE_READ_COPY.reload} onClick={onReload}/>:null}
  </Hinweis>:null}/>;
}
