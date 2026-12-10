"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ORDER_CARD_TEMPLATE_COPY as COPY } from "@/ui/ordersCopy";
import { FeststandBlatt, HandySymbol } from "@/ui/kr/design-final/FeststandHandy";
import { kameraMiniatur } from "@/ui/kr/Kamera";
import { Positionskamera, type Positionsaufnahme } from "@/ui/kr/Positionskamera";
import { GlasDialog } from "@/ui/kr/design-final/GlasDialog";
import type { OrderCardModel } from "../server/types";

type Bild = NonNullable<OrderCardModel["partPhotos"]>[number];
type OriginalErkennungsbeleg = NonNullable<Positionsaufnahme["beleg"]>;
type Versuch = {id:string; itemId:string};
type Auftrag = {file:File; versuch:Versuch; meldung?:string};
export type TeilefotoSpeichern = (file:File, versuch:Versuch) => Promise<{code:string; message?:string; erkennungsbeleg?:OriginalErkennungsbeleg}>;
export type TeilefotoBelegLesen = (intakeItemId: string, fileId: string, orderId: string) => Promise<{ erkennungsbeleg?: OriginalErkennungsbeleg } | null>;
const T = COPY.handy;

async function fotografiere(quelle: HTMLVideoElement | null, zeigeVorschau: (url: string | null) => void): Promise<File> {
  if (!quelle || quelle.readyState < 2 || !quelle.videoWidth || !quelle.videoHeight) {
    throw new Error("Kamera ist noch nicht bereit · bitte kurz warten.");
  }
  const bild = document.createElement("canvas");
  const massstab = Math.min(1, 1600 / Math.max(quelle.videoWidth, quelle.videoHeight));
  bild.width = Math.max(1, Math.round(quelle.videoWidth * massstab));
  bild.height = Math.max(1, Math.round(quelle.videoHeight * massstab));
  const kontext = bild.getContext("2d");
  if (!kontext) throw new Error("Foto konnte nicht aufgenommen werden. Code: INTAKE_CAMERA_CANVAS_UNAVAILABLE.");
  kontext.drawImage(quelle, 0, 0, bild.width, bild.height);
  zeigeVorschau(kameraMiniatur(bild));
  const blob = await new Promise<Blob | null>(resolve => bild.toBlob(resolve, "image/jpeg", 0.8));
  if (!blob) throw new Error("Foto konnte nicht gesichert werden. Code: INTAKE_CAMERA_BLOB_UNAVAILABLE.");
  const jetzt = new Date();
  return new File([blob], "Foto-" + jetzt.toISOString().replace(/[:.]/g, "-") + ".jpg", {
    type: blob.type, lastModified: jetzt.getTime(),
  });
}

