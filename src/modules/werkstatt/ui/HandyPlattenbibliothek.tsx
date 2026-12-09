"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { FeststandBlatt, FeststandHandy, HandySymbol } from "@/ui/kr/design-final/FeststandHandy";
import { useLangdruck } from "@/ui/kr/design-final/useLangdruck";
import type { WerkstattViewPorts, WorkshopOrderCard } from "../server/types";
import { WORKSHOP_TEMPLATE_COPY as COPY } from "@/ui/werkstattCopy";

const stationen = {alle:"Alle",eingang:"Eingang",galvanik:"Galvanik",ausgang:"Ausgang"} as const;
type Station = keyof typeof stationen;
const hues = ["#dae5d0","#cfdfde","#d3d9e4","#ead8cc","#ded7ad"];
const number = new Intl.NumberFormat("de-DE");
type Fokus = Parameters<WerkstattViewPorts["onOpenOrder"]>[1];
// IDs dienen dem bestehenden Öffnungsport und dem Rückweg, nicht der Anzeige.
type Auftrag = Pick<WorkshopOrderCard,
  "id" | "orderNumber" | "customerName" | "title" | "itemDescription" | "surfaceRequested" |
  "station" | "status" | "statusText" | "naechsterSchritt" | "dueDate" | "dueLabel" | "dueValue" |
  "risk" | "kurzfrist" | "foto" | "erstesTeil" | "plattenPositionen" | "offenePositionen" | "kundenantwortOffen"
>;
type Klickwege = Pick<WerkstattViewPorts, "teilefoto" | "onOpenOrder" | "onPrefetchOrder" | "onOpenGoodsOut" | "onOpenWip" | "onScanOrder">;

