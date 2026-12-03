"use client";

import { useState } from "react";
import { formatEuro } from "@/lib/domain/formatEuro";
import { Button, Dialog, Hinweis, Zustand } from "@/ui/kr";
import { GlasDialog } from "@/ui/kr/design-final";
import { ORDER_CARD_TEMPLATE_COPY as COPY } from "@/ui/ordersCopy";
import styles from "./OrderTemplateTools.module.css";

export type OrderTemplateToolsModel = {
  identity: { customerName: string; orderNumber: string; title: string };
  imageCount: number;
  workTime: null | {
    todayMinutes: number;
    totalMinutes: number;
    plannedMinutes: number | null;
    stepMinutes: number;
    quickMinutes: readonly number[];
    maxMinutes: number;
  };
  extraWork: null | {
    totalCents: number | null;
    hourlyRateCents: number | null;
    stepMinutes: number | null;
    marginCents: number | null;
    stopCents: number | null;
  };
  quote: null | { id: string; number: string; totalNetCents: number };
};

export type OrderRecordModel = {
  heading: string;
  subtitle: string;
  number: string;
  summary: string;
  references: Array<{ id: string; kind: string; title: string; detail: string; target: { type: string; id: string } }>;
  history: Array<{ id: string; at: string; actor: string; text: string; reason: string | null }>;
  missingSources: string[];
};
export type OrderRecordRead = () => Promise<{code:"OK";data:OrderRecordModel}|{code:"ERROR"}>;
export type OrderWorkTimeBook = (minutes: number) => Promise<{ok:true}|{ok:false;message:string}>;

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return `${hours}:${String(minutes % 60).padStart(2, "0")} h`;
}

