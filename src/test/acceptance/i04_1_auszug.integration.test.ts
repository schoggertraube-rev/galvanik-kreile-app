// @vitest-environment node
import { sql } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const tenant = vi.hoisted(() => 'TEST-ablauf-i04-' + globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant', () => ({ KREILE_TENANT_SLUG: tenant }));

import { full, withSession } from '../../../e2e/ablauf/replayHarness';
import { resolveAuthorization } from '@/lib/server/authorization';
import { withPrivilegedTenantTransaction } from '@/lib/server/privilegedDb';
import { erfasseBewegungenInTransaction, nummeriereAuszugsbewegungen } from '@/modules/accounting/server-public';

it('bewahrt Auszugsbeträge, wiederholte Zeilen und getrennte Buchungstage', async () => {
  const login = await withSession(full, resolveAuthorization);
  if (!login.ok || !login.data.packageSwitches) throw Error('TEST_I04_AUTH');
  const auth = { ...login.data, packageSwitches: { ...login.data.packageSwitches, p4_geld: true } };
  const zurueckrollen = new Error('TEST_I04_ROLLBACK');

  await expect(withPrivilegedTenantTransaction(auth, async tx => {
    const [{ id: quelleId }] = await tx.execute<{ id: string }>(sql`
      INSERT INTO public.quellen_register (tenant_id, art, bezeichnung, is_test)
      VALUES (${tenant}, 'bank', 'TEST Auszugsschreiber', true) RETURNING id::text
    `);
    const [{ id: auszugId }] = await tx.execute<{ id: string }>(sql`
      INSERT INTO public.geld_auszug (tenant_id, quelle_id, original_sha256, format, import_status, client_event_id, is_test)
      VALUES (${tenant}, ${quelleId}::uuid, ${'a'.repeat(64)}, 'csv_profil', 'gelesen', ${crypto.randomUUID()}::uuid, true) RETURNING id::text
    `);
    const erfasseTeil = (zeilen: ReturnType<typeof nummeriereAuszugsbewegungen>) =>
      erfasseBewegungenInTransaction(tx, auth, { quelleId, auszugId, zeilen });
    const erfasse = (zeilen: Parameters<typeof nummeriereAuszugsbewegungen>[0]) =>
      erfasseTeil(nummeriereAuszugsbewegungen(zeilen));
    const eingang = {
      art: 'umsatz', buchungstag: '2026-11-30', valuta: '2026-12-01', betragCents: 12000, waehrung: 'EUR', referenz: 'TEST-B1',
    } as const;
    const [bewegungId] = (await erfasse([eingang])).neu;
    expect(bewegungId).toEqual(expect.any(String));
    expect(await erfasse([eingang])).toEqual({ neu: [], wiederholt: [bewegungId], konflikte: [] });

    const gleichHoherEingang = { ...eingang, referenz: null, betragCents: 5000 };
    const gleicheZeilen = nummeriereAuszugsbewegungen([
      { ...gleichHoherEingang, eintragRef: '2' }, { ...gleichHoherEingang, eintragRef: '3' },
    ]);
    const [erste] = (await erfasseTeil(gleicheZeilen.slice(0, 1))).neu;
    const [zweite] = (await erfasseTeil(gleicheZeilen.slice(1))).neu;
    expect(erste).toEqual(expect.any(String));
    expect(zweite).toEqual(expect.any(String));
    expect(zweite).not.toBe(erste);
    expect(await erfasseTeil(gleicheZeilen.slice(1))).toEqual({ neu: [], wiederholt: [zweite], konflikte: [] });
    expect(await erfasseTeil(gleicheZeilen)).toEqual({ neu: [], wiederholt: [erste, zweite], konflikte: [] });

    const abweichendeZeile = { ...eingang, betragCents: 12100 };
    const abweichung = await erfasse([abweichendeZeile]);
    expect(abweichung).toEqual({ neu: [], wiederholt: [], konflikte: [expect.any(String)] });
    expect(await erfasse([abweichendeZeile])).toEqual(abweichung);
    expect(await tx.execute(sql`
      SELECT bewegung.betrag_cents::text AS betrag, konflikt.abweichung
      FROM public.geld_bewegung bewegung
      JOIN public.geld_bewegung_konflikt konflikt
        ON konflikt.tenant_id = bewegung.tenant_id AND konflikt.bewegung_id = bewegung.id
      WHERE bewegung.tenant_id = ${tenant} AND bewegung.id = ${bewegungId}::uuid
    `)).toEqual([{ betrag: '12000', abweichung: { betrag_cents: { alt: 12000, neu: 12100 } } }]);

    const [abgangId] = (await erfasse([{ ...eingang, referenz: 'TEST-B4', betragCents: -8000 }])).neu;
    expect(await tx.execute(sql`
      SELECT betrag_cents::text AS betrag, buchungstag::text, valuta::text,
        erfasst_am >= transaction_timestamp() AS "beimImportErfasst"
      FROM public.geld_bewegung WHERE tenant_id = ${tenant} AND id = ${abgangId}::uuid
    `)).toEqual([{ betrag: '-8000', buchungstag: '2026-11-30', valuta: '2026-12-01', beimImportErfasst: true }]);
    throw zurueckrollen;
  })).rejects.toBe(zurueckrollen);
});
