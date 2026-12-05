"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ORDER_CARD_TEMPLATE_COPY as COPY } from "@/ui/ordersCopy";
import { FeststandBlatt, HandySymbol } from "@/ui/kr/design-final/FeststandHandy";
import { GlasDialog } from "@/ui/kr/design-final/GlasDialog";
import type { OrderCardModel } from "../server/types";

type Bild = NonNullable<OrderCardModel["partPhotos"]>[number];
type Versuch = {id:string; itemId:string};
type Auftrag = {file:File; versuch:Versuch; meldung?:string};
export type TeilefotoSpeichern = (file:File, versuch:Versuch) => Promise<{code:string; message?:string}>;
const T = COPY.handy;

function Teilekamera({schliessen, einreihen, beschaeftigt, status}:{
  schliessen:()=>void; einreihen:(files:File[])=>void; beschaeftigt:boolean; status:ReactNode;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const auswahl = useRef<HTMLInputElement>(null), nativ = useRef<HTMLInputElement>(null);
  const [kamera,setKamera] = useState<"start"|"bereit"|"fehlt">("start");
  useEffect(() => {
    let aktiv=true, stream:MediaStream|undefined;
    async function starten() {
      try {
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:1920},height:{ideal:1080}},audio:false});
        if(!aktiv || !video.current) {stream.getTracks().forEach(track=>track.stop());return;}
        video.current.srcObject=stream;
        await video.current.play();
        if(aktiv)setKamera("bereit");
      } catch {if(aktiv)setKamera("fehlt");}
    }
    void starten();
    return ()=>{aktiv=false;stream?.getTracks().forEach(track=>track.stop());};
  },[]);
  const aufnahme = () => {
    const quelle=video.current;
    if(kamera!=="bereit" || !quelle?.videoWidth) {nativ.current?.click();return;}
    const bild=document.createElement("canvas");
    bild.width=quelle.videoWidth;bild.height=quelle.videoHeight;
    const ctx=bild.getContext("2d");
    if(!ctx){setKamera("fehlt");return;}
    ctx.drawImage(quelle,0,0);
    bild.toBlob(blob=>{if(blob)einreihen([new File([blob],"Foto-"+Date.now()+".jpg",{type:"image/jpeg"})]);else setKamera("fehlt");},"image/jpeg",.9);
  };
  return <GlasDialog offen titel={T.kamera} ansicht="blatt" schliessenText={T.fotosAnsehen} oeffner={null} onSchliessen={schliessen}
    fuss={<div className="teilekameraDock">
      <button type="button" onClick={()=>auswahl.current?.click()}>{T.speicher}</button>
      <button type="button" className="teileAusloeser" aria-label={T.aufnehmen} disabled={kamera==="start"} onClick={aufnahme}><span/></button>
      <button type="button" onClick={schliessen}>{T.fotosAnsehen}</button>
    </div>}>
    <div className="teilekameraBild" data-kamera={kamera}><video ref={video} muted playsInline autoPlay aria-label={T.kamera}/>
      {kamera!=="bereit" && <p role="status">{kamera==="start"?T.kameraLaden:T.kameraFehlt}</p>}
      {kamera==="fehlt"&&<button type="button" onClick={()=>nativ.current?.click()}>{T.nativeKamera}</button>}</div>
    <input type="file" hidden ref={nativ} accept="image/*" capture="environment" onChange={e=>{einreihen(Array.from(e.target.files??[]));e.target.value="";}}/>
    <input type="file" hidden ref={auswahl} multiple accept="image/jpeg,image/png,image/webp" onChange={e=>{einreihen(Array.from(e.target.files??[]));e.target.value="";}}/>
    <div aria-live="polite">{beschaeftigt&&T.fotoSpeichern}{status}</div>
  </GlasDialog>;
}

