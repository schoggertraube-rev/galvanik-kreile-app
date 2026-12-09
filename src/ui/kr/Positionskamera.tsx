"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Check, ChevronLeft, CircleDashed, Maximize2 } from "lucide-react";
import type { IntakeCapture } from "@/modules/eingang/public";
import { ORDER_CARD_TEMPLATE_COPY } from "@/ui/ordersCopy";
import styles from "./Positionskamera.module.css";
import { GlasDialog } from "./design-final/GlasDialog";
import { oeffneRueckkamera } from "./Kamera";

type OriginalErkennungsbeleg = NonNullable<IntakeCapture["files"][number]["erkennungsbeleg"]>;

const texte = ORDER_CARD_TEMPLATE_COPY.handy;

export type Positionsaufnahme = {
  bild: ReactNode;
  anzahl: number;
  stand: "speichert" | "vorgemerkt" | "gespeichert" | "fehler";
  beleg?: OriginalErkennungsbeleg;
  lesung?: "laedt" | "bereit" | "fehler";
  ansehen: () => void;
};

function erkennungsstand(aufnahme: Positionsaufnahme) {
  if (aufnahme.beleg) {
    const namen: Record<string, string> = texte.erkennungsstatus;
    return namen[aufnahme.beleg.code] ?? aufnahme.beleg.code;
  }
  if (aufnahme.lesung === "laedt") return texte.belegLaedt;
  if (aufnahme.lesung === "fehler") return texte.belegNichtVerfuegbar;
  return aufnahme.stand === "gespeichert" ? texte.belegFehlt : texte.belegAusstehend;
}

