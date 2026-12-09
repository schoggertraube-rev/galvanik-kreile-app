"use client";

import { useEffect, useState, type ReactNode } from "react";
import { normaliseOrderPositionUnit, orderPositionUnitLabel } from "@/lib/orderPositionContract";
import { ORDER_CARD_TEMPLATE_COPY as COPY } from "@/ui/ordersCopy";
import { FeststandBlatt, FeststandHandy, HandyBlattgriff, HandySymbol, HandyZurueck } from "@/ui/kr/design-final/FeststandHandy";
import type { OrderItemTeilmeldung } from "@/lib/orderPositionContract";
import styles from "./orders.module.css";
import { Verlauf } from "@/ui/kr";
import type { OrderCardItem, OrderCardModel } from "../server/types";
import type { OrderRecordModel, OrderRecordRead } from "./OrderTemplateTools";


function VerlaufInhalt({ readRecord, onRetry }: { readRecord?: OrderRecordRead; onRetry: () => void }) {
  const [result, setResult] = useState<OrderRecordModel | "loading" | "error">("loading");
  useEffect(() => {
    if (!readRecord) return;
    let current = true;
    void readRecord().then(answer => {
      if (current) setResult(answer.code === "OK" ? answer.data : "error");
    }, () => { if (current) setResult("error"); });
    return () => { current = false; };
  }, [readRecord]);
  if (!readRecord || result === "error") return <p role="alert">{COPY.unavailable} {readRecord && <button type="button" onClick={onRetry}>{COPY.handy.nachladen}</button>}</p>;
  if (result === "loading") return <p role="status">{COPY.loading}</p>;
  return <>{result.missingSources.map(source => <p key={source} role="status">{COPY.recordSourceMissing(source)}</p>)}
    {result.history.length ? <Verlauf eintraege={result.history.map(entry => ({
      key: entry.id, zeit: new Date(entry.at).toLocaleString("de-DE", {dateStyle:"short",timeStyle:"short"}),
      text: [entry.actor, entry.text, entry.reason].filter(Boolean).join(" · "), icon: "clock",
    }))}/> : <p>{COPY.recordEmpty}</p>}</>;
}

function HandyVerlauf({ readRecord, version, korrektur }: {
  readRecord?: OrderRecordRead;
  version: number;
  korrektur?: { onOpen: () => void; disabled: boolean };
}) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  return <details className="orderhistory" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{COPY.tabs.history}<HandySymbol name="ChevronRight"/></summary>
    {open && <div>
      <VerlaufInhalt key={version + "-" + attempt} readRecord={readRecord} onRetry={() => setAttempt(n => n + 1)}/>
      {korrektur && <button className="glass positionskorrektur" type="button" disabled={korrektur.disabled} onClick={korrektur.onOpen}>
        {COPY.positionReport.correct}
      </button>}
    </div>}
  </details>;
}