export function HandyTeilegalerie({titel,bilder,renderBild,speichern,schliessen,feststand}:{
  titel:string; bilder:Bild[]; renderBild?:(bild:Bild)=>ReactNode; speichern?:TeilefotoSpeichern;
  schliessen:()=>void; feststand:boolean;
}) {
  const [kamera,setKamera]=useState(false),[index,setIndex]=useState(0);
  const [offen,setOffen]=useState(0),[gesichert,setGesichert]=useState(0);
  const [fehler,setFehler]=useState<Auftrag[]>([]),[formatfehler,setFormatfehler]=useState(false);
  const kette=useRef(Promise.resolve()),band=useRef<HTMLDivElement>(null);
  const aktuell=Math.min(index,Math.max(0,bilder.length-1));
  function buchen(eintrag:Auftrag) {
    if(!speichern)return;
    setOffen(n=>n+1);
    kette.current=kette.current.then(async()=>{
      try {
        const erg=await speichern(eintrag.file,eintrag.versuch);
        if(erg.code!=="OK")throw Error(erg.message??T.fotoFehler);
        setGesichert(n=>n+1);
      } catch(err) {
        setFehler(alt=>[...alt,{...eintrag,meldung:err instanceof Error?err.message:T.fotoFehler}]);
      } finally {setOffen(n=>n-1);}
    });
  }
  function einreihen(files:File[]) {
    const erlaubt=(f:File)=>["image/jpeg","image/png","image/webp"].includes(f.type)&&f.size>0&&f.size<=12*1024*1024;
    setFormatfehler(files.some(f=>!erlaubt(f)));
    for(const file of files.filter(erlaubt))buchen({file,versuch:{id:crypto.randomUUID(),itemId:crypto.randomUUID()}});
  }
  function waehlen(i:number) {
    const ziel=band.current?.children[i] as HTMLElement|undefined;
    if(ziel && band.current){band.current.scrollLeft=i*band.current.clientWidth;setIndex(i);}
  }
  const status=<>{gesichert>0&&<p role="status">{T.gesichert(gesichert)}</p>}{formatfehler&&<p role="alert">{T.fotoFormat}</p>}
    {fehler.map(e=><div role="alert" key={e.versuch.id}><p>{e.file.name} · {e.meldung}</p>
      <button type="button" onClick={()=>{setFehler(f=>f.filter(x=>x.versuch.id!==e.versuch.id));buchen(e);}}>{T.erneutSichern}</button></div>)}</>;
  const fotografie=<>{bilder.length>0?<><div ref={band} className="teilegalerieBand" aria-label={T.fotos}
    onScroll={e=>{const b=e.currentTarget;if(b.clientWidth)setIndex(Math.round(b.scrollLeft/b.clientWidth));}}>
    {bilder.map((bild,i)=><figure key={bild.receiptId} aria-label={T.fotoAnzahl(i+1,bilder.length)}>{Math.abs(i-aktuell)<=1&&renderBild?.(bild)}</figure>)}</div>
    <div className="teilegalerieWahl"><button type="button" disabled={aktuell===0} aria-label={T.bildZurueck} onClick={()=>waehlen(aktuell-1)}><HandySymbol name="ChevronLeft"/></button>
    <span>{T.fotoAnzahl(aktuell+1,bilder.length)}</span><button type="button" disabled={aktuell+1>=bilder.length} aria-label={T.bildWeiter} onClick={()=>waehlen(aktuell+1)}><HandySymbol name="ChevronRight"/></button></div></>:<p className="meta">{T.leereGalerie}</p>}
    {!kamera&&<div aria-live="polite">{offen>0&&T.fotoSpeichern}{status}</div>}
    {kamera&&<Teilekamera schliessen={()=>setKamera(false)} einreihen={einreihen} beschaeftigt={offen>0} status={status}/>}</>;
  const fuss=speichern&&<button type="button" className="glass teilegalerieHinzufuegen" onClick={()=>setKamera(true)}><HandySymbol name="Camera"/>{COPY.addPartPhoto}</button>;
  return feststand?<FeststandBlatt name="gallery" titel={titel} untertitel={bilder.length?T.fotoAnzahl(aktuell+1,bilder.length):T.fotos} schliessen={schliessen} busy={offen>0} fuss={fuss}>{fotografie}</FeststandBlatt>:
    <GlasDialog offen titel={titel} ansicht="blatt" schliessenText={T.zurueck} oeffner={null} onSchliessen={schliessen} schliesstGesperrt={offen>0} fuss={fuss}>{fotografie}</GlasDialog>;
}
