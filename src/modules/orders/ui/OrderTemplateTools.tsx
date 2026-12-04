"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { formatEuro } from "@/lib/domain/formatEuro";
import { Button, Hinweis, Zustand } from "@/ui/kr";
import { GlasDialog } from "@/ui/kr/design-final";
import { ORDER_CARD_TEMPLATE_COPY as COPY, ORDER_CONTENT_COPY } from "@/ui/ordersCopy";
import { WORK_TIME_COPY } from "@/ui/werkstattCopy";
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
    maxMinutes: number | null;
    marginCents: number | null;
    stopCents: number | null;
    items: Array<{id:string;name:string;lines:Array<{lineId:string;receiptId?:string;catalogPositionId:string;minutes:number;lineVersion:number;amountCents:number|null}>}>;
    catalog: Array<{id:string;name:string;standardMinutes:number}>;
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
export type OrderExtraWorkSave = (input:{itemId:string;catalogPositionId:string;minutes:number}) => Promise<{ok:true}|{ok:false;message:string}>;
export type OrderTemplateTool = "work-time" | "extra-work" | "extra-work-approval";
export type OrderExtraWorkApproval = (input: {
  positions: Array<{ lineId: string; lineVersion: number }>;
  approvedNetAmountCents: number;
  confirmationText: string;
  clientEventId: string;
}) => Promise<{ok:true}|{ok:false;message:string}>;

const duration = WORK_TIME_COPY.dauer;

function ExtraWorkApprovalDialog({ model, onRecord, onClose }: {
  model: OrderTemplateToolsModel | null;
  onRecord?: OrderExtraWorkApproval;
  onClose: () => void;
}) {
  const formId = useId();
  const [selected, setSelected] = useState<string[]>([]);
  const [approved, setApproved] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [result, setResult] = useState<{ok:true}|{ok:false;message:string}|null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const request = useRef<{ payload: string; id: string } | null>(null);
  const reply = COPY.extraWorkReply;
  const extra = model?.extraWork;
  const lines = extra?.items.flatMap(item => item.lines.map(line => ({ ...line, itemName: item.name }))) ?? [];
  const positions = lines.filter(line => selected.includes(line.lineId)).map(({lineId,lineVersion}) => ({lineId,lineVersion}));
  const amountCents = Math.round(Number(approved) * 100);
  const valid = positions.length > 0 && /^\d+(?:\.\d{1,2})?$/.test(approved)
    && Number.isSafeInteger(amountCents) && Boolean(confirmation.trim());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onRecord || !valid || pending.current || result?.ok) return;
    const input = { positions, approvedNetAmountCents: amountCents, confirmationText: confirmation.trim() };
    const payload = JSON.stringify(input);
    pending.current = true;
    setBusy(true);
    setResult(null);
    try {
      if (request.current?.payload !== payload) request.current = { payload, id: crypto.randomUUID() };
      setResult(await onRecord({ ...input, clientEventId: request.current.id }));
    } catch {
      setResult({ ok: false, message: ORDER_CONTENT_COPY.extraWorkApprovalUnavailable });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <GlasDialog offen titel={reply.title} beschreibung={model ? model.identity.customerName + " · " + model.identity.orderNumber : undefined}
    ansicht="fenster" groesse="antwort" schliessenText={COPY.close} oeffner={null} beschaeftigt={busy} schliesstGesperrt={busy}
    onSchliessen={onClose} fuss={onRecord && lines.length > 0 && !result?.ok
      ? <Button type="submit" form={formId} art="primaer" icon="check" text={reply.save} disabled={!valid || busy} /> : undefined}>
    {result?.ok ? <div role="status"><Hinweis>{reply.saved}</Hinweis></div>
      : !extra || !onRecord ? <Zustand art="fehler" text={COPY.unavailable} />
      : !lines.length ? <Zustand art="leer" text={reply.noPositions} />
      : <form id={formId} className={styles.approvalForm} onSubmit={submit}>
        <fieldset disabled={busy}>
          <legend>{reply.positions}</legend>
          {lines.map(line => <label key={line.lineId} className={styles.approvalPosition}>
            <input type="checkbox" checked={selected.includes(line.lineId)} onChange={event => {
              const checked = event.currentTarget.checked;
              setSelected(ids => checked ? [...ids, line.lineId] : ids.filter(id => id !== line.lineId));
            }} />
            <span><b>{line.itemName}</b><small>{[extra.catalog.find(entry => entry.id === line.catalogPositionId)?.name,
              COPY.minuteShort(line.minutes), line.amountCents === null ? undefined : formatEuro(line.amountCents)].filter(Boolean).join(" · ")}</small></span>
          </label>)}
        </fieldset>
        <label className={styles.extraSelect}>{reply.amount}
          <input type="number" min="0" step="0.01" inputMode="decimal" required value={approved} disabled={busy}
            onChange={event => setApproved(event.currentTarget.value)} />
          <small>{reply.decline}</small>
        </label>
        <label className={styles.extraSelect}>{reply.confirmation}
          <textarea rows={3} required value={confirmation} disabled={busy} onChange={event => setConfirmation(event.currentTarget.value)} />
        </label>
        {result && <div role="alert"><Hinweis ton="warn">{result.message}</Hinweis></div>}
      </form>}
  </GlasDialog>;
}

