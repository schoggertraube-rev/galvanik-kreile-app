// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';

const tenant = vi.hoisted(() => 'TEST-ablauf-i04a-lieferant-' + globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant', () => ({ KREILE_TENANT_SLUG: tenant }));

import { createFixture, sql, withSession } from '../../../e2e/ablauf/replayHarness';
import { resolveAuthorization } from '@/lib/server/authorization';
import { withPrivilegedTenantTransaction } from '@/lib/server/privilegedDb';
import {
  erfasseBewegungenInTransaction, leseCsvAuszug, leseZugeordnetFuerLieferantenrechnungInTransaction,
  nummeriereAuszugsbewegungen, ordneZuInTransaction, storniereZuordnungInTransaction,
} from '@/modules/accounting/server-public';
import { sperreLieferantenrechnungFuerGeldInTransaction } from '@/modules/eingang/server-public';

it('belegt Teilzahlung, Gebühren, Wiederholung und Gegenbuchung und weist eine Dublette ab', async () => {
  const fixture = await createFixture(['eingang', 'zahlungen', 'buchhaltung', 'entscheiden']);
  const login = await withSession(fixture, resolveAuthorization);
  if (!login.ok || !login.data.packageSwitches) throw Error('TEST_I04A_AUTH');
  const auth = { ...login.data, packageSwitches: { ...login.data.packageSwitches, p4_geld: true } };
  const [rechnung, dublette, item, lieferant] = Array.from({ length: 4 }, randomUUID);
  const quellen = await sql.begin(async tx => {
    await tx`INSERT INTO public.customers (id, tenant_id, name, type) VALUES (${lieferant}, ${tenant}, 'TEST Lieferant', 'business')`;
    await tx`INSERT INTO public.intake_item (id,tenant_id,client_key,kanal,quelle,erstellt_von,anliegen)
      VALUES (${item},${tenant},${item},'mail','mailabruf',${auth.userId},ARRAY['rechnung'])`;
    const [original, kopie] = await Promise.all(['a', 'b'].map(async (zeichen, index) => {
      const id = randomUUID();
      const hash = zeichen.repeat(64);
      await tx`INSERT INTO public.intake_file
        (id,tenant_id,item_id,client_key,art,dateiname,mime,bytes,sha256,speicherpfad,aufgenommen_am,aufgenommen_von,
          reihenfolge,lesbar,erkennung_status,geoeffnet)
        VALUES (${id},${tenant},${item},${id},'anhang','TEST-L-A.pdf','application/pdf',1,${hash},${tenant + '/' + hash},
          statement_timestamp(),${auth.userId},${index + 1},true,'fertig',false)`;
      return id;
    }));
    await tx`INSERT INTO public.supplier_invoice
      (id,tenant_id,nummer_intern,item_id,file_id,lieferant_id,brutto,zahlstatus,unklar_grund,erfasst_von)
      VALUES (${rechnung},${tenant},'ER-2026-900101',${item},${original},${lieferant},95,'unklar','TEST L-A',${auth.userId})`;
    await tx`INSERT INTO public.supplier_invoice
      (id,tenant_id,nummer_intern,item_id,file_id,lieferant_id,nummer,datum,netto,ust,brutto,faellig_am,zahlstatus,
        verweis_id,dublette_grund,erfasst_von)
      VALUES (${dublette},${tenant},'ER-2026-900102',${item},${kopie},${lieferant},'TEST-L-A','2026-11-30',95,0,95,
        '2026-12-31','doppelt',${rechnung},'TEST Doppelerfassung',${auth.userId})`;
    return Promise.all(['bank', 'karte'].map(async art => {
      const [{ id: quelleId }] = await tx<{ id: string }[]>`INSERT INTO public.quellen_register (tenant_id,art,bezeichnung,is_test)
        VALUES (${tenant},${art},${'TEST I04a ' + art},true) RETURNING id::text`;
      const [{ id: auszugId }] = await tx<{ id: string }[]>`INSERT INTO public.geld_auszug
        (tenant_id,quelle_id,original_sha256,format,import_status,client_event_id,is_test)
        VALUES (${tenant},${quelleId},${'a'.repeat(64)},'csv_profil','gelesen',${randomUUID()},true) RETURNING id::text`;
      return { quelleId, auszugId };
    }));
  });
  const auszug = leseCsvAuszug(readFileSync(new URL(
    '../../modules/accounting/server/geldFormate/__fixtures__/TEST-AUSZUG-NOV.csv', import.meta.url,
  )), {
    trenner: ',', dezimal: '.', datumsformat: 'YYYY-MM-DD', kodierung: 'utf-8', waehrung: 'EUR',
    spalten: { satzart: 'satz', referenz: 'referenz', buchungstag: 'buchungstag', valuta: 'valuta', betrag: 'betrag_eur', verwendung: 'verwendung' },
  });
  const [b4] = auszug.zeilen.filter(zeile => zeile.transaktionsRef === 'TEST-B4');
  const erfasse = (quelle: typeof quellen[number], zeile: Parameters<typeof nummeriereAuszugsbewegungen>[0][number]) =>
    withPrivilegedTenantTransaction(auth, tx => erfasseBewegungenInTransaction(tx, auth, { ...quelle, zeilen: nummeriereAuszugsbewegungen([zeile]) }));
  const bankzeile = { art: 'umsatz', buchungstag: b4.buchungstag, valuta: b4.valuta,
    betragCents: b4.betragCents, waehrung: b4.waehrung, referenz: b4.transaktionsRef } as const;
  const [bank] = (await erfasse(quellen[0], bankzeile)).neu;
  const [zweiterBankabgang] = (await erfasse(quellen[0], { ...bankzeile, referenz: 'TEST-B4-PARALLEL' })).neu;
  const [karte] = (await erfasse(quellen[1], { art: 'anbietergebuehr', buchungstag: '2026-11-30',
    betragCents: -200, waehrung: 'EUR', referenz: 'TEST-P1-F' })).neu;
  const lesen = (id = rechnung) => withPrivilegedTenantTransaction(auth,
    tx => leseZugeordnetFuerLieferantenrechnungInTransaction(tx, auth, id));
  const eingabe = (zielId: string, bewegungId = bank) => ({ clientEventId: randomUUID(), von: { typ: 'bewegung', id: bewegungId, expectedRestCents: 8000 },
    teile: [{ zielTyp: 'lieferantenrechnung', zielId, art: 'teilzahlung', betragCents: 8000,
      expectedVersion: 1, expectedOpenAmountCents: 9500 }] } as const);
  const buchen = (auftrag: Parameters<typeof ordneZuInTransaction>[2]) => withPrivilegedTenantTransaction(auth, tx => ordneZuInTransaction(tx, auth, auftrag, sperreLieferantenrechnungFuerGeldInTransaction));
  const versuche = [eingabe(rechnung), eingabe(rechnung, zweiterBankabgang)];
  const parallel = await Promise.all(versuche.map(buchen));
  expect(parallel.map(versuch => versuch.code).sort()).toEqual(['CONFLICT', 'OK']);
  const index = parallel.findIndex(versuch => versuch.code === 'OK');
  const erfolg = parallel[index];
  if (erfolg?.code !== 'OK') throw Error('TEST_I04A_KEINE_ZUORDNUNG');
  expect(await buchen({ ...versuche[index], von: { ...versuche[index].von, expectedRestCents: 0 } })).toEqual({ ...erfolg, replayed: true });
  expect(await buchen({ ...versuche[index], teile: [{ ...versuche[index].teile[0], betragCents: 7900 }] })).toEqual({ code: 'CONFLICT' });
  expect(await lesen()).toEqual({ cents: 8000, anzahl: 1 });
  expect(9500 - (await lesen()).cents).toBe(1500);
  const ohneGeld = { ...auth, packageSwitches: { ...auth.packageSwitches, p4_geld: false } };
  await expect(withPrivilegedTenantTransaction(ohneGeld,
    tx => leseZugeordnetFuerLieferantenrechnungInTransaction(tx, ohneGeld, rechnung))).resolves.toEqual({ cents: 0, anzahl: 0 });
  await expect(withPrivilegedTenantTransaction(ohneGeld, tx => ordneZuInTransaction(tx, ohneGeld, versuche[index], sperreLieferantenrechnungFuerGeldInTransaction))).resolves.toEqual({ code: 'FORBIDDEN' });

  const zuordnungId = erfolg.zuordnungen[0].id;
  const grund = 'TEST falsche Rechnung';
  const gegenbuchung = { clientEventId: randomUUID(), zuordnungId, grund };
  const stornieren = (auftrag: typeof gegenbuchung) => withPrivilegedTenantTransaction(auth, tx => storniereZuordnungInTransaction(tx, auth, auftrag));
  const storno = await stornieren(gegenbuchung);
  expect(storno.code).toBe('OK');
  expect(await stornieren(gegenbuchung)).toEqual({ ...storno, replayed: true });
  expect(await stornieren({ ...gegenbuchung, clientEventId: randomUUID() })).toEqual({ code: 'CONFLICT' });
  expect(await lesen()).toEqual({ cents: 0, anzahl: 0 });
  expect(await sql`SELECT betrag_cents::text, wirksam_am::text, grund FROM public.geld_zuordnung
    WHERE tenant_id=${tenant} AND storno_von=${zuordnungId}`).toEqual([{ betrag_cents: '8000', wirksam_am: '2026-11-30', grund }]);
  expect(await buchen(eingabe(dublette))).toEqual({ code: 'CONFLICT', grund: 'rechnung_ungueltig' });
  expect(await lesen(dublette)).toEqual({ cents: 0, anzahl: 0 });

  expect(await buchen({ clientEventId: randomUUID(), von: { typ: 'bewegung', id: karte, expectedRestCents: 200 },
    teile: [{ zielTyp: 'gebuehr', zielId: quellen[1].quelleId, art: 'gebuehr', betragCents: 200 }] })).toMatchObject({ code: 'OK', restCents: 0 });
  expect(await sql`SELECT ziel_id, art, betrag_cents::text FROM public.geld_zuordnung WHERE tenant_id=${tenant} AND von_id=${karte}`)
    .toEqual([{ ziel_id: quellen[1].quelleId, art: 'gebuehr', betrag_cents: '200' }]);
});