export function HandyPositionsmeldung({ card, item, onSelect, onClose, onFinish, disabled, reason, termin, dringend,
  photo, onOpenPhoto, galerie, readRecord, feedback, tools, terminArt, onReport, onCorrect }: {
  card: OrderCardModel;
  item?: OrderCardItem;
  onSelect: (id: string) => void;
  onClose: () => void;
  onFinish?: (id: string) => void;
  onCorrect?: () => void;
  onReport?: (id:string, meldung:OrderItemTeilmeldung) => Promise<boolean>;
  galerie?: ReactNode;
  disabled: boolean;
  reason?: string | null;
  termin: string;
  terminArt: string;
  dringend: boolean;
  photo?: ReactNode;
  onOpenPhoto?: () => void;
  readRecord?: OrderRecordRead;
  feedback: ReactNode;
  tools: ReactNode;
}) {
  const [bereich,setBereich] = useState<"karte"|"positionen"|"exakt">("karte");
  const [art,setArt] = useState<"gut"|"nacharbeit"|"ausschuss">("gut");
  const [entwurf,setEntwurf] = useState<{itemId:string;menge:number}|null>(null);
  const [grund,setGrund] = useState("");
  const [fehler,setFehler] = useState("");
  const unit = normaliseOrderPositionUnit(item?.unit);
  const zahl = new Intl.NumberFormat("de-DE");
  const stand = card.teilmeldungsstaende?.find(entry => entry.itemId===item?.id);
  const offen = item?.finished ? 0 : (stand?.offen ?? item?.quantity ?? 0);
  const gut = stand?.gut ?? (item?.finished ? item.quantity : 0);
  const ausschuss = card.scrapReports?.find(entry => entry.itemId===item?.id)?.quantity ?? 0;
  const stueck = unit ? orderPositionUnitLabel(unit) : item?.unit;
  const menge = item && entwurf?.itemId===item.id ? Math.min(offen,entwurf.menge) : offen;
  const teilbar = Boolean(onReport && Number.isSafeInteger(offen));
  const [verfahren,...ausfuehrung] = item?.surface.split(" · ") ?? [];
  function waehlen(id:string) { onSelect(id); setEntwurf(null); setArt("gut"); setGrund(""); setFehler(""); setBereich("karte"); }
  function mengeWaehlen(n:number) { if(item && Number.isFinite(n)) setEntwurf({itemId:item.id,menge:Math.min(offen,Math.max(1,Math.round(n)))}); }
  const melden = async () => {
    if(!item||disabled||item.finished!==false||menge<=0)return;
    if(art==="gut" && menge===offen && !stand?.meldungen?.length){onFinish?.(item.id);return;}
    if(!onReport)return;
    if(art==="ausschuss"&&!grund.trim()){setFehler(COPY.positionReport.reason);return;}
    const gebucht=await onReport(item.id,{gut:art==="gut"?menge:0,nacharbeit:art==="nacharbeit"?menge:0,ausschuss:art==="ausschuss"?menge:0,rueckgabe:0,
      ...(art==="ausschuss"?{ausschussgrund:grund.trim()}:{}),gesamtStueckzahl:stand?.gesamt??item.quantity});
    if(gebucht){setArt("gut");setEntwurf(null);setGrund("");setFehler("");}
  };
  const label=zahl.format(menge)+(art==="gut"?" fertig melden":art==="nacharbeit"?" in Nacharbeit":" als Ausschuss");
  return <FeststandHandy seite="card">
    {bereich==="positionen" && <FeststandBlatt name="positions" titel={COPY.handy.positionen} schliessen={()=>setBereich("karte")}>
      <div className="rows">{card.items.map(p=><button type="button" className="rowbtn" key={p.id} data-item-id={p.id} onClick={()=>waehlen(p.id)}><HandySymbol name="Layers3"/><span className="rowtext">{p.name}</span><small>{p.finished?COPY.handy.fertig:COPY.handy.offen}</small><HandySymbol name="ChevronRight"/></button>)}</div></FeststandBlatt>}
    {bereich==="exakt" && <FeststandBlatt name="exact" titel={COPY.handy.stueckzahl} schliessen={()=>setBereich("karte")} fuss={<button className="mainbtn" onClick={()=>setBereich("karte")}>{COPY.handy.uebernehmen}</button>}>
      <label className="field">{COPY.handy.stueckzahl}<input type="number" step={1} min={1} max={offen} value={menge} onChange={e=>mengeWaehlen(e.currentTarget.valueAsNumber)}/></label></FeststandBlatt>}
    {galerie}
    <HandyBlattgriff schliessen={onClose}/><header className="nav"><HandyZurueck onClick={onClose}/><div className="navcopy"><h1>{card.orderNumber}</h1><span className="meta">{COPY.handy.auftragsstatus}</span></div></header>
      <div className="body cardbody" data-order-id={card.id} data-item-id={item?.id}>
        {item && <><div className="identity"><button className={"photosmall " + styles.handyFotoflaeche} data-mit-foto={Boolean(photo)} type="button" aria-label={photo?COPY.showImage(item.name):onOpenPhoto?COPY.handy.fotoHinzufuegen:COPY.noPartPhoto} onClick={onOpenPhoto} disabled={!onOpenPhoto}>
          {photo?<>{photo}<small><HandySymbol name="Maximize2"/></small></>:<><HandySymbol name="Camera"/><small>{onOpenPhoto?COPY.handy.fotoHinzufuegen:COPY.noPartPhoto}</small></>}</button>
          <div><div className="partname" role="heading" aria-level={2}>{item.name}</div><p className="subline">{card.customerName} · {zahl.format(item.quantity)} {stueck}</p>
          {card.items.length>1&&<button className="position" type="button" aria-label={COPY.handy.position} onClick={()=>setBereich("positionen")}>{COPY.handy.positionsnummer(item.position,card.items.length)} <HandySymbol name="ChevronDown"/></button>}</div></div>
        <div className="facts"><div><span className="eyebrow">{COPY.handy.oberflaeche}</span><strong>{verfahren}</strong><small>{ausfuehrung.join(" · ")}</small></div><div><span className="eyebrow">{terminArt}</span><strong><b className={dringend?"duemark":undefined}>{termin}</b></strong></div></div></>}
        <section className="amountsummary"><div className="big">{item?zahl.format(offen):"—"} <small>{COPY.handy.offen}</small></div>
          <div className="meter" aria-hidden="true">{gut>0&&<i className="good" style={{flex:gut}}/>}{ausschuss>0&&<i className="bad" style={{flex:ausschuss}}/>}{offen>0&&<i className="rest" style={{flex:offen}}/>}</div>
          <p className="meta">{!item?COPY.handy.ohnePositionen:[gut>0&&zahl.format(gut)+" "+COPY.handy.gut,offen>0&&zahl.format(offen)+" "+COPY.handy.offen,ausschuss>0&&zahl.format(ausschuss)+" "+COPY.positionReport.scrap,Boolean(stand?.rueckgabe)&&zahl.format(stand!.rueckgabe)+" "+COPY.positionReport.returned].filter(Boolean).join(" · ")||COPY.handy.keineTeileGemeldet}</p>
          <HandyVerlauf key={card.id + "/" + item?.id} readRecord={readRecord} version={card.version}
            korrektur={onCorrect && stand?.meldungen?.length ? { onOpen: onCorrect, disabled } : undefined}/></section>{feedback}
      </div>
      <footer className="foot" id={`auftrag-${card.id}-melden`} tabIndex={-1}>
        {item && item.finished===false && offen>0 && <>
          {teilbar && <div className="resultline" role="group" aria-label={COPY.handy.ergebnis}>{(["gut","nacharbeit","ausschuss"] as const).map(a=><button type="button" key={a} data-ergebnis={a} aria-pressed={a===art} onClick={()=>{setArt(a);setFehler("");}}>{a==="gut"?COPY.positionReport.good:a==="nacharbeit"?COPY.positionReport.rework:COPY.positionReport.scrap}</button>)}</div>}
          {art==="ausschuss"&&<label className="field">{COPY.positionReport.reason}<input value={grund} required onChange={e=>setGrund(e.target.value)}/></label>}
          <div className="thumbqty"><div className="scrub" style={{"--fill": (offen<=1?100:100*(menge-1)/(offen-1))+"%"} as import("react").CSSProperties}>
            <div className="scrubhead"><span>{stueck==="Stück"?COPY.handy.stueckzahl:COPY.handy.menge}</span><button type="button" aria-label={COPY.handy.genaueMenge} disabled={!teilbar||offen<=1} onClick={()=>setBereich("exakt")}><b>{zahl.format(menge)}</b></button></div>
            <input type="range" aria-label={COPY.handy.stueckzahl} min={teilbar?1:offen} max={offen} step={1} value={menge} disabled={!teilbar||offen<=1} onChange={e=>mengeWaehlen(e.currentTarget.valueAsNumber)}/></div></div></>}
        {(fehler||reason)&&<p className="meta" role="status">{fehler||reason}</p>}
        {item?.finished && card.items.some(p=>p.finished===false)?<button className="mainbtn" type="button" onClick={()=>setBereich("positionen")}><HandySymbol name="ArrowRight"/>{COPY.handy.offenePositionWaehlen}</button> :
          item && onFinish && <button type="button" className="mainbtn" disabled={disabled||item.finished!==false||offen<=0} onClick={()=>void melden()}><HandySymbol name="Check"/>{item.finished?COPY.handy.fertig:label}</button>}
        {tools}
      </footer>
  </FeststandHandy>;
}
