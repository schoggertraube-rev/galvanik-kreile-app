"use client";

import { FeststandBlatt, HandySymbol } from "@/ui/kr/design-final/FeststandHandy";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { formatEuro } from "@/lib/domain/formatEuro";
import { invoiceExtraWorkCents } from "@/lib/domain/invoiceElectronicFields";
import { Button, Hinweis, Icon, Zustand } from "@/ui/kr";
import { GlasDialog } from "@/ui/kr/design-final";
import { ORDER_CARD_TEMPLATE_COPY as COPY, ORDER_CONTENT_COPY } from "@/ui/ordersCopy";
import { WORK_TIME_COPY } from "@/ui/werkstattCopy";
import styles from "./OrderTemplateTools.module.css";
import auftragsstile from "./orders.module.css";

export type OrderTemplateToolsModel = {
  identity: { customerName: string; orderNumber: string; title: string };
  imageCount: number;
  azZustand?: "orange" | "gruen";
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
  quote: null | { id: string; number: string; edition?: number; totalNetCents: number };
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
type HandyWerkzeuge = { itemId?: string; onSelectItem: (id: string) => void; melden: () => void; mehr: () => void };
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
  initialTool, images, onOpenMaterial, materialPanel, dialogForm = "blatt", handy,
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
  handy?: HandyWerkzeuge;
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
  const extraLaeuft=useRef(false);
  const [materialAmHandy,setMaterialAmHandy]=useState(false);
  const [genaueMinuten,setGenaueMinuten]=useState(0);
  const [gebuchteZeit,setGebuchteZeit]=useState<number|null>(null);
  const [exactOpen, setExactOpen] = useState(false);
  const [extraError,setExtraError]=useState<string|null>(null);
  const railStart = useRef<{ id: number; x: number; y: number } | null>(null);
  const railClickHandled = useRef(false);
  const workTime = model?.workTime;
  const extra = model?.extraWork;
  const preferredItem = handy?.itemId;
  const amHandy = Boolean(handy);
  const openWorkTime=useCallback(()=>{
    const minutes=amHandy?0:workTime?.quickMinutes[0]??workTime?.stepMinutes??0;
    setWorkMinutes(minutes);setWorkError(null);setOpen("work-time");
  }, [workTime,amHandy]);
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
    const itemId=extra?.items.find(item => item.id === preferredItem)?.id ?? extra?.items[0]?.id ?? "",catalogId=extra?.catalog[0]?.id??"";
    setExactOpen(false);setExtraItem(itemId);setExtraError(null);setGebuchteZeit(null);setMaterialAmHandy(false);setOpen("extra-work");
    if (amHandy) { setExtraCatalog(""); setExtraMinutes(0); }
    else chooseExtraCatalog(catalogId,itemId);
  }, [extra, chooseExtraCatalog, preferredItem, amHandy]);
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
    if(!onSaveExtraWork||extraLaeuft.current)return;
    extraLaeuft.current=true;setExtraBusy(true);setExtraError(null);
    try {
      const result=await onSaveExtraWork({itemId:extraItem,catalogPositionId:extraCatalog,minutes:extraMinutes});
      if(result.ok){setGebuchteZeit(extraMinutes);setOpen(null);}else setExtraError(result.message);
    } catch {setExtraError(COPY.extraWorkError);}
    finally {extraLaeuft.current=false;setExtraBusy(false);}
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
  const werkzeuge = handy && <div className="footnav"><nav className="toolrail" aria-label={COPY.handy.werkzeuge}
    onPointerDown={event => {
      railClickHandled.current = false;
      railStart.current = event.isPrimary && event.button === 0
        ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
    }}
    onPointerCancel={() => { railStart.current = null; }}
    onPointerUp={event => {
      const start = railStart.current;
      railStart.current = null;
      if (!start || start.id !== event.pointerId) return;
      const dx = Math.abs(event.clientX - start.x);
      if (dx < 20 || dx <= Math.abs(event.clientY - start.y)) return;
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>("button[data-werkzeug]");
      if (!target || !event.currentTarget.contains(target) || target.disabled) return;
      railClickHandled.current = true;
      target.click();
    }}
    onClickCapture={event => {
      if (event.detail && railClickHandled.current) {
        railClickHandled.current = false;
        event.preventDefault();
        event.stopPropagation();
      }
    }}>
    <button type="button" data-werkzeug="melden" aria-pressed={open === null} disabled={workBusy || extraBusy} onClick={() => { setOpen(null); handy.melden(); }}><HandySymbol name="CheckCheck"/>{COPY.handy.melden}</button>
    <button type="button" data-werkzeug="mehrarbeit" aria-pressed={open === "extra-work"} disabled={workBusy || extraBusy} onClick={open === "extra-work" ? undefined : openExtraWork}><HandySymbol name="Timer"/>{COPY.extraWork}</button>
    <button type="button" data-werkzeug="az" className={auftragsstile.handyAz} data-az-zustand={model?.azZustand} aria-pressed={open === "work-time"} disabled={workBusy || extraBusy} onClick={open === "work-time" ? undefined : openWorkTime}><HandySymbol name="Clock3"/>{COPY.handy.az}</button>
  </nav><button className="iconbutton" type="button" aria-label={COPY.moreTitle} disabled={workBusy || extraBusy} onClick={() => { setOpen(null); handy.mehr(); }}><HandySymbol name="Ellipsis"/></button>
  </div>;
  const aktivitaetsGeste=useRef<{id:string;x:number;start:number;verschoben:boolean}|null>(null);
  const extraSchritt=extra?.stepMinutes??0, extraMaximum=extra?.maxMinutes??0;
  function stelleZeit(id:string,n:number) {if(extraSchritt>0 && extraMaximum>0){setExtraCatalog(id);setExtraMinutes(Math.max(0,Math.min(extraMaximum,Math.round(n/extraSchritt)*extraSchritt)));}}
  if(handy && (open===null || open==="extra-work" || open==="material" || open==="work-time")){
    if(!open)return <>{gebuchteZeit!=null&&<p className="meta" role="status">{COPY.handy.zeitGebucht(gebuchteZeit)}</p>}{werkzeuge}</>;
    if(open==="material")return <FeststandBlatt name="material" titel={COPY.tabs.material} schliessen={()=>setOpen("extra-work")}>
      {materialPanel?.(extra?.items.find(i=>i.id===extraItem)?.lines.find(l=>l.catalogPositionId===extraCatalog)?.receiptId)}
    </FeststandBlatt>;
    if(open==="work-time")return <FeststandBlatt name="time" titel={COPY.workTimeTitle} schliessen={()=>setOpen(null)} busy={workBusy} fuss={<>
      <button className="mainbtn" disabled={!onBookWorkTime||!workTime||workBusy||workMinutes<=0||workMinutes>workTime.maxMinutes} onClick={()=>void bookWorkTime()}><HandySymbol name="Check"/>{COPY.handy.minutenBuchen(workMinutes)}</button>{werkzeuge}</>}>
      {workTime?<><div className="tally"><span className="eyebrow">{COPY.workTimeToday}</span><strong>{COPY.minuteShort(workTime.todayMinutes)}</strong></div>
        <label className="field">{COPY.handy.dauer}<input type="number" min={workTime.stepMinutes} step={workTime.stepMinutes} max={workTime.maxMinutes} value={workMinutes} onChange={e=>setWorkMinutes(e.currentTarget.valueAsNumber||0)}/></label>
        <div className="scrub" style={{"--fill":100*workMinutes/workTime.maxMinutes+"%"} as import("react").CSSProperties}><input type="range" aria-label={COPY.handy.dauer} min={0} step={workTime.stepMinutes} max={workTime.maxMinutes} value={workMinutes} onChange={e=>setWorkMinutes(e.currentTarget.valueAsNumber)}/></div>
        <div className="chips">{workTime.quickMinutes.map(n=><button className="glass" type="button" key={n} onClick={()=>setWorkMinutes(n)}>{COPY.minuteShort(n)}</button>)}</div>
        <div className="logline"><small className="meta">{COPY.workTimeTitle}</small><b>{duration(workTime.totalMinutes)}</b></div></>:<p className="meta">{COPY.unavailable}</p>}{workError&&<p role="alert">{workError}</p>}
    </FeststandBlatt>;
    const betrag=(c:number|null|undefined)=>c==null?"—":new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR",minimumFractionDigits:c%100?2:0}).format(c/100);
    const linie=extra?.items.find(item=>item.id===extraItem)?.lines.find(line=>line.catalogPositionId===extraCatalog);
    const mitEntwurf=Boolean(extraCatalog && extraMinutes>0 && extraMinutes!==linie?.minutes);
    const bekannt=extra?.hourlyRateCents!=null && extra.hourlyRateCents>0 && (!linie || linie.amountCents!==null);
    const vorschau=extra?.totalCents==null ? null : !mitEntwurf ? extra.totalCents :
      bekannt ? extra.totalCents-(linie?.amountCents??0)+invoiceExtraWorkCents(extraMinutes,extra.hourlyRateCents!).fullCents : null;
    const skala=Math.max(1,vorschau??0,extra?.marginCents??0,extra?.stopCents??0);
    const grenze=vorschau!=null && extra?.stopCents!=null && vorschau>0 && vorschau>=extra.stopCents ? "stopp"
      : vorschau!=null && extra?.marginCents!=null && vorschau>extra.marginCents ? "rahmen" : undefined;
    return <FeststandBlatt name="extra" titel={COPY.extraWorkTitle} schliessen={()=>setOpen(null)} busy={extraBusy}
      kopf={extra && <button className="precision" type="button" aria-expanded={exactOpen} onClick={()=>{setGenaueMinuten(extraMinutes);setExactOpen(true);}}><HandySymbol name="SlidersHorizontal"/> {COPY.handy.genau}</button>}
      fuss={<><button className="glass materialaction" disabled={!onOpenMaterial||!materialPanel||extraBusy} onClick={()=>setMaterialAmHandy(true)}><HandySymbol name="Layers3"/>{COPY.handy.material}</button>
        <button className="mainbtn" disabled={!onSaveExtraWork||!extraCatalog||extraBusy||extraMinutes<=0||extraMinutes>extraMaximum} onClick={()=>void saveExtraWork()}><HandySymbol name="Check"/>{COPY.handy.minutenBuchen(extraMinutes)}</button>{werkzeuge}</>}>
      {materialAmHandy&&<GlasDialog offen ansicht="blatt" titel={COPY.tabs.material} schliessenText={COPY.handy.zurueck} oeffner={null} onSchliessen={()=>setMaterialAmHandy(false)}>
        {materialPanel?.(linie?.receiptId)}
      </GlasDialog>}
      {extra?<><div aria-live="polite"><div className="tally"><strong>{COPY.minuteShort(extraMinutes)}</strong><b>{betrag(vorschau)} {mitEntwurf?COPY.handy.mitEntwurf:COPY.handy.gebucht}</b></div>
        {extra.stopCents!=null && extra.marginCents!=null ? <><div className="captrack" data-grenze={grenze} aria-hidden="true"><b style={{width:100*(vorschau??0)/skala+"%"}}/><i style={{left:Math.min(99,100*extra.marginCents/skala)+"%"}}/></div>
        <span className="meta">{COPY.handy.rahmenUndStopp(betrag(extra.marginCents),betrag(extra.stopCents))}</span>
        {grenze&&<p className="statusline">{grenze==="stopp"?COPY.handy.stoppErreicht:COPY.handy.ueberRahmen}</p>}</> :
        <span className="meta">{model?.quote?COPY.handy.ohneGrenzen:COPY.handy.ohneKv}</span>}</div>
        {extra.hourlyRateCents===null&&<p className="statusline">{COPY.hourlyRateMissing}</p>}
        <div className="tiles">{extra.catalog.map(c=><button type="button" className="tile" key={c.id} aria-pressed={extraCatalog===c.id&&extraMinutes>0}
          onPointerDown={e=>{aktivitaetsGeste.current={id:c.id,x:e.clientX,start:extraCatalog===c.id?extraMinutes:0,verschoben:false};}}
          onPointerCancel={()=>{aktivitaetsGeste.current=null;}}
          onPointerMove={e=>{const g=aktivitaetsGeste.current;if(e.buttons!==1||g?.id!==c.id||Math.abs(e.clientX-g.x)<18)return;g.verschoben=true;stelleZeit(c.id,g.start+Math.round((e.clientX-g.x)/18)*extraSchritt);}}
          onClick={()=>{const drag=aktivitaetsGeste.current?.verschoben;aktivitaetsGeste.current=null;if(!drag)stelleZeit(c.id,(extraCatalog===c.id?extraMinutes:extra.items.find(i=>i.id===extraItem)?.lines.find(l=>l.catalogPositionId===c.id)?.minutes??0)+c.standardMinutes);}}>
          <b>{c.name}</b><span>{extraCatalog===c.id&&extraMinutes?extraMinutes:"+"+c.standardMinutes}′</span></button>)}</div>
        {exactOpen&&<GlasDialog offen ansicht="blatt" dataSpecId="mehrarbeit.genau" titel={(extra.catalog.find(c=>c.id===extraCatalog)??extra.catalog[0])?.name??COPY.exact}
          schliessenText={COPY.handy.zurueck} oeffner={null} onSchliessen={()=>setExactOpen(false)}
          fuss={<button type="button" className="mainbtn" disabled={extraSchritt<=0||!Number.isSafeInteger(genaueMinuten)||genaueMinuten<0||genaueMinuten>extraMaximum||genaueMinuten%extraSchritt!==0}
            onClick={()=>{stelleZeit(extraCatalog||extra.catalog[0]?.id||"",genaueMinuten);setExactOpen(false);}}><HandySymbol name="Check"/>{COPY.handy.uebernehmen}</button>}>
          <label className="field">{COPY.handy.dauer}<input type="number" inputMode="numeric" min={0} max={extraMaximum} step={extraSchritt} value={Number.isFinite(genaueMinuten)?genaueMinuten:""} onChange={e=>setGenaueMinuten(e.currentTarget.valueAsNumber)}/></label>
          <small>{COPY.handy.minutenBereich(extraMaximum)}</small>
        </GlasDialog>}
        {extraError&&<p role="alert">{extraError}</p>}
        {onRequestExtraWork && extra.marginCents!=null && extra.totalCents!=null && extra.totalCents>extra.marginCents && <button className="glass" onClick={requestExtraWork}>{COPY.extraWorkRequest(formatEuro(extra.totalCents),model!.identity.customerName)}</button>}
      </>:<p className="meta">{COPY.unavailable}</p>}
    </FeststandBlatt>;
  }
  const dialogFuss = (inhalt: ReactNode) => handy ? <div className={styles.handyDialogFuss} data-werkstattglas="">{inhalt}{werkzeuge}</div> : inhalt;
  return <>
    {handy ? (!open && werkzeuge) : <section className={styles.aside} aria-label={COPY.tabs.overview}>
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
    </section>}
    <GlasDialog offen={open==="work-time"} titel={COPY.workTimeTitle} dataSpecId={handy ? "werkstatt-handy.az" : undefined} schliessenSymbol={handy ? <Icon name="back"/> : undefined}
      beschreibung={model?COPY.workTimeFor(model.identity.customerName,model.identity.title):undefined}
      ansicht="blatt" groesse="kompakt" schliessenText={COPY.close} oeffner={null} beschaeftigt={workBusy}
      onSchliessen={()=>{if(!workBusy)setOpen(null);}}
      fuss={dialogFuss(model?.workTime && onBookWorkTime ? <Button art="primaer" icon="clock" text={COPY.workTimeNow}
        disabled={workBusy || workMinutes <= 0 || workMinutes > model.workTime.maxMinutes} onClick={() => void bookWorkTime()}/> : undefined)}>
      {model?.workTime ? <div className={styles.timeDialog}>
        <p>{COPY.workTimeToday} · {duration(model.workTime.todayMinutes)} · {COPY.workTimeTotal(duration(model.workTime.totalMinutes),model.workTime.plannedMinutes == null ? null : duration(model.workTime.plannedMinutes))}</p>
        <div className={styles.timePresets}>{model.workTime.quickMinutes.map(minutes=><button type="button" key={minutes} aria-pressed={workMinutes===minutes} onClick={()=>setWorkMinutes(minutes)}>{minutes%60===0?COPY.hourShort(minutes/60):COPY.minuteShort(minutes)}</button>)}</div>
        <label className={styles.timeExact}><span>{COPY.exact}</span><input type="number" value={workMinutes||""} min={model.workTime.stepMinutes} max={model.workTime.maxMinutes} step={model.workTime.stepMinutes} onChange={event=>setWorkMinutes(event.currentTarget.valueAsNumber||0)}/><small>{COPY.minuteShort(workMinutes)}</small></label>
        <input className={styles.timeRange} type="range" aria-label={COPY.otherDuration} value={workMinutes} min={model.workTime.stepMinutes} max={model.workTime.maxMinutes} step={model.workTime.stepMinutes} onChange={event=>setWorkMinutes(event.currentTarget.valueAsNumber)}/>
        {workError?<Hinweis ton="warn">{workError}</Hinweis>:null}
      </div> : <Zustand art="leer" text={COPY.unavailable} />}
    </GlasDialog>
    <GlasDialog offen={open==="extra-work" || open==="material"} titel={COPY.extraWorkTitle}
      dataSpecId={handy ? "werkstatt-handy.mehrarbeit" : undefined}
      schliessenSymbol={handy ? <Icon name="back"/> : undefined}
      kopfAktionen={handy && extra?.stepMinutes && extra.maxMinutes ? <button type="button" className={styles.handyGenau} aria-expanded={exactOpen} onClick={() => setExactOpen(!exactOpen)}>{COPY.handy.genau}</button> : undefined}
      beschreibung={model ? COPY.extraWorkFor(model.identity.customerName,
        (handy && extra?.items.find(item => item.id === extraItem)?.name) || model.identity.title,
        model.quote ? formatEuro(model.quote.totalNetCents) : null) : undefined}
      ansicht={dialogForm} groesse="normal" schliessenText={COPY.close} oeffner={null} beschaeftigt={extraBusy}
      onSchliessen={()=>{if(!extraBusy)setOpen(null);}}
      fuss={dialogFuss(model?.extraWork ? <>
        <Button className={handy ? styles.handyMaterial : undefined} icon={handy ? "layers" : undefined} text={handy ? COPY.handy.material : COPY.materialBook}
          disabled={!onOpenMaterial || !materialPanel || extraBusy} onClick={() => setOpen("material")}/>
        {onSaveExtraWork && <Button art={model.extraWork.marginCents !== null && model.extraWork.totalCents !== null && model.extraWork.totalCents > model.extraWork.marginCents ? "sekundaer" : "primaer"}
          icon={handy ? "check" : "clock"} text={handy ? COPY.handy.minutenBuchen(extraMinutes) : COPY.extraWorkSave} disabled={extraBusy || !extraItem || !extraCatalog || extraMinutes <= 0 || model.extraWork.maxMinutes === null || extraMinutes > model.extraWork.maxMinutes}
          onClick={() => void saveExtraWork()}/>}
        {onRequestExtraWork && model.extraWork.marginCents !== null && model.extraWork.totalCents !== null && model.extraWork.totalCents > model.extraWork.marginCents &&
          <Button art="primaer" icon="mail" text={COPY.extraWorkRequest(formatEuro(model.extraWork.totalCents),model.identity.customerName)} onClick={requestExtraWork}/>}
      </> : undefined)}>
      {model?.extraWork ? <div className={styles.extraDialog} data-handy={handy ? true : undefined}>
        {handy ? <div className={styles.handyKosten}>
          <div><strong>{COPY.minuteShort(extraMinutes)}</strong><b>{model.extraWork.totalCents == null ? "—" : formatEuro(model.extraWork.totalCents)} {COPY.handy.gesamt}</b></div>
          <div className={styles.handyKostenspur}>{model.extraWork.stopCents != null && model.extraWork.stopCents > 0 && <><b style={{width: Math.min(100, 100 * (model.extraWork.totalCents ?? 0) / model.extraWork.stopCents) + "%"}}/>{model.extraWork.marginCents != null && <i style={{left: Math.min(100, 100 * model.extraWork.marginCents / model.extraWork.stopCents) + "%"}}/>}</>}</div>
          <small>{COPY.quoteMargin} {model.extraWork.marginCents == null ? "—" : formatEuro(model.extraWork.marginCents)} · {COPY.quoteStop} {model.extraWork.stopCents == null ? "—" : formatEuro(model.extraWork.stopCents)}</small>
        </div> : <div className={styles.extraSummary}><div><strong>{model.extraWork.totalCents==null?"—":formatEuro(model.extraWork.totalCents)}</strong><small>{COPY.extraWorkCurrent}</small></div><div><strong>{model.extraWork.marginCents==null?"—":formatEuro(model.extraWork.marginCents)}</strong><small>{COPY.quoteMargin}</small></div><div><strong>{model.extraWork.stopCents==null?"—":formatEuro(model.extraWork.stopCents)}</strong><small>{COPY.quoteStop}</small></div></div>}
        {model.extraWork.hourlyRateCents===null?<Hinweis ton="warn">{COPY.hourlyRateMissing}</Hinweis>:null}
        {(!handy || exactOpen) && <label className={styles.extraSelect}><span>{COPY.extraWorkPart}</span><select value={extraItem} onChange={event=>{
          const itemId=event.currentTarget.value;
          setExtraItem(itemId); handy?.onSelectItem(itemId); chooseExtraCatalog(extraCatalog,itemId);
        }}>{model.extraWork.items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        <fieldset className={styles.extraCatalog}><legend>{COPY.extraWorkActivity}</legend>{model.extraWork.catalog.map(entry=><button type="button" key={entry.id} aria-pressed={extraCatalog===entry.id} onClick={()=>chooseExtraCatalog(entry.id,extraItem)}><b>{entry.name}</b><small>{COPY.minuteShort(entry.standardMinutes)}</small></button>)}</fieldset>
        {(!handy || exactOpen) && model.extraWork.stepMinutes&&model.extraWork.maxMinutes?<><label className={styles.timeExact}><span>{COPY.exact}</span><input type="number" value={extraMinutes||""} min={model.extraWork.stepMinutes} max={model.extraWork.maxMinutes} step={model.extraWork.stepMinutes} onChange={event=>setExtraMinutes(event.currentTarget.valueAsNumber||0)}/><small>{COPY.minuteShort(extraMinutes)}</small></label><input className={styles.timeRange} type="range" aria-label={COPY.otherDuration} value={extraMinutes} min={model.extraWork.stepMinutes} max={model.extraWork.maxMinutes} step={model.extraWork.stepMinutes} onChange={event=>setExtraMinutes(event.currentTarget.valueAsNumber)}/><small>{COPY.stepMinutes(model.extraWork.stepMinutes)}</small></>:null}
        {!handy && model.extraWork.totalCents===0?<Hinweis>{COPY.noExtraWork}</Hinweis>:null}{extraError?<Hinweis ton="warn">{extraError}</Hinweis>:null}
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
