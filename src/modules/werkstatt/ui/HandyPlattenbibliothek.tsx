"use client";
import { useContext, useRef, useState, type CSSProperties } from "react";
import { FeststandHandy, HandyNavigation, HandySymbol } from "@/ui/kr/design-final/FeststandHandy";
import { useLangdruck } from "@/ui/kr/design-final/useLangdruck";
import type { WerkstattViewPorts, WorkshopOrderCard } from "../server/types";
import { WORKSHOP_TEMPLATE_COPY as COPY } from "@/ui/werkstattCopy";

const stationen = {alle:"Alle",eingang:"Eingang",galvanik:"Galvanik",ausgang:"Ausgang"} as const;
type Station = keyof typeof stationen;
const hues = ["#dae5d0","#cfdfde","#d3d9e4","#ead8cc","#ded7ad"];
const number = new Intl.NumberFormat("de-DE");

export function HandyPlattenbibliothek({ auftraege, station, onStation, ports, terminFuer }: {
  auftraege: WorkshopOrderCard[]; station: Station; onStation:(station:Station)=>void; ports:WerkstattViewPorts; terminFuer:(auftrag:WorkshopOrderCard)=>string
}) {
  const nav=useContext(HandyNavigation), rack=useRef<HTMLDivElement>(null),hold=useLangdruck();
  const start=useRef<{id:number;x:number;y:number}|null>(null);
  const [selected,setSelected]=useState(()=>typeof window==="undefined"?"":new URL(window.location.href).searchParams.get("platte")??""), [offset,setOffset]=useState(0),[toolsAt,setToolsAt]=useState<number|null>(null);
  const index=Math.max(0,auftraege.findIndex(o=>o.id===selected)), current=auftraege[index],total=auftraege.length;
  const choose=(i:number)=>{if(total)setSelected(auftraege[(i+total)%total].id);setToolsAt(null);};
  const open = (order: WorkshopOrderCard, focus?: Parameters<WerkstattViewPorts["onOpenOrder"]>[1]) => {
    setToolsAt(null);
    ports.onOpenOrder(order.id, focus, order.erstesTeil?.id);
  };
  const meldeschritt = current?.station === "galvanik"
    ? current.kundenantwortOffen ? "extra-work-approval" : "report"
    : undefined;
  const next = (order: WorkshopOrderCard) => order.station === "fertig" && order.ausgabeFrei === true
    ? ports.onOpenGoodsOut(order.id)
    : open(order, meldeschritt);
  const showTools=(y:number)=>{const rect=rack.current?.closest(".screen")?.getBoundingClientRect();if(rect)setToolsAt(Math.max(84,Math.min(rect.height-80,y-rect.top+66)));};
  const quick = toolsAt!==null && current ? <div className="quickshade" onClick={()=>setToolsAt(null)}>
    <div className="quicktools" role="group" aria-label={COPY.holdForTools} style={{top:toolsAt}} onClick={e=>e.stopPropagation()}>
      {([["report","Melden","CheckCheck"],["extra-work","Mehrarbeit","Timer"],["work-time","AZ","Clock3"]] as const).map(([mode,text,symbol])=><button key={mode} className="glass" type="button" onClick={()=>open(current,mode)}><HandySymbol name={symbol}/>{text}</button>)}
    </div></div>:undefined;
  return <FeststandHandy seite="library" werkzeuge={quick}>
    <header className="nav"><div className="navcopy"><h1 className="libtitle">{COPY.library}</h1></div><span className="meta">{total} · {stationen[station]}</span></header>
    {current ? <><div ref={rack} className={"rack"+(offset?" drag":"")} role="region" aria-label={COPY.handyFeststand.bibliothek}
      onKeyDown={e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();choose(index+(e.key==="ArrowRight"?1:-1));}}}
      onPointerDown={e=>{if(e.isPrimary && e.button===0)start.current={id:e.pointerId,x:e.clientX,y:e.clientY};}}
      onPointerMove={e=>{const s=start.current;if(!s||s.id!==e.pointerId||toolsAt!==null||total<2)return;const dx=e.clientX-s.x;
        if(Math.abs(dx)>8 && Math.abs(dx)>Math.abs(e.clientY-s.y)){hold.stop();e.currentTarget.setPointerCapture(e.pointerId);setOffset(Math.max(-.96,Math.min(.96,-dx/Math.max(105,e.currentTarget.clientWidth*.44))));}}}
      onPointerCancel={()=>{start.current=null;setOffset(0);hold.stop();}}
      onPointerUp={e=>{const s=start.current;start.current=null;hold.stop();setOffset(0);if(!s)return;
        if(toolsAt!==null){const b=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLButtonElement>(".quicktools button");if(b){hold.sperreKlick();b.click();}return;}
        const dx=e.clientX-s.x;if(total>1&&Math.abs(dx)>30&&Math.abs(dx)>Math.abs(e.clientY-s.y)){hold.sperreKlick();choose(index-Math.sign(dx));}}}>
      {auftraege.map((o,i)=>{let d=(i-index+total)%total;if(d>total/2||(total===2&&index===1&&d===1))d-=total;
        const delta=d-offset,mag=Math.abs(delta),shift=Math.min(mag,1)*.374+Math.min(Math.max(mag-1,0),1)*.103;
        const urgent=Boolean(o.kurzfrist)||o.risk==="red"||o.risk==="blocked", due=terminFuer(o);
        const parts=o.plattenPositionen??[], part=o.erstesTeil, photo=o.foto&&ports.teilefoto?.(o.foto);
        return <button key={o.id} className={"cover"+(i===index?" current":"")+(urgent?" urgent":"")} data-order-id={o.id} type="button"
          aria-label={(i===index?COPY.handyFeststand.oeffnen:COPY.handyFeststand.auswaehlen)+" · "+o.customerName+" · "+o.title+" · "+due}
          style={{"--sleeve":hues[i%5],"--offset":(Math.sign(delta)*100*shift)+"cqw","--angle":(-Math.sign(delta)*Math.min(mag,1)*69)+"deg","--size":1-Math.min(mag,3)*.086,"--layer":Math.round(120-20*mag),"--depth":Math.min(2,mag),opacity:mag>2.5?0:1} as CSSProperties}
          onPointerDown={e=>{const y=e.clientY;hold.begin(e,i===index?()=>showTools(y):undefined);}}
          onPointerMove={hold.beiBewegung} onContextMenu={e=>e.preventDefault()}
          onClick={e=>{if(hold.klickErlaubt(e.detail===0)){if(i===index)open(o);else choose(i);}}}>
          <span className="spine">{(urgent?((i===0?"Vorrang · ":"")+due):o.customerName)?.toLocaleUpperCase("de")}</span>
          <span className="sleeve"><span className="capline"><b>{o.customerName}</b><span>{o.orderNumber}</span></span>
            <span className="coverid">{photo&&<span className="coverphoto">{photo}</span>}<span className="covername">{part?.name||o.title}</span>
              {parts.length>1?<span className="coverparts">{parts.map(p=><span key={p.id}>{p.quantity!=null?number.format(p.quantity)+" × ":""}{p.name}</span>)}</span>:part?.quantity!=null&&<small className="printtotal">{number.format(part.quantity)} {part.unit||""}</small>}</span>
            <span className="coverfacts"><span className="printfact"><small>{COPY.handyFeststand.oberflaeche}</small><b>{o.surfaceRequested||"—"}</b></span><span className="printfact"><small>{o.dueLabel}</small><b className={urgent?"duemark":undefined}>{due}</b></span>
              <span className="griphint"><HandySymbol name="Fingerprint"/>{COPY.holdForTools}</span></span>
          </span></button>;})}
    </div><div className="focusinfo" aria-live="polite"><div className="workstatus"><strong>{COPY.handyFeststand.offen(current.offenePositionen??"—")}</strong><small>{current.plattenPositionen?.length?COPY.handyFeststand.positionen(current.plattenPositionen.length):""}</small></div>
      <button className="libnext" type="button" onClick={()=>next(current)}><span><small>{COPY.nextStep}</small><b>{meldeschritt === "extra-work-approval" ? COPY.recordCustomerReply : meldeschritt === "report" ? COPY.handyFeststand.fertigMelden : current.naechsterSchritt || COPY.openOrder}</b></span><HandySymbol name="ArrowRight"/></button></div></>:
      <div className="body flow"><p className="meta">{COPY.noOrders}</p></div>}
    <div className="libdock"><nav className="stations" aria-label={COPY.stationPicker}>{(Object.keys(stationen) as Station[]).map(s=><button key={s} type="button" aria-pressed={s===station} onClick={()=>{setToolsAt(null);onStation(s);}}>{stationen[s]}</button>)}</nav>
      <button type="button" className="captureplus" aria-label={COPY.handyFeststand.eingang} onClick={ports.onScanOrder}><HandySymbol name="Plus"/></button>
      <button type="button" className="iconbutton" aria-label={COPY.handyFeststand.menue} onClick={e=>nav?.menue(e.currentTarget)}><HandySymbol name="Ellipsis"/></button></div>
  </FeststandHandy>;
}
