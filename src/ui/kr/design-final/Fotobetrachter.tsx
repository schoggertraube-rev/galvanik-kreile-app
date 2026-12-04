'use client';

import Image from 'next/image';
import { useRef } from 'react';
import { Dialog } from '../Dialog';
import { Icon } from '../Icon';
import styles from './GlasDialog.module.css';
import { ORDER_CARD_PHOTO_COPY as copy } from '@/ui/ordersCopy';

type FotoProps = {
  titel: string;
  src?: string;
  original?: string;
  position: number;
  anzahl: number;
  laedt: boolean;
  meldung?: string;
  waehlen: (position: number) => void;
  schliessen: () => void;
  bildfehler: () => void;
};

/** Ein Bildbetrachter für die bereits freigegebenen Originale. Rechte, Reihenfolge und Freigabedauer liefert der Aufrufer. */
export function Fotobetrachter({ titel, src, original, position, anzahl, laedt, meldung, waehlen, schliessen, bildfehler }: FotoProps) {
  const kontakt = useRef<{ id: number; x: number; y: number } | null>(null);
  function blaettern(ziel: number) {
    if (!laedt && ziel >= 0 && ziel < anzahl && ziel !== position) waehlen(ziel);
  }
  return <Dialog titel={titel} groesse="breit" onSchliessen={schliessen}>
    <div className={styles.fotobetrachter} role="group" aria-label={copy.galerie} tabIndex={0}
      onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        blaettern(position + (event.key === 'ArrowRight' ? 1 : -1));
      }}>
      <div className={styles.bildflaeche}
        onPointerDown={event => {
          if (!event.isPrimary || event.pointerType === 'mouse') { kontakt.current = null; return; }
          kontakt.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerCancel={() => { kontakt.current = null; }}
        onPointerUp={event => {
          const start = kontakt.current;
          kontakt.current = null;
          if (!start || start.id !== event.pointerId) return;
          const dx = event.clientX - start.x;
          if (Math.abs(dx) >= 44 && Math.abs(dx) > 1.4 * Math.abs(event.clientY - start.y)) {
            blaettern(position + (dx < 0 ? 1 : -1));
          }
        }}>
        {src ? <Image key={src} src={src} alt={titel} width={1200} height={900}
          unoptimized draggable={false} referrerPolicy="no-referrer" onError={bildfehler} />
          : <div role="status">{laedt ? copy.laedt : meldung || copy.nichtVerfuegbar}
              {!laedt && <button type="button" onClick={() => waehlen(position)}>{copy.neuLaden}</button>}</div>}
      </div>
      {anzahl > 1 && <div className={styles.bildnavigation}>
        <button type="button" aria-label={copy.vorher} disabled={laedt || position === 0} onClick={() => blaettern(position - 1)}><Icon name="back" /></button>
        <span aria-live="polite" aria-atomic="true">{copy.zaehler(position + 1, anzahl)}</span>
        <button type="button" aria-label={copy.nachher} disabled={laedt || position === anzahl - 1} onClick={() => blaettern(position + 1)}><Icon name="arrow" /></button>
      </div>}
      {original && <a className={styles.bildoriginal} href={original} target="_blank" rel="noopener noreferrer">{copy.original}</a>}
    </div>
  </Dialog>;
}
