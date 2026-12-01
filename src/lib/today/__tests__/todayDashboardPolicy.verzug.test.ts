import { describe, expect, it } from 'vitest';
import { fertigtermin } from '@/modules/orders/public';
import { deriveOrderGuidance } from '../todayDashboardPolicy';

const kalender = { betriebsruhe: new Set(['2026-12-24']), versandpufferArbeitstage: 1, knappAbArbeitstagen: 2 };

describe('Verzug in Dein Tag', () => {
  it.each([
    ['pickup', '2026-12-23', '2026-12-23'],
    ['pickup', '2026-12-22', '2026-12-23'],
    ['shipping', '2026-12-23', '2026-12-28'],
    ['shipping', '2026-12-28', '2026-12-23'],
  ] as const)('folgt dem Fertigtermin für %s bei Termin %s am %s', (handoverMode, dueDate, heute) => {
    const terminStand = fertigtermin({ dueDate, handoverMode }, kalender, heute);
    const auftrag = { dueDate: terminStand?.fertigtermin ?? '', terminStand, risk: 'green', station: 'galvanik', status: 'galvanik' };
    expect(deriveOrderGuidance(auftrag, heute)?.reason === 'overdue').toBe(terminStand?.stufe === 'ueberfaellig');
  });

  it('meldet bei fehlender Betriebsruhe keinen Verzug aus dem Lieferdatum', () => {
    const dueDate = '2026-12-22';
    const heute = '2026-12-23';
    const terminStand = fertigtermin({ dueDate, handoverMode: 'shipping' }, { ...kalender, betriebsruhe: null }, heute);
    expect(deriveOrderGuidance({ dueDate, terminStand, risk: 'unknown', station: 'fertig', status: 'fertig' }, heute)).toBeNull();
  });
});