function merkePosition(orderId: string, itemId?: string) {
  try {
    const key = "kreile:werkstatt:position:" + orderId;
    if (itemId) window.sessionStorage.setItem(key, itemId);
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function HandyPlattenbibliothek({ auftraege, station, onStation, ports, terminFuer }: {
  auftraege: Auftrag[]; station: Station; onStation:(station:Station)=>void; ports:Klickwege; terminFuer:(auftrag:Auftrag)=>string
}) {
  const rack=useRef<HTMLDivElement>(null),hold=useLangdruck();
  const start=useRef<{id:number;x:number;y:number}|null>(null);
  const [selected,setSelected]=useState(()=>typeof window==="undefined"?"":new URL(window.location.href).searchParams.get("platte")??""), [offset,setOffset]=useState(0),[toolsAt,setToolsAt]=useState<number|null>(null);
  const index=Math.max(0,auftraege.findIndex(o=>o.id===selected)), current=auftraege[index],total=auftraege.length;
  const choose=(i:number)=>{if(total)setSelected(auftraege[(i+total)%total].id);setToolsAt(null);};
  const vorladen = ports.onPrefetchOrder;
  const sichtbarerAuftrag = current?.id;
  const sichtbarePosition = (current?.plattenPositionen?.length ?? 0) > 1 ? undefined : current?.erstesTeil?.id;
  useEffect(() => {
    if (sichtbarerAuftrag) vorladen?.(sichtbarerAuftrag, undefined, sichtbarePosition);
  }, [sichtbarerAuftrag, sichtbarePosition, vorladen]);

  const [positionsziel, setPositionsziel] = useState<{ orderId: string; fokus?: Fokus } | null>(null);
  const positionsauftrag = positionsziel && auftraege.find(auftrag => auftrag.id === positionsziel.orderId);
  const letztePosition = positionsauftrag ? merkePosition(positionsauftrag.id) : null;

  function open(auftrag: Auftrag, fokus?: Fokus) {
    setToolsAt(null);
    const { plattenPositionen, erstesTeil } = auftrag;
    if (plattenPositionen && plattenPositionen.length > 1) {
      setPositionsziel({ orderId: auftrag.id, fokus });
      return;
    }
    ports.onOpenOrder(auftrag.id, fokus, plattenPositionen?.[0]?.id ?? erstesTeil?.id);
  }

  const meldeschritt = current?.station === "galvanik"
    ? current.kundenantwortOffen ? "extra-work-approval" : current.offenePositionen ? "report" : undefined
    : undefined;
  const next = (auftrag: Auftrag) => auftrag.station === "fertig"
    ? ports.onOpenGoodsOut(auftrag.id)
    : open(auftrag, meldeschritt);
  const showTools=(y:number)=>{const rect=rack.current?.closest(".screen")?.getBoundingClientRect();if(rect)setToolsAt(Math.max(84,Math.min(rect.height-80,y-rect.top+66)));};
  const quick = toolsAt!==null && current ? <div className="quickshade" onClick={()=>setToolsAt(null)}>
    <div className="quicktools" role="group" aria-label={COPY.holdForTools} style={{top:toolsAt}} onClick={e=>e.stopPropagation()}>
      {([["report","Melden","CheckCheck"],["extra-work","Mehrarbeit","Timer"],["work-time","AZ","Clock3"]] as const).map(([mode,text,symbol])=>
        mode === "work-time" && (current.plattenPositionen?.length ?? 0) > 1
          ? <span key={mode} className="glass werkstattOffen">{COPY.handyFeststand.kommtNoch("AZ je Position")}</span>
          : <button key={mode} className="glass" type="button" onClick={()=>open(current,mode)}><HandySymbol name={symbol}/>{text}</button>)}
    </div></div>:undefined;
  return <FeststandHandy seite="library" werkzeuge={quick}>
    {positionsauftrag && positionsziel && <FeststandBlatt name="positions" titel={COPY.handyFeststand.positionWaehlen}
      untertitel={positionsauftrag.orderNumber} schliessen={() => setPositionsziel(null)}>
      <div className="rows">
        {positionsauftrag.plattenPositionen?.map(({ id, name, quantity, unit }, index) => (
          <button key={id} type="button" className="rowbtn" aria-current={id === letztePosition || undefined}
            onPointerDown={() => vorladen?.(positionsauftrag.id, positionsziel.fokus, id)}
            onFocus={() => vorladen?.(positionsauftrag.id, positionsziel.fokus, id)}
            onClick={() => {
              merkePosition(positionsauftrag.id, id);
              setPositionsziel(null);
              ports.onOpenOrder(positionsauftrag.id, positionsziel.fokus, id);
            }}>
            <span className="rowtext">{index + 1} · {name}</span>
            {quantity != null && <small>{number.format(quantity)}{unit ? " " + unit : ""}</small>}
            <HandySymbol name={id === letztePosition ? "Check" : "ChevronRight"}/>
          </button>
        ))}
      </div>
    </FeststandBlatt>}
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
        const { plattenPositionen = [], erstesTeil, foto } = o;
        const teilefoto = foto && ports.teilefoto?.(foto);
        return <button key={o.id} className={"cover"+(i===index?" current":"")+(urgent?" urgent":"")} data-order-id={o.id} type="button"
          aria-label={[i===index?COPY.handyFeststand.oeffnen:COPY.handyFeststand.auswaehlen,o.customerName,o.title,due].filter(Boolean).join(" · ")}
          style={{"--sleeve":hues[i%5],"--offset":(Math.sign(delta)*100*shift)+"cqw","--angle":(-Math.sign(delta)*Math.min(mag,1)*69)+"deg","--size":1-Math.min(mag,3)*.086,"--layer":Math.round(120-20*mag),"--depth":Math.min(2,mag),opacity:mag>2.5?0:1} as CSSProperties}
          onPointerDown={e=>{
            vorladen?.(o.id, undefined, plattenPositionen.length > 1 ? undefined : erstesTeil?.id);
            const y=e.clientY;
            hold.begin(e,i===index?()=>showTools(y):undefined);
          }}
          onPointerMove={hold.beiBewegung} onContextMenu={e=>e.preventDefault()}
          onClick={e=>{if(hold.klickErlaubt(e.detail===0)){if(i===index)open(o);else choose(i);}}}>
          <span className="spine">{(urgent && i!==index ? due : o.customerName)?.toLocaleUpperCase("de")}</span>
          <span className="sleeve"><span className="capline"><b>{o.customerName || <span className="werkstattOffen">{COPY.handyFeststand.kommtNoch("Kunde")}</span>}</b><span>{o.orderNumber}</span></span>
            <span className="coverid">{teilefoto ? <span className="coverphoto">{teilefoto}</span> :
              <small className="werkstattOffen">{COPY.handyFeststand.kommtNoch("Teilefoto")}</small>}
              <span className="covername">{plattenPositionen.length>1 ? o.title : erstesTeil?.name || o.title}</span>
              {plattenPositionen.length>1?<span className="coverparts">{plattenPositionen.map(({ id, quantity, name })=><span key={id}>{quantity!=null?number.format(quantity)+" × ":""}{name}</span>)}</span>:erstesTeil?.quantity!=null&&<small className="printtotal">{number.format(erstesTeil.quantity)} {erstesTeil.unit||""}</small>}</span>
            <span className="coverfacts">
              <span className="printfact"><small>{COPY.handyFeststand.oberflaeche}</small><b>{o.surfaceRequested || <span className="werkstattOffen">{COPY.handyFeststand.kommtNoch(COPY.handyFeststand.oberflaeche)}</span>}</b></span>
              {(!urgent || i===index) && <span className="printfact"><small>{o.dueLabel}</small><b className={urgent?"duemark":undefined}>{due}</b></span>}
              <span className="griphint"><HandySymbol name="Fingerprint"/>{COPY.holdForTools}</span></span>
          </span></button>;})}
    </div><div className="focusinfo" aria-live="polite"><div className="workstatus">
      {current.offenePositionen == null ? <small className="werkstattOffen">{COPY.handyFeststand.kommtNoch("Offene Positionen")}</small> : <strong>{COPY.handyFeststand.offen(current.offenePositionen)}</strong>}
      {current.plattenPositionen?.length ? <small>{COPY.handyFeststand.positionen(current.plattenPositionen.length)}</small> : null}
    </div>
      <button className="libnext" type="button" onClick={()=>next(current)}><span><small>{COPY.nextStep}</small><b>{meldeschritt === "extra-work-approval" ? COPY.recordCustomerReply : meldeschritt === "report" ? COPY.handyFeststand.fertigMelden : current.station === "fertig" ? COPY.openOrder : current.naechsterSchritt || COPY.openOrder}</b></span><HandySymbol name="ArrowRight"/></button>
      {current.station === "fertig" && <span className="werkstattOffen">{COPY.handyFeststand.kommtNoch("Teilabholung")}</span>}
    </div></>:
      <div className="body flow"><p className="meta">{COPY.noOrders}</p></div>}
    <div className="libdock"><nav className="stations" aria-label={COPY.stationPicker}>{(Object.keys(stationen) as Station[]).map(s=><button key={s} type="button" aria-pressed={s===station} onClick={()=>{setToolsAt(null);onStation(s);}}>{stationen[s]}</button>)}</nav>
      <button type="button" className="captureplus" aria-label={COPY.handyFeststand.eingang} onClick={ports.onScanOrder}><HandySymbol name="Plus"/></button>
      <button type="button" className="iconbutton" aria-label={COPY.handyFeststand.wip} onClick={ports.onOpenWip}><HandySymbol name="Layers3"/></button></div>
  </FeststandHandy>;
}