export function OrderTemplateTools({
  model,
  initialTool, images, onOpenMaterial, materialPanel, dialogForm = "blatt",
  onOpenCustomer,
  onOpenPhotos,
  onOpenDocuments,
  onOpenQuote,
  readRecord,
  onBookWorkTime,
  onSaveExtraWork,
  onRequestExtraWork,
  onRecordExtraWorkReply,
}: {
  model: OrderTemplateToolsModel | null;
  initialTool?: OrderTemplateTool;
  images?: import("react").ReactNode;
  onOpenMaterial?: boolean;
  dialogForm?: "fenster" | "blatt";
  materialPanel?: (receiptId?: string) => import("react").ReactNode;
  onOpenCustomer: () => void;
  onOpenPhotos?: () => void;
  onOpenDocuments?: () => void;
  onOpenQuote?: () => void;
  readRecord?: OrderRecordRead;
  onBookWorkTime?: OrderWorkTimeBook;
  onSaveExtraWork?: OrderExtraWorkSave;
  onRequestExtraWork?: () => void;
  onRecordExtraWorkReply?: OrderExtraWorkApproval;
}) {
  const [open, setOpen] = useState<OrderTemplateTool | "material" | "record" | null>(null);
  const initialPending = useRef(initialTool);
  const [record, setRecord] = useState<{kind:"idle"|"loading"}|{kind:"data";data:OrderRecordModel}|{kind:"error"}>({kind:"idle"});
  const [workMinutes,setWorkMinutes]=useState(0);
  const [workBusy,setWorkBusy]=useState(false);
  const [workError,setWorkError]=useState<string|null>(null);
  const [extraItem,setExtraItem]=useState("");
  const [extraCatalog,setExtraCatalog]=useState("");
  const [extraMinutes,setExtraMinutes]=useState(0);
  const [extraBusy,setExtraBusy]=useState(false);
  const [extraError,setExtraError]=useState<string|null>(null);
  const workTime = model?.workTime;
  const extra = model?.extraWork;
  const openWorkTime=useCallback(()=>{
    const minutes=workTime?.quickMinutes[0]??workTime?.stepMinutes??0;
    setWorkMinutes(minutes);setWorkError(null);setOpen("work-time");
  }, [workTime]);
  const bookWorkTime=async()=>{
    if(!onBookWorkTime||workBusy)return;
    setWorkBusy(true);setWorkError(null);
    const result=await onBookWorkTime(workMinutes);
    setWorkBusy(false);
    if(result.ok)setOpen(null);else setWorkError(result.message);
  };
  const chooseExtraCatalog=useCallback((catalogId:string,itemId:string)=>{
    const catalog=extra?.catalog.find(entry=>entry.id===catalogId);
    const line=extra?.items.find(item=>item.id===itemId)?.lines.find(entry=>entry.catalogPositionId===catalogId);
    setExtraCatalog(catalogId);setExtraMinutes(line?.minutes??catalog?.standardMinutes??extra?.stepMinutes??0);
  }, [extra]);
  const openExtraWork=useCallback(()=>{
    const itemId=extra?.items[0]?.id??"",catalogId=extra?.catalog[0]?.id??"";
    setExtraItem(itemId);setExtraError(null);setOpen("extra-work");chooseExtraCatalog(catalogId,itemId);
  }, [extra, chooseExtraCatalog]);
  useEffect(() => {
    const tool = initialPending.current;
    if (!tool) return;
    if (!model && tool !== "extra-work-approval") {
      setOpen(tool);
      return;
    }
    initialPending.current = undefined;
    if (tool === "work-time") openWorkTime();
    else if (tool === "extra-work-approval") setOpen(tool);
    else openExtraWork();
  }, [model, openWorkTime, openExtraWork]);
  const saveExtraWork=async()=>{
    if(!onSaveExtraWork||extraBusy)return;
    setExtraBusy(true);setExtraError(null);
    const result=await onSaveExtraWork({itemId:extraItem,catalogPositionId:extraCatalog,minutes:extraMinutes});
    setExtraBusy(false);
    if(result.ok)setOpen(null);else setExtraError(result.message);
  };
  const requestExtraWork=()=>{setOpen(null);onRequestExtraWork?.();};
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
        <p>{COPY.images} · {model?.imageCount ?? "—"}</p>
        {images===undefined ? <button type="button" onClick={onOpenPhotos} disabled={!onOpenPhotos}>{COPY.photo}</button> : <div className={styles.gallery}>{images}<button type="button" className={styles.addPhoto} onClick={onOpenPhotos} disabled={!onOpenPhotos}><span aria-hidden="true">+</span>{COPY.photo}</button></div>}
      </div>
      <button type="button" className={styles.metric} onClick={openWorkTime}>
        <small>{COPY.workTimeToday}</small>
        <b>{model?.workTime ? duration(model.workTime.todayMinutes) : "—"}</b>
      </button>
      <button type="button" className={styles.metric} onClick={openExtraWork}>
        <small>{COPY.extraWork}</small>
        <b>{model?.extraWork?.totalCents == null ? "—" : formatEuro(model.extraWork.totalCents)}</b>
      </button>
      <nav className={styles.links} aria-label={COPY.toCase}>
        <button type="button" onClick={onOpenCustomer}>{COPY.customer}</button>
        <button type="button" aria-label={COPY.showPaper} title={dialogForm === "fenster" && onOpenDocuments ? COPY.paperContext : undefined}
          onClick={onOpenDocuments} disabled={!onOpenDocuments}>{COPY.paper}</button>
        <button type="button" title={dialogForm === "fenster" && onOpenQuote ? COPY.quoteContext : undefined}
          onClick={onOpenQuote} disabled={!onOpenQuote}>{COPY.quote}</button>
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
    <GlasDialog offen={open==="extra-work" || open==="material"} titel={COPY.extraWorkTitle}
      beschreibung={model ? COPY.extraWorkFor(model.identity.customerName,
        model.identity.title,
        model.quote ? formatEuro(model.quote.totalNetCents) : null) : undefined}
      ansicht={dialogForm} groesse="normal" schliessenText={COPY.close} oeffner={null} beschaeftigt={extraBusy}
      onSchliessen={()=>{if(!extraBusy)setOpen(null);}}
      fuss={model?.extraWork?<><Button text={COPY.materialBook} disabled={!onOpenMaterial || !materialPanel || extraBusy} onClick={()=>setOpen("material")}/>{onSaveExtraWork?<Button art={model.extraWork.marginCents!==null&&model.extraWork.totalCents!==null&&model.extraWork.totalCents>model.extraWork.marginCents?"sekundaer":"primaer"} icon="clock" text={COPY.extraWorkSave} disabled={extraBusy||!extraItem||!extraCatalog||extraMinutes<=0||model.extraWork.maxMinutes===null||extraMinutes>model.extraWork.maxMinutes} onClick={()=>void saveExtraWork()}/>:null}{onRequestExtraWork&&model.extraWork.marginCents!==null&&model.extraWork.totalCents!==null&&model.extraWork.totalCents>model.extraWork.marginCents?<Button art="primaer" icon="mail" text={COPY.extraWorkRequest(formatEuro(model.extraWork.totalCents),model.identity.customerName)} onClick={requestExtraWork}/>:null}</>:undefined}>
      {model?.extraWork ? <div className={styles.extraDialog}>
        <div className={styles.extraSummary}><div><strong>{model.extraWork.totalCents==null?"—":formatEuro(model.extraWork.totalCents)}</strong><small>{COPY.extraWorkCurrent}</small></div><div><strong>{model.extraWork.marginCents==null?"—":formatEuro(model.extraWork.marginCents)}</strong><small>{COPY.quoteMargin}</small></div><div><strong>{model.extraWork.stopCents==null?"—":formatEuro(model.extraWork.stopCents)}</strong><small>{COPY.quoteStop}</small></div></div>
        {model.extraWork.hourlyRateCents===null?<Hinweis ton="warn">{COPY.hourlyRateMissing}</Hinweis>:null}
        <label className={styles.extraSelect}><span>{COPY.extraWorkPart}</span><select value={extraItem} onChange={event=>{const itemId=event.currentTarget.value;setExtraItem(itemId);chooseExtraCatalog(extraCatalog,itemId);}}>{model.extraWork.items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <fieldset className={styles.extraCatalog}><legend>{COPY.extraWorkActivity}</legend>{model.extraWork.catalog.map(entry=><button type="button" key={entry.id} aria-pressed={extraCatalog===entry.id} onClick={()=>chooseExtraCatalog(entry.id,extraItem)}><b>{entry.name}</b><small>{COPY.minuteShort(entry.standardMinutes)}</small></button>)}</fieldset>
        {model.extraWork.stepMinutes&&model.extraWork.maxMinutes?<><label className={styles.timeExact}><span>{COPY.exact}</span><input type="number" value={extraMinutes||""} min={model.extraWork.stepMinutes} max={model.extraWork.maxMinutes} step={model.extraWork.stepMinutes} onChange={event=>setExtraMinutes(event.currentTarget.valueAsNumber||0)}/><small>{COPY.minuteShort(extraMinutes)}</small></label><input className={styles.timeRange} type="range" aria-label={COPY.otherDuration} value={extraMinutes} min={model.extraWork.stepMinutes} max={model.extraWork.maxMinutes} step={model.extraWork.stepMinutes} onChange={event=>setExtraMinutes(event.currentTarget.valueAsNumber)}/><small>{COPY.stepMinutes(model.extraWork.stepMinutes)}</small></>:null}
        {model.extraWork.totalCents===0?<Hinweis>{COPY.noExtraWork}</Hinweis>:null}{extraError?<Hinweis ton="warn">{extraError}</Hinweis>:null}
      </div> : <Zustand art="leer" text={COPY.unavailable} />}
    </GlasDialog>
    {open === "extra-work-approval" && <ExtraWorkApprovalDialog model={model} onRecord={onRecordExtraWorkReply} onClose={() => setOpen(null)} />}
    {materialPanel && <GlasDialog offen={open==="material"} titel={COPY.tabs.material} groesse="breit" ansicht="fenster" oeffner={null}
      schliessenText="Zurück zur Mehrarbeit" onSchliessen={()=>setOpen("extra-work")}>
      {open==="material" && materialPanel(model?.extraWork?.items.find(item=>item.id===extraItem)?.lines.find(line=>line.catalogPositionId===extraCatalog)?.receiptId)}
    </GlasDialog>}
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
