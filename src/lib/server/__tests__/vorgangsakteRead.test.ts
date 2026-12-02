import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthorizationSnapshot } from '@/lib/server/authorization';
import { leseObjektVerlauf } from '@/lib/server/objektVerlauf';
import { leseVorgangsakte } from '@/lib/server/vorgangsakteRead';

const leser = vi.hoisted(() => ({
  auftrag: vi.fn(),
  execute: vi.fn(),
  transaction: vi.fn(),
  rechte: vi.fn(),
  fotos: vi.fn(),
  rechnungen: vi.fn(),
  stornobelege: vi.fn(),
  mapStorno: vi.fn(),
  wareneingang: vi.fn(),
}));

vi.mock('@/lib/server/orderCardRead', () => ({ readLiveOrderCard: leser.auftrag }));
vi.mock('@/lib/server/privilegedDb', () => ({ withPrivilegedTenantTransaction: leser.transaction }));
vi.mock('@/lib/server/authorization', () => ({ hasAuthorizationArea: leser.rechte }));
vi.mock('@/lib/server/evidenceRead', () => ({ readOrderEvidenceBatch: leser.fotos }));
vi.mock('@/lib/server/commands/immutableInvoiceCommand', () => ({ readCreateInvoiceReceipts: leser.rechnungen,
  readCancellationInvoiceReceipts: leser.stornobelege, mapInvoiceCancellationReceipt: leser.mapStorno }));
vi.mock('@/lib/server/quoteGoodsContextPort', () => ({ readQuoteGoodsSummaries: leser.wareneingang }));

describe('Vorgangsakte', () => {
  const auth = { tenantId: 'TEST-vorgangsakte' } as AuthorizationSnapshot;
  const id = 'f04812f0-d9ab-40ab-9001-bc3d71b0e665';

  beforeEach(() => {
    vi.resetAllMocks();
    leser.transaction.mockImplementation((_auth, work) => work({ execute: leser.execute }));
  });

  it('nennt bei einem Ereignis ohne Login die App als Akteur', async () => {
    leser.auftrag.mockResolvedValue({ code: 'OK' });
    leser.execute.mockResolvedValue([{ id: 'TEST-EREIGNIS', zeit: '2026-12-01T09:00:00Z', art: 'ORDER_INTAKE_CREATED_V1',
      login: null, name: null, grund: null, betrag: null }]);
    await expect(leseObjektVerlauf(auth, { typ: 'auftrag', id }, { eingang: vi.fn(), kv: vi.fn(), kunde: vi.fn() })).resolves.toMatchObject({
      code: 'OK', zeilen: [{ id: 'TEST-EREIGNIS', akteur: 'App', text: 'Auftrag angelegt' }],
    });
  });

  it.each([[true, null], [false, 'buchhaltung'], [true, 'zahlungen'], [true, 'buchhaltung']] as const)('Rechnungsbelege: Preisrecht %s, Geldbereich %s', async (preise, geldbereich) => {
    const geldrecht = preise && geldbereich !== null;
    leser.rechte.mockImplementation((_auth, bereich) => (preise && bereich === 'preise') || bereich === geldbereich);
    const leserecht = { ...auth, permissions: preise ? ['perm_view_prices'] : [] } as AuthorizationSnapshot;
    leser.auftrag.mockResolvedValue({ code: 'OK', data: {
      customerName: 'TEST Kundin', orderNumber: 'TEST-A1', items: [{ name: 'TEST Teil', extraWork: [] }],
      commercialQuote: preise ? { quoteId: 'TEST-KV-ID', quoteNumber: 'TEST-KV-NR' } : undefined,
    } });
    leser.rechnungen.mockResolvedValue([{ invoice_id: 'TEST-RE-ID', invoice_number: 'TEST-RE-NR', tenant_id: auth.tenantId, integrity_ok: true, current_status: 'cancelled' }]);
    leser.stornobelege.mockResolvedValue([{ invoice_id: 'TEST-RE-ID' }]);
    leser.mapStorno.mockReturnValue({ cancellationNumber: 'TEST-STORNO-NR' });
    leser.wareneingang.mockResolvedValue([{ orderId: id, location: 'TEST Regal' }]);
    const bild = { targets: [{ targetType: 'ORDER_ITEM', targetId: 'TEST-TEIL' }], recordedAt: '2026-12-01T08:00:00Z' };
    leser.fotos.mockResolvedValue(new Map([[id, { code: 'OK', data: [
      { ...bild, source: 'ORDER_STATION_ATTACHMENT', sourceId: 'TEST-FOTO-1' },
      { ...bild, source: 'ORDER_INTAKE_ATTACHMENT', sourceId: 'TEST-FOTO-2' },
    ] }]]));
    const ports = {
      verlauf: () => Promise.resolve({ code: 'OK' as const, zeilen: [] }),
      grund: () => Promise.resolve({ code: 'OK' as const, grund: null }),
      originale: () => Promise.resolve({ code: 'OK' as const, originale: [
        { id: 'TEST-DATEI', itemId: 'TEST-EINGANG', name: 'TEST Lieferschein', secured: true },
      ] }),
    };
    const akte = await leseVorgangsakte(leserecht, id, ports);
    if (akte.code !== 'OK' || !akte.unterlagen) throw Error(`TEST Akte: ${akte.code}`);
    expect(akte.kopf?.satz).toContain('Lagerort TEST Regal');
    expect(akte.unterlagen.map(verweis => verweis.art)).toEqual([
      'auftrag', ...(preise ? ['kv'] : []), ...(geldrecht ? ['rechnung', 'storno'] : []), 'foto', 'foto', 'original',
    ]);
    expect(akte.unterlagen.find(verweis => verweis.art === 'storno')).toEqual(geldrecht
      ? expect.objectContaining({ zusatz: 'TEST-STORNO-NR', ziel: { typ: 'storno', id: 'TEST-RE-ID' } }) : undefined);
    expect(leser.rechnungen).toHaveBeenCalledTimes(geldrecht ? 1 : 0);
    expect(leser.stornobelege).toHaveBeenCalledTimes(geldrecht ? 1 : 0);
    expect(akte.unterlagen.filter(verweis => verweis.art === 'foto').map(verweis => verweis.ziel)).toEqual([
      { typ: 'ORDER_STATION_ATTACHMENT', id: 'TEST-FOTO-1' }, { typ: 'ORDER_INTAKE_ATTACHMENT', id: 'TEST-FOTO-2' },
    ]);
    leser.fotos.mockRejectedValueOnce(Error('TEST Fotoleser'));
    const rest = await leseVorgangsakte(leserecht, id, ports);
    expect(rest).toMatchObject({ code: 'OK', quellenFehlen: ['Fotos'] });
    expect(rest.unterlagen?.map(verweis => verweis.art)).not.toContain('foto');
    if (geldrecht) {
      leser.stornobelege.mockResolvedValueOnce([]);
      const ohneStorno = await leseVorgangsakte(leserecht, id, ports);
      expect(ohneStorno).toMatchObject({ code: 'OK', quellenFehlen: ['Rechnungen'] });
      expect(ohneStorno.unterlagen?.map(verweis => verweis.art)).not.toContain('storno');
    }
  });
});
