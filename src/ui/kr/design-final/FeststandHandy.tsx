"use client";
import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useHydrated } from "@/hooks/useHydrated";
import { WORKSHOP_TEMPLATE_COPY } from "@/ui/werkstattCopy";
import { useBlattZurueck } from "./GlasDialog";
import symbole from "./werkstattHandySymbole.json";
import "./werkstattHandy619083f1.css";

type SymbolName = keyof typeof symbole;
export function HandySymbol({ name }: { name: SymbolName }) {
  return <i className="ic" aria-hidden="true" dangerouslySetInnerHTML={{ __html: symbole[name] }} />;
}
export function HandyZurueck({ onClick, label = "Zurück" }: { onClick: () => void; label?: string }) {
  return <button type="button" className="iconbutton" onClick={onClick} aria-label={label}><HandySymbol name="ChevronLeft"/></button>;
}
export const HandyNavigation = createContext<{start: () => void; menue: (button: HTMLButtonElement) => void} | null>(null);
export function useFeststandHandy(geraet: string) {
  const hydriert = useHydrated();
  return hydriert && geraet === "handy";
}
const Blattplatz=createContext<{ziel:HTMLDivElement|null; setzen:(name:string|null)=>void}|null>(null);

export function HandyBlattgriff({schliessen, gesperrt = false}: {schliessen: () => void; gesperrt?: boolean}) {
  const start = useRef<{id:number; x:number; y:number} | null>(null);
  const gezogen = useRef(false);
  return <button type="button" className="blattgriff" aria-label={WORKSHOP_TEMPLATE_COPY.handyFeststand.zurueck}
    disabled={gesperrt}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      gezogen.current = false;
      start.current = {id:event.pointerId, x:event.clientX, y:event.clientY};
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const p = start.current;
      if (p?.id !== event.pointerId) return;
      const dy = Math.max(0,event.clientY-p.y);
      event.currentTarget.style.setProperty("--zug", Math.min(14,dy / 4)+"px");
    }}
    onPointerCancel={event => {start.current=null; event.currentTarget.style.removeProperty("--zug");}}
    onPointerUp={event => {
      const p=start.current;
      start.current=null;
      event.currentTarget.style.removeProperty("--zug");
      if (!p || p.id!==event.pointerId) return;
      const dy=event.clientY-p.y, dx=Math.abs(event.clientX-p.x);
      gezogen.current=Math.max(Math.abs(dy),dx)>8;
      if (dy>=44 && dy>dx) schliessen();
    }}
    onClick={event => {if (event.detail===0 || !gezogen.current) schliessen(); gezogen.current=false;}}><i aria-hidden="true"/></button>;
}

export function FeststandBlatt({name,titel,untertitel,schliessen,kopf,children,fuss,busy}:{
  name:string;titel:string;untertitel?:string;schliessen:()=>void;kopf?:ReactNode;children:ReactNode;fuss?:ReactNode;busy?:boolean;
}) {
  const platz=useContext(Blattplatz),id=useId(),dialog=useRef<HTMLDivElement>(null);
  const setzen=platz?.setzen, ziel=platz?.ziel;
  useBlattZurueck(Boolean(ziel),dialog,()=>{if(busy)return false;schliessen();},true);
  useLayoutEffect(()=>{if(!setzen||!ziel)return;
    const ausloeser=document.activeElement instanceof HTMLElement?document.activeElement:null;
    setzen(name);dialog.current?.focus({preventScroll:true});
    return ()=>{setzen(null);ausloeser?.focus({preventScroll:true});};
  },[name,setzen,ziel]);
  return ziel ? createPortal(<div className="view feststandBlatt" ref={dialog} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}
    onKeyDown={e=>{if(e.key==="Escape"&&!busy){e.preventDefault();e.stopPropagation();schliessen();}}}>
    <HandyBlattgriff schliessen={schliessen} gesperrt={busy}/>
    <header className="nav"><HandyZurueck onClick={()=>{if(!busy)schliessen();}}/><div className="navcopy"><h1 id={id}>{titel}</h1>{untertitel&&<span className="meta">{untertitel}</span>}</div>{kopf}</header>
    <div className="body flow">{children}</div>{fuss&&<footer className="foot">{fuss}</footer>}
  </div>,ziel):null;
}

export function FeststandHandy({ seite, children, werkzeuge }: {
  seite: string; children: ReactNode; werkzeuge?: ReactNode;
}) {
  const [ziel,setZiel]=useState<HTMLDivElement|null>(null),[blatt,setBlatt]=useState<string|null>(null);
  return <div data-werkstatt-feststand="" aria-label={WORKSHOP_TEMPLATE_COPY.handyFeststand.werkstatt}>
    <section className={"screen"+(werkzeuge ? " quickopen" : "")+(blatt?" sheetopen":"")} data-page={blatt??seite} data-origin={blatt?seite:undefined}
      style={{"--atelier":"url('/design/station-galvanik-morning-normal-fbb3ec2d.webp')"} as CSSProperties}>
      <div className={blatt?"contextback kartenhintergrund":"view"} aria-label={WORKSHOP_TEMPLATE_COPY.handyFeststand.werkstatt} inert={Boolean(blatt)}><Blattplatz.Provider value={{ziel,setzen:setBlatt}}>{children}</Blattplatz.Provider></div>{werkzeuge}<div ref={setZiel} className="blattplatz"/>
    </section>
  </div>;
}
