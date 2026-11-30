import { PgDialect } from 'drizzle-orm/pg-core';
import { expect, it, vi } from 'vitest';
import type { AuthorizationSnapshot } from '@/lib/server/authorization';
import type { PrivilegedTenantTransaction } from '@/lib/server/privilegedDb';
import type { PackageSwitchValues } from '@/modules/fundament/public';
import { ordneZuInTransaction, verbindeTransferInTransaction } from '../geldZuordnung';

vi.mock('@/db', () => ({ db: { transaction: vi.fn() } }));
vi.mock('@/lib/server/privilegedDb', () => ({
  withTenantSavepoint: (tx: PrivilegedTenantTransaction, work: (nested: PrivilegedTenantTransaction) => Promise<unknown>) => work(tx),
}));
const sperreLieferantenrechnung: Parameters<typeof ordneZuInTransaction>[3] = async () => ({
  code: 'OK', data: { bruttoCents: 9500, version: 1 },
});

const clientEventId = '6aeec940-93cd-4e56-b0e0-b251287fb498';
const bewegungId = '65a336a5-cb7c-48c3-bfc1-102dea0ef924';
const rechnungId = 'b5a14ef1-1885-4ac1-86ca-90ca3a7e2ba0';
const auth: AuthorizationSnapshot = {
  tenantId: 'TEST-i04a', userId: clientEventId, displayName: 'TEST Buchhaltung',
  active: true, role: 'buero', areas: ['zahlungen'], permissions: [], packageSwitches: { p4_geld: true } as PackageSwitchValues,
};
const auftrag = (betragCents: number) => ({ clientEventId, von: { typ: 'bewegung', id: bewegungId, expectedRestCents: 9500 },
  teile: [{ zielTyp: 'lieferantenrechnung', zielId: rechnungId, art: 'zahlung', betragCents, expectedVersion: 1 }] } as const);
const bewegung = (betrag: string) => ({ betrag, tag: '2026-11-30', waehrung: 'EUR', empfaengerkreis: 'buchhaltung', isTest: true });

it('weist eine eingehende Bewegung vor der Zuordnung zurück', async () => {
  const execute = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([bewegung('9500')]);
  await expect(ordneZuInTransaction({ execute } as unknown as PrivilegedTenantTransaction, auth, auftrag(9500), sperreLieferantenrechnung))
    .resolves.toEqual({ code: 'VALIDATION_ERROR' });
  expect(execute).toHaveBeenCalledTimes(4);
});

it.each([[8000, 'teilzahlung'], [9500, 'zahlung']] as const)('leitet bei %s Cent die Buchungsart %s ab', async (betragCents, art) => {
  const execute = vi.fn()
    .mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([bewegung('-9500')])
    .mockResolvedValueOnce([{ cents: '0', anzahl: '0' }]).mockResolvedValueOnce([{ cents: '0', anzahl: '0' }])
    .mockResolvedValueOnce([{ id: rechnungId, vorgangId: clientEventId, position: 1, betragCents: String(betragCents), art }]);
  await expect(ordneZuInTransaction({ execute } as unknown as PrivilegedTenantTransaction, auth, auftrag(betragCents), sperreLieferantenrechnung))
    .resolves.toMatchObject({ code: 'OK', restCents: 9500 - betragCents, replayed: false, zuordnungen: [{ art }] });
  expect(new PgDialect().sqlToQuery(execute.mock.calls[6][0]).params).toContain(art);
});

it.each(['11699', '11701'])('weist eine Kartenauszahlung von 11700 Cent bei einem Bankeingang von %s Cent ohne Buchung zurück', async (bankbetrag) => {
  const execute = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{
      ...bewegung('-11700'), quelleId: 'TEST-Karte', quellenArt: 'karte', art: 'anbieterauszahlung',
    }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{
      ...bewegung(bankbetrag), quelleId: 'TEST-Bank', quellenArt: 'bank', art: 'eingang',
    }]);

  await expect(verbindeTransferInTransaction({ execute } as unknown as PrivilegedTenantTransaction, auth, {
    clientEventId, abgangBewegungId: bewegungId, zugangBewegungId: rechnungId, betragCents: 11699,
  })).resolves.toEqual({ code: 'VALIDATION_ERROR' });
  expect(execute).toHaveBeenCalledTimes(6);
});

it('findet dieselbe Umbuchung bei großgeschriebenen Kennungen wieder', async () => {
  const zeilen = [bewegungId, rechnungId].map((id, index) => ({
    id, bewegungId: id, vorgangId: clientEventId, position: index + 1, betragCents: '11700',
    zielTyp: 'transfer', zielId: clientEventId, art: 'umbuchung',
    wirksamAm: '2026-11-30', buchungstag: '2026-11-30', stornoVon: null,
  }));
  const execute = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce(zeilen)
    .mockResolvedValueOnce([]).mockResolvedValueOnce([bewegung('-11700')])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([bewegung('11700')]);

  await expect(verbindeTransferInTransaction({ execute } as unknown as PrivilegedTenantTransaction, auth, {
    clientEventId: clientEventId.toUpperCase(),
    abgangBewegungId: bewegungId.toUpperCase(),
    zugangBewegungId: rechnungId.toUpperCase(),
    betragCents: 11700,
  })).resolves.toMatchObject({ code: 'OK', vorgangId: clientEventId, replayed: true });
  expect(execute).toHaveBeenCalledTimes(6);
});
