import { vi } from 'vitest';

/** jsdom stellt die Zeiger-Attribute der Browser-Ereignisse nicht bereit. */
export function simuliereZeiger(pointerType: 'mouse' | 'touch') {
  vi.useFakeTimers();
  document.documentElement.style.setProperty('--kr-arbeit-haltedauer', '450ms');
  document.documentElement.style.setProperty('--kr-arbeit-gestentoleranz', '9px');
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    readonly isPrimary = true;
    readonly pointerType = pointerType;

    constructor(type: string, init: PointerEventInit) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
    }
  });
}

export function setzeZeigerZurueck() {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty('--kr-arbeit-haltedauer');
  document.documentElement.style.removeProperty('--kr-arbeit-gestentoleranz');
}