export function Positionskamera({ titel, schliessen, einreihen, status, aufnahme, eingang, fotografiere }: {
  titel: string;
  schliessen: () => void;
  einreihen: (dateien: File[]) => void;
  fotografiere: (quelle: HTMLVideoElement | null) => Promise<File>;
  status: ReactNode;
  eingang?: {
    dokument: boolean;
    gesperrt: boolean;
    eingaben: ReactNode;
    ausloeser: RefObject<HTMLButtonElement | null>;
  };
  aufnahme?: Positionsaufnahme;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const auswahl = useRef<HTMLInputElement>(null);
  const ausloeserGesperrt = useRef(false);
  const [bereit, setBereit] = useState(false);
  const [fehler, setFehler] = useState("");
  const [fachOffen, setFachOffen] = useState(false);
  const [prueft, setPrueft] = useState(false);
  const fach = useRef<HTMLElement>(null);
  const miniatur = useRef<HTMLButtonElement>(null);
  const zurueck = useRef<HTMLButtonElement>(null);
  const gezogen = useRef(false);
  const ziehStart = useRef<number | null>(null);
  const [versuch, setVersuch] = useState(0);

  useEffect(() => {
    let aktiv = true;
    let stream: MediaStream | undefined;
    void oeffneRueckkamera().then(async quelle => {
      stream = quelle;
      if (!aktiv || !video.current) {
        quelle.getTracks().forEach(spur => spur.stop());
        return;
      }
      video.current.srcObject = quelle;
      await video.current.play();
      if (aktiv) setBereit(true);
    }).catch((ursache: unknown) => {
      if (aktiv) setFehler(ursache instanceof DOMException && ursache.name === "NotAllowedError"
        ? texte.kameraFreigeben : texte.kameraUnerreichbar);
    });
    return () => { aktiv = false; stream?.getTracks().forEach(spur => spur.stop()); };
  }, [versuch]);

  async function ausloesen() {
    if (!bereit || eingang?.gesperrt || prueft || fachOffen || ausloeserGesperrt.current) return;
    ausloeserGesperrt.current = true;
    const quelle = video.current;
    try {
      const bild = await fotografiere(quelle);
      if (quelle && quelle === video.current) einreihen([bild]);
    } catch (ursache) {
      if (quelle === video.current) setFehler(ursache instanceof Error ? ursache.message : texte.fotoFehler);
    } finally {
      ausloeserGesperrt.current = false;
    }
  }

  function zumSucher() {
    setPrueft(false);
    requestAnimationFrame(() => miniatur.current?.focus({preventScroll: true}));
  }

  function zurueckGehen() {
    if (prueft) { zumSucher(); return false; }
    if (fachOffen) { setFachOffen(false); return false; }
    schliessen();
  }

  const zaehler = aufnahme?.anzahl ? texte.gesichert(aufnahme.anzahl) : null;
  const speicherstand = aufnahme && (aufnahme.stand !== "gespeichert" || !zaehler)
    ? texte.originalstand[aufnahme.stand] : null;
  const bildstatus = [zaehler, speicherstand].filter(Boolean).join(" · ");
  const sucher = <div className={styles.sucher} data-eingang={eingang ? "true" : undefined}
    onKeyDown={event => {
      if (!eingang || event.key !== "Escape" || !fachOffen) return;
      event.stopPropagation();
      event.preventDefault();
      setFachOffen(false);
    }}>
      <div className={styles.live} hidden={prueft}>
        <video ref={video} muted playsInline autoPlay aria-label={texte.kamera}/>
        <div inert={fachOffen}>
          <div className={styles.kopf}>
            <span>{titel}</span>
            <button type="button" aria-label={texte.zurueck} onClick={zurueckGehen}>×</button>
          </div>
          <div className={styles.modus} role="group" aria-label={texte.aufnahmeart}>
            <button type="button" aria-pressed={!eingang?.dokument}>{texte.fotoModus}</button>
            <button type="button" disabled aria-pressed={Boolean(eingang?.dokument)}>{texte.dokumentModus}</button>
          </div>
          {(!bereit || fehler) && <div className={styles.hinweis} role="status">
            {fehler || texte.kameraLaden}
            {fehler && <button type="button" onClick={() => {
              setBereit(false); setFehler(""); setVersuch(n => n + 1);
            }}>{texte.kameraErneut}</button>}
          </div>}
          <div className={styles.meldung} aria-live="polite">
            {aufnahme && <button className={styles.bildzaehler} type="button" ref={miniatur}
              aria-label={texte.bildkontrolleOeffnen + " · " + bildstatus} onClick={() => {
                setPrueft(true);
                aufnahme.ansehen();
                requestAnimationFrame(() => zurueck.current?.focus({preventScroll: true}));
              }}>
              <span className={styles.miniatur} aria-hidden="true">{aufnahme.bild}<Maximize2 size={12}/></span>
              <span>{bildstatus}</span>
            </button>}
            {status}
          </div>
          <button type="button" className={styles.ausloeser} aria-label={texte.aufnehmen}
            ref={eingang?.ausloeser} data-spec-id={eingang ? "rein.ausloesen" : undefined}
            disabled={!bereit || eingang?.gesperrt} onClick={() => void ausloesen()}/>
        </div>
        {fachOffen && <button type="button" className={styles.fachHintergrund}
          aria-label={texte.eingabenSchliessen} onClick={() => setFachOffen(false)}/>}
        <section className={styles.fach} ref={fach} data-offen={fachOffen} aria-label={texte.eingaben}>
          <button type="button" className={styles.griff} aria-expanded={fachOffen}
            onPointerDown={event => {
              gezogen.current = false; ziehStart.current = event.clientY;
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={event => {
              if (ziehStart.current === null || !fach.current) return;
              const delta = event.clientY - ziehStart.current;
              const weg = fach.current.offsetHeight - event.currentTarget.offsetHeight;
              if (Math.abs(delta) > 6) gezogen.current = true;
              if (gezogen.current) {
                fach.current.style.setProperty("--fach-weg", Math.max(0, Math.min(weg, (fachOffen ? 0 : weg) + delta)) + "px");
              }
            }}
            onPointerUp={event => {
              if (ziehStart.current !== null && Math.abs(event.clientY - ziehStart.current) > 30) {
                gezogen.current = true;
                setFachOffen(event.clientY < ziehStart.current);
              }
              ziehStart.current = null; fach.current?.style.removeProperty("--fach-weg");
            }}
            onPointerCancel={() => { ziehStart.current = null; fach.current?.style.removeProperty("--fach-weg"); }}
            onClick={event => { if (!event.detail || !gezogen.current) setFachOffen(wert => !wert); }}>
            <i aria-hidden="true"/>{texte.eingaben}
          </button>
          <div className={styles.eingaben} inert={!fachOffen} aria-hidden={!fachOffen}>
            {eingang?.eingaben ?? <>
            <textarea aria-label={texte.notizFeld} disabled placeholder={texte.notizPlatzhalter}/>
            <button type="button" disabled>{texte.diktat}</button>
            <button type="button" onClick={() => auswahl.current?.click()}>{texte.dateiWaehlen}</button>
            </>}
          </div>
        </section>
        {!eingang && <input type="file" hidden ref={auswahl} multiple accept="image/jpeg,image/png,image/webp"
          onChange={event => {
            const dateien = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (dateien.length) { setFachOffen(false); einreihen(dateien); }
          }}/>}
      </div>
      {prueft && aufnahme && <section className={styles.kontrolle} aria-label={texte.bildkontrolle}>
        <div className={styles.originalBild}>{aufnahme.bild}</div>
        <div className={styles.bildFuss}>
          <dl className={styles.bildStatus} aria-live="polite">
            <div><dt>{texte.original}</dt><dd>
              {aufnahme.stand === "gespeichert" && <Check size={16} className={styles.quittiert} aria-hidden="true"/>}
              {texte.originalstand[aufnahme.stand]}</dd></div>
            <div><dt>{texte.erkennung}</dt><dd>
              {aufnahme.beleg?.code === "IN_KLAERUNG" && <CircleDashed size={16} className={styles.klaerung} aria-hidden="true"/>}
              {erkennungsstand(aufnahme)}</dd></div>
            {aufnahme.beleg?.art && <div><dt>{texte.erkannteArt}</dt><dd>{aufnahme.beleg.art}</dd></div>}
            {Boolean(aufnahme.beleg?.modelle.length) && <div><dt>{texte.erkanntesModell}</dt><dd>{aufnahme.beleg?.modelle.join(", ")}</dd></div>}
          </dl>
          <button type="button" className={styles.zumSucher} ref={zurueck} onClick={zumSucher}>
            <ChevronLeft size={16} aria-hidden="true"/>{texte.zumSucher}
          </button>
        </div>
      </section>}
    </div>;

  if (eingang) return sucher;
  return <GlasDialog offen titel={titel} ansicht="blatt" dataSpecId="kamera-c-position" zurueckZumFeststandBlatt
    kopfVerborgen schliessenText={texte.zurueck} oeffner={null} onSchliessen={zurueckGehen}>
    {sucher}
  </GlasDialog>;
}