export function OrderTemplateTools({
  model,
  onOpenCustomer,
  onOpenPhotos,
  onOpenDocuments,
  onOpenQuote,
  readRecord,
  onBookWorkTime,
}: {
  model: OrderTemplateToolsModel | null;
  onOpenCustomer: () => void;
  onOpenPhotos?: () => void;
  onOpenDocuments?: () => void;
  onOpenQuote?: () => void;
  readRecord?: OrderRecordRead;
  onBookWorkTime?: OrderWorkTimeBook;
}) {
  const [open, setOpen] = useState<"work-time" | "extra-work" | "record" | null>(null);
  const [record, setRecord] = useState<{kind:"idle"|"loading"}|{kind:"data";data:OrderRecordModel}|{kind:"error"}>({kind:"idle"});
  const [workMinutes,setWorkMinutes]=useState(0);
  const [workBusy,setWorkBusy]=useState(false);
  const [workError,setWorkError]=useState<string|null>(null);
  const openWorkTime=()=>{
    const minutes=model?.workTime?.quickMinutes[0]??model?.workTime?.stepMinutes??0;
    setWorkMinutes(minutes);setWorkError(null);setOpen("work-time");
  };
  const bookWorkTime=async()=>{
    if(!onBookWorkTime||workBusy)return;
    setWorkBusy(true);setWorkError(null);
    const result=await onBookWorkTime(workMinutes);
    setWorkBusy(false);
    if(result.ok)setOpen(null);else setWorkError(result.message);
  };
  const openRecord=()=>{
    setOpen("record");
    if(!readRecord){setRecord({kind:"idle"});return;}
    setRecord({kind:"loading"});
    void readRecord().then(result=>setRecord(result.code==="OK"?{kind:"data",data:result.data}:{kind:"error"}));
  };
  const openReference=(target:{type:string;id:string})=>{
    if(target.type==="auftrag"){setOpen(null);return;}
    if(target.type==="foto"||target.type==="ORDER_STATION_ATTACHMENT"||target.type==="ORDER_INTAKE_ATTACHMENT"){setOpen(null);onOpenPhotos?.();return;}
    window.dispatchEvent(new CustomEvent("kreile:oeffne",{cancelable:true,detail:{ziel:target.type,arg:target.id}}));
  };
  return <>
    <section className={styles.aside} aria-label={COPY.tabs.overview}>
      <div className={styles.images}>
        <p>{COPY.images} · {model?.imageCount ?? 0}</p>
        <button type="button" onClick={onOpenPhotos} disabled={!onOpenPhotos}>{COPY.photo}</button>
      </div>
      <button type="button" className={styles.metric} onClick={openWorkTime}>
        <small>{COPY.workTimeToday}</small>
        <b>{model?.workTime ? duration(model.workTime.todayMinutes) : "—"}</b>
      </button>
      <button type="button" className={styles.metric} onClick={() => setOpen("extra-work")}>
        <small>{COPY.extraWork}</small>
        <b>{model?.extraWork?.totalCents == null ? "—" : formatEuro(model.extraWork.totalCents)}</b>
      </button>
      <nav className={styles.links} aria-label={COPY.toCase}>
        <button type="button" onClick={onOpenCustomer}>{COPY.customer}</button>
        <button type="button" onClick={onOpenDocuments} disabled={!onOpenDocuments}>{COPY.paper}</button>
        <button type="button" onClick={onOpenQuote} disabled={!onOpenQuote}>{COPY.quote}</button>
        <button type="button" onClick={openRecord}>{COPY.record}</button>
      </nav>
    </section>
    <GlasDialog offen={open==="work-time"} titel={COPY.workTimeTitle}
      beschreibung={model?COPY.workTimeFor(model.identity.customerName,model.identity.title):undefined}
      ansicht="blatt" groesse="kompakt" schliessenText={COPY.close} oeffner={null} beschaeftigt={workBusy}
      onSchliessen={()=>{if(!workBusy)setOpen(null);}}
      fuss={model?.workTime&&onBookWorkTime?<Button art="primaer" icon="clock" text={COPY.workTimeNow} disabled={workBusy||workMinutes<=0||workMinutes>model.workTime.maxMinutes} onClick={()=>void bookWorkTime()}/>:undefined}>
      {model?.workTime ? <div className={styles.timeDialog}>
        <p>{COPY.workTimeToday} · {duration(model.workTime.todayMinutes)} · {COPY.workTimeTotal(duration(model.workTime.totalMinutes),model.workTime.plannedMinutes == null ? null : duration(model.workTime.plannedMinutes))}</p>
        <div className={styles.timePresets}>{model.workTime.quickMinutes.map(minutes=><button type="button" key={minutes} aria-pressed={workMinutes===minutes} onClick={()=>setWorkMinutes(minutes)}>{minutes%60===0?COPY.hourShort(minutes/60):COPY.minuteShort(minutes)}</button>)}</div>
        <label className={styles.timeExact}><span>{COPY.exact}</span><input type="number" value={workMinutes||""} min={model.workTime.stepMinutes} max={model.workTime.maxMinutes} step={model.workTime.stepMinutes} onChange={event=>setWorkMinutes(event.currentTarget.valueAsNumber||0)}/><small>{COPY.minuteShort(workMinutes)}</small></label>
        <input className={styles.timeRange} type="range" aria-label={COPY.otherDuration} value={workMinutes} min={model.workTime.stepMinutes} max={model.workTime.maxMinutes} step={model.workTime.stepMinutes} onChange={event=>setWorkMinutes(event.currentTarget.valueAsNumber)}/>
        {workError?<Hinweis ton="warn">{workError}</Hinweis>:null}
      </div> : <Zustand art="leer" text={COPY.unavailable} />}
    </GlasDialog>
    {open === "extra-work" ? <Dialog titel={COPY.extraWorkTitle} icon="clock" groesse="schmal" onSchliessen={() => setOpen(null)}>
      {model?.extraWork ? <div className="kr-stapel"><strong>{model.extraWork.totalCents == null ? "—" : formatEuro(model.extraWork.totalCents)}</strong><p>{COPY.extraWorkCurrent}</p>{model.extraWork.totalCents === 0 ? <Hinweis>{COPY.noExtraWork}</Hinweis> : null}</div> : <Zustand art="leer" text={COPY.unavailable} />}
    </Dialog> : null}
    <GlasDialog offen={open==="record"} titel={record.kind==="data"?record.data.heading:COPY.record}
      beschreibung={record.kind==="data"?record.data.subtitle:model?.identity.customerName}
      ansicht="blatt" groesse="akte" schliessenText={COPY.close} oeffner={null} onSchliessen={()=>setOpen(null)}>
      {record.kind==="loading"?<Zustand art="laedt" text={COPY.loading}/>:record.kind==="error"||!readRecord?<Zustand art="fehler" text={COPY.unavailable}/>:record.kind==="data"?<div className={styles.record}>
        <section className={styles.recordSummary}><strong>{record.data.number}</strong><p>{record.data.summary}</p></section>
        <div className={styles.recordColumns}>
          <section><h3>{COPY.recordDocuments}</h3><div className={styles.recordList}>{record.data.references.map(reference=><button type="button" key={`${reference.kind}-${reference.id}`} onClick={()=>openReference(reference.target)}><span aria-hidden="true">↗</span><span><b>{reference.title}</b><small>{reference.detail}</small></span></button>)}</div>{record.data.missingSources.map(source=><Hinweis key={source}>{source}</Hinweis>)}</section>
          <section><h3>{COPY.recordHistory}</h3>{record.data.history.length?<ol className={styles.recordHistory}>{record.data.history.map(entry=><li key={entry.id}><time dateTime={entry.at}>{new Date(entry.at).toLocaleString("de-DE",{dateStyle:"short",timeStyle:"short"})}</time><span><b>{entry.actor}</b> · {entry.text}{entry.reason?` · ${entry.reason}`:""}</span></li>)}</ol>:<Zustand art="leer" text={COPY.recordEmpty}/>}</section>
        </div>
      </div>:null}
    </GlasDialog>
  </>;
}