export function HandyTeilegalerie({titel,bilder,renderBild,speichern,leseBeleg,schliessen,feststand,nurKamera=false}:{
  titel:string; bilder:Bild[]; renderBild?:(bild:Bild)=>ReactNode; speichern?:TeilefotoSpeichern;
  leseBeleg?: TeilefotoBelegLesen;
  schliessen:()=>void; feststand:boolean; nurKamera?:boolean;
}) {
  const [kamera,setKamera]=useState(false),[index,setIndex]=useState(0);
  const [offen, setOffen] = useState(0);
  const [bestaetigteIds, setBestaetigteIds] = useState<Set<string>>(() => new Set());
  const [fehler, setFehler] = useState<Auftrag[]>([]);
  const [formatfehler, setFormatfehler] = useState(false);
  const [vorschau, setVorschau] = useState<string | null>(null);
  const [letzte, setLetzte] = useState<{
    id: string; url: string; stand: Positionsaufnahme["stand"]; beleg?: OriginalErkennungsbeleg;
  }>();
  const [lesung, setLesung] = useState<{
    id: string; stand: "laedt" | "bereit" | "fehler"; beleg?: OriginalErkennungsbeleg;
  }>();
  const lokaleUrl = useRef<string | null>(null);
  const band = useRef<HTMLDivElement>(null);
  useEffect(() => () => { if (lokaleUrl.current) URL.revokeObjectURL(lokaleUrl.current); }, []);
  const aktuell = Math.min(index, Math.max(0, bilder.length - 1));
  // bilder kommt aus genau einer Position. Ein nachgeladener Serverbeleg zählt nur einmal.
  const gesichert = new Set([...bilder.map(bild => bild.receiptId), ...bestaetigteIds]);
  const serverbild = letzte ? bilder.find(bild => bild.receiptId === letzte.id) : bilder.find(bild => bild.intakeItemId);
  const id = letzte?.id ?? serverbild?.receiptId;
  const beleg = letzte?.beleg ?? (lesung?.id === id ? lesung?.beleg : undefined);
  const bild = letzte ? <Image src={letzte.url} alt={T.letzteAufnahme} width={1080} height={810} unoptimized/>
    : serverbild && renderBild?.(serverbild);

  async function belegLesen() {
    if (beleg || !leseBeleg || !serverbild?.intakeOrderId || !serverbild.intakeItemId) return;
    const { receiptId, intakeItemId, intakeOrderId } = serverbild;
    setLesung({id: receiptId, stand: "laedt"});
    try {
      const quittung = await leseBeleg(intakeItemId, receiptId, intakeOrderId);
      setLesung({id: receiptId, stand: quittung ? "bereit" : "fehler", beleg: quittung?.erkennungsbeleg});
    } catch {
      setLesung({id: receiptId, stand: "fehler"});
    }
  }
  const aufnahme: Positionsaufnahme | undefined = vorschau ? {
    bild: <Image src={vorschau} alt={T.letzteAufnahme} width={160} height={160} unoptimized />,
    anzahl: gesichert.size, stand: "speichert", ansehen: () => {},
  } : id && bild ? {
    bild, anzahl: gesichert.size, stand: gesichert.has(id) ? "gespeichert" : letzte?.stand ?? "speichert",
    beleg, lesung: lesung?.id === id ? lesung.stand : undefined, ansehen: belegLesen,
  } : undefined;

  async function buchen(eintrag: Auftrag) {
    if (!speichern) return;
    const dateiId = eintrag.versuch.id;
    const aktualisiere = (stand: Positionsaufnahme["stand"], beleg?: OriginalErkennungsbeleg) =>
      setLetzte(alt => alt?.id === dateiId ? {...alt, stand, beleg} : alt);
    aktualisiere("speichert");
    setOffen(n => n + 1);
    try {
      // Die vorhandene Outbox legt jede Datei vor dem Versand ab.
      const ergebnis = await speichern(eintrag.file, eintrag.versuch);
      if (ergebnis.code === "OK") {
        setBestaetigteIds(alt => new Set(alt).add(dateiId));
        aktualisiere("gespeichert", ergebnis.erkennungsbeleg);
      } else {
        aktualisiere(ergebnis.code === "PENDING" ? "vorgemerkt" : "fehler");
        setFehler(alt => [...alt, {...eintrag, meldung: ergebnis.message ?? T.fotoFehler}]);
      }
    } catch (ursache) {
      aktualisiere("fehler");
      setFehler(alt => [...alt, {...eintrag, meldung: ursache instanceof Error ? ursache.message : T.fotoFehler}]);
    } finally {
      setOffen(n => n - 1);
    }
  }

  async function kameraAufnehmen(quelle: HTMLVideoElement | null) {
    try {
      return await fotografiere(quelle, setVorschau);
    } catch (ursache) {
      setVorschau(null);
      throw ursache;
    }
  }

  function einreihen(dateien: File[]) {
    setVorschau(null);
    const erlaubt = dateien.filter(file => ["image/jpeg", "image/png", "image/webp"].includes(file.type)
      && file.size > 0 && file.size <= 12 * 1024 * 1024);
    setFormatfehler(erlaubt.length !== dateien.length);
    const auftraege = erlaubt.map(file => ({file, versuch: {id: crypto.randomUUID(), itemId: crypto.randomUUID()}}));
    const neu = auftraege.at(-1);
    if (!neu) return;
    const url = URL.createObjectURL(neu.file);
    if (lokaleUrl.current) URL.revokeObjectURL(lokaleUrl.current);
    lokaleUrl.current = url;
    setLetzte({id: neu.versuch.id, url, stand: "speichert"});
    auftraege.forEach(eintrag => { void buchen(eintrag); });
  }
  function waehlen(i:number) {
    const ziel=band.current?.children[i] as HTMLElement|undefined;
    if(ziel && band.current){band.current.scrollLeft=i*band.current.clientWidth;setIndex(i);}
  }
  const status=<>{formatfehler&&<p role="alert">{T.fotoFormat}</p>}
    {fehler.filter(e=>!gesichert.has(e.versuch.id)).map(e=><div role="alert" key={e.versuch.id}><p>{e.file.name} · {e.meldung}</p>
      <button type="button" onClick={()=>{setFehler(f=>f.filter(x=>x.versuch.id!==e.versuch.id));void buchen(e);}}>{T.erneutSichern}</button></div>)}</>;
  const sucher = (nurKamera || kamera) && <Positionskamera titel={titel} schliessen={nurKamera ? schliessen : () => setKamera(false)}
    fotografiere={kameraAufnehmen}
    einreihen={einreihen} status={status} aufnahme={aufnahme}/>;
  if (nurKamera) return sucher;
  const fotografie=<>{bilder.length>0?<><div ref={band} className="teilegalerieBand" aria-label={T.fotos}
    onScroll={e=>{const b=e.currentTarget;if(b.clientWidth)setIndex(Math.round(b.scrollLeft/b.clientWidth));}}>
    {bilder.map((bild,i)=><figure key={bild.receiptId} aria-label={T.fotoAnzahl(i+1,bilder.length)}>{Math.abs(i-aktuell)<=1&&renderBild?.(bild)}</figure>)}</div>
    <div className="teilegalerieWahl"><button type="button" disabled={aktuell===0} aria-label={T.bildZurueck} onClick={()=>waehlen(aktuell-1)}><HandySymbol name="ChevronLeft"/></button>
    <span>{T.fotoAnzahl(aktuell+1,bilder.length)}</span><button type="button" disabled={aktuell+1>=bilder.length} aria-label={T.bildWeiter} onClick={()=>waehlen(aktuell+1)}><HandySymbol name="ChevronRight"/></button></div></>:<p className="meta">{T.leereGalerie}</p>}
    {!kamera&&<div aria-live="polite">{offen>0&&T.fotoSpeichern}{status}</div>}
    {sucher}</>;
  const fuss=speichern&&<button type="button" className="glass teilegalerieHinzufuegen" onClick={()=>setKamera(true)}><HandySymbol name="Camera"/>{COPY.addPartPhoto}</button>;
  return feststand?<FeststandBlatt name="gallery" titel={titel} untertitel={bilder.length?T.fotoAnzahl(aktuell+1,bilder.length):T.fotos} schliessen={schliessen} fuss={fuss}>{fotografie}</FeststandBlatt>:
    <GlasDialog offen titel={titel} ansicht="blatt" schliessenText={T.zurueck} oeffner={null} onSchliessen={schliessen} fuss={fuss}>{fotografie}</GlasDialog>;
}
