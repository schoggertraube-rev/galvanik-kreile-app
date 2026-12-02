'use client';

import { useEffect, useRef, type PointerEvent } from 'react';

export function useLangdruck() {
  const start = useRef<{ id: number; x: number; y: number; toleranz: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const sperre = useRef(false);
  function stop() {
    if (start.current) clearTimeout(start.current.timer);
    start.current = null;
  }
  useEffect(() => stop, []);
  return {
    begin(event: PointerEvent, ausloesen?: () => void) {
      stop();
      sperre.current = false;
      if (!ausloesen || !event.isPrimary || event.button !== 0) return;
      const stil = getComputedStyle(event.currentTarget);
      const dauer = parseFloat(stil.getPropertyValue('--kr-arbeit-haltedauer'));
      const toleranz = parseFloat(stil.getPropertyValue('--kr-arbeit-gestentoleranz'));
      if (!Number.isFinite(dauer) || !Number.isFinite(toleranz)) return;
      start.current = { id: event.pointerId, x: event.clientX, y: event.clientY, toleranz, timer: setTimeout(() => {
        sperre.current = true;
        stop();
        ausloesen();
      }, dauer) };
    },
    beiBewegung(event: PointerEvent) {
      const anfang = start.current;
      if (anfang?.id === event.pointerId && Math.max(Math.abs(event.clientX - anfang.x), Math.abs(event.clientY - anfang.y)) > anfang.toleranz) stop();
    },
    stop,
    sperreKlick() { sperre.current = true; },
    klickErlaubt(tastatur: boolean) {
      const erlaubt = tastatur || !sperre.current;
      sperre.current = false;
      return erlaubt;
    },
  };
}
