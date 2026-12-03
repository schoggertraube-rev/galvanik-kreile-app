'use client';

/** Erweitert src/ui/kr/Auftragszeile.tsx und src/ui/kr/Zeile.tsx. */
import Image from 'next/image';
import { useRef } from 'react';
import type { PointerEvent, ReactNode } from 'react';
import styles from './Arbeitsliste.module.css';
import { useLangdruck } from './useLangdruck';

export type Arbeitslayout = 'werkstatt' | 'register' | 'nachrichten' | 'zahlungen';
export type Arbeitston = 'neutral' | 'offen' | 'fertig' | 'frist' | 'sperre';

export interface FallzeileModel {
  id: string;
  /** Stable selector for acceptance tests without changing the visible card. */
  testId?: string;
  groupLabel?: string;
  titel: string;
  meta?: ReactNode;
  detail?: ReactNode;
  zeit?: string;
  status?: { text: string; ton: Arbeitston };
  marken?: ReadonlyArray<{ id: string; label: string; ton: Arbeitston }>;
  bild?: { src: string; alt: string };
  ersatzsymbol?: ReactNode;
  hinweis?: { text: string; ton: Arbeitston };
  aktiv?: boolean;
  onOeffnen?: () => void;
  oeffnenLabel?: string;
  menue?: { label: string; symbol: ReactNode; onOeffnen: () => void };
  hauptaktion?: ReactNode;
  nebenaktion?: ReactNode;
  statusaktionen?: ReactNode;
  fuss?: ReactNode;
  /** Wischen öffnet denselben sichtbaren Aktionsweg wie der zugeordnete Knopf. */
  onWischLinks?: () => void;
  onWischRechts?: () => void;
}

function useZeilengesten({ menue, onWischLinks, onWischRechts }: FallzeileModel) {
  const start = useRef<{ id: number; x: number; y: number; weg: number } | null>(null);
  const langdruck = useLangdruck();

  return {
    beiDruck(event: PointerEvent<HTMLButtonElement>) {
      if (!event.isPrimary || event.pointerType === 'mouse' || (!menue && !onWischLinks && !onWischRechts)) {
        langdruck.begin(event);
        return;
      }
      const stil = getComputedStyle(event.currentTarget);
      const weg = parseFloat(stil.getPropertyValue('--kr-arbeit-wischweg'));
      const gestenTokensVorhanden = ['--kr-arbeit-haltedauer', '--kr-arbeit-gestentoleranz'].every(token => Number.isFinite(parseFloat(stil.getPropertyValue(token))));
      start.current = gestenTokensVorhanden && Number.isFinite(weg) ? { id: event.pointerId, x: event.clientX, y: event.clientY, weg } : null;
      langdruck.begin(event, !start.current || !menue ? undefined : () => {
        start.current = null;
        menue.onOeffnen();
      });
    },
    beiBewegung: langdruck.beiBewegung,
    beiLoslassen(event: PointerEvent<HTMLButtonElement>) {
      const anfang = start.current;
      if (!anfang || anfang.id !== event.pointerId) return;
      langdruck.stop();
      start.current = null;
      const horizontal = event.clientX - anfang.x;
      const vertikal = event.clientY - anfang.y;
      if (Math.abs(horizontal) < anfang.weg || Math.abs(horizontal) <= Math.abs(vertikal)) return;
      const callback = horizontal < 0 ? onWischLinks : onWischRechts;
      if (callback) {
        langdruck.sperreKlick();
        callback();
      }
    },
    stop() { langdruck.stop(); start.current = null; },
    klickErlaubt: langdruck.klickErlaubt,
  };
}

export function Fallzeile({ modell }: { modell: FallzeileModel }) {
  const { titel, bild, ersatzsymbol, meta, detail, zeit, status, marken, hinweis, aktiv, onOeffnen, menue } = modell;
  const zeilengesten = useZeilengesten(modell);
  const zeilenInhalt = <>
    {(bild || ersatzsymbol) && <span className={styles.bild}>{bild
      ? <Image src={bild.src} alt={bild.alt} width={65} height={65} unoptimized />
      : ersatzsymbol}</span>}
    <span className={styles.titel}>{titel}</span>
    {(marken?.length || meta || status || zeit) ? <span className={styles.metaZeile}>
      {(marken?.length || meta || status) ? <span className={styles.meta}>
        {!!marken?.length && <span className={styles.punkte}>{marken.map(marke => (
          <span key={marke.id} className={styles.punkt} data-ton={marke.ton} role="img" aria-label={marke.label} />
        ))}</span>}
        {meta && <span>{meta}</span>}
        {status && <span className={styles.status} data-ton={status.ton}>{status.text}</span>}
      </span> : null}
      {zeit && <span className={styles.zeit}>{zeit}</span>}
    </span> : null}
    {detail && <span className={styles.detail}>{detail}</span>}
  </>;

  return <li className={`${styles.zeile} kr-zeile`} data-testid={modell.testId} role={modell.groupLabel ? 'group' : undefined}
    aria-label={modell.groupLabel} data-aktiv={aktiv || undefined} data-ton={status?.ton}>
    <div className={styles.kopf}>
      {onOeffnen ? <button type="button" className={styles.oeffnen} aria-current={aktiv ? 'true' : undefined}
        aria-label={modell.oeffnenLabel}
        data-gesten={modell.onWischLinks || modell.onWischRechts || menue ? 'an' : undefined}
        onPointerDown={zeilengesten.beiDruck} onPointerMove={zeilengesten.beiBewegung}
        onPointerUp={zeilengesten.beiLoslassen} onPointerCancel={zeilengesten.stop}
        onContextMenu={event => { if (menue && event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerType === 'touch') event.preventDefault(); }}
        onClick={event => { if (zeilengesten.klickErlaubt(event.detail === 0)) onOeffnen(); }}>
        {zeilenInhalt}
      </button> : <div className={styles.oeffnen}>{zeilenInhalt}</div>}
      {menue && <button type="button" className={styles.menue} aria-label={menue.label} aria-haspopup="menu" onClick={menue.onOeffnen}>
        <span aria-hidden="true">{menue.symbol}</span>
      </button>}
    </div>
    {hinweis && <p className={styles.hinweis} data-ton={hinweis.ton}>{hinweis.text}</p>}
    {(modell.statusaktionen || modell.hauptaktion || modell.nebenaktion || modell.fuss) && <div className={styles.aktionen}>
      {modell.statusaktionen && <div className={styles.statusaktionen}>{modell.statusaktionen}</div>}
      {modell.hauptaktion && <div className={styles.hauptaktion}>{modell.hauptaktion}</div>}
      {modell.nebenaktion && <div className={styles.nebenaktion}>{modell.nebenaktion}</div>}
      {modell.fuss && <div className={styles.fuss}>{modell.fuss}</div>}
    </div>}
  </li>;
}

export function Arbeitsliste({ layout, eintraege, label, leer, busy = false }: {
  layout: Arbeitslayout;
  eintraege: readonly FallzeileModel[];
  label: string;
  leer?: ReactNode;
  busy?: boolean;
}) {
  return <section className={styles.rahmen} data-layout={layout} aria-label={label} aria-busy={busy || undefined}>
    {eintraege.length ? <ul className={styles.liste}>{eintraege.map(eintrag => <Fallzeile key={eintrag.id} modell={eintrag} />)}</ul> : leer}
  </section>;
}
