// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';

const tenant = vi.hoisted(() => 'TEST-ablauf-i-' + globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant', () => ({ KREILE_TENANT_SLUG: tenant }));

import { createFixture, sql, withSession } from '../../../e2e/ablauf/replayHarness';
import { resolveAuthorization } from '@/lib/server/authorization';
import { withPrivilegedTenantTransaction } from '@/lib/server/privilegedDb';
import {
  erfasseBewegungenInTransaction, leseCsvAuszug, leseZugeordnetFuerLieferantenrechnungInTransaction,
  nummeriereAuszugsbewegungen, ordneZuInTransaction, verbindeTransferInTransaction,
} from '@/modules/accounting/server-public';
import { sperreLieferantenrechnungFuerGeldInTransaction } from '@/modules/eingang/server-public';

it('ordnet einen von zwei gleichzeitigen Abgängen zu und weist eine doppelte Rechnung ab', async () => {
  const fixture = await createFixture(['eingang', 'zahlungen', 'buchhaltung', 'entscheiden']);
  const login = await withSession(fixture, resolveAuthorization);
  if (!login.ok || !login.data.packageSwitches) throw Error('TEST_I04A_AUTH');
  const auth = { ...login.data, packageSwitches: { ...login.data.packageSwitches, p4_geld: true } };
  const [rechnung, dublette, item, lieferant, original, kopie] = Array.from({ length: 6 }, randomUUID);
  const quelle = await sql.begin(async tx => {
    await tx`INSERT INTO public.customers (id, tenant_id, name, type) VALUES (${lieferant}, ${tenant}, 'TEST Lieferant', 'business')`;
    await tx`INSERT INTO public.intake_item (id,tenant_id,client_key,kanal,quelle,erstellt_von,anliegen)
      VALUES (${item},${tenant},${item},'mail','mailabruf',${auth.userId},ARRAY['rechnung'])`;
    await tx`INSERT INTO public.intake_file (id,tenant_id,item_id,client_key,art,dateiname,mime,bytes,sha256,speicherpfad,
        aufgenommen_am,aufgenommen_von,reihenfolge,lesbar,erkennung_status,geoeffnet)
      SELECT f.id,${tenant},${item},f.id::text,'anhang','TEST-L-A.pdf','application/pdf',1,f.sha,${tenant} || '/' || f.sha,
        statement_timestamp(),${auth.userId},f.nr,true,'fertig',false
      FROM (VALUES (${original}::uuid,repeat('a',64),1),(${kopie}::uuid,repeat('b',64),2)) f(id,sha,nr)`;
    await tx`INSERT INTO public.supplier_invoice
      (id,tenant_id,nummer_intern,item_id,file_id,lieferant_id,nummer,datum,netto,ust,brutto,faellig_am,zahlstatus,
        unklar_grund,verweis_id,dublette_grund,erfasst_von) VALUES
      (${rechnung},${tenant},'ER-2026-900101',${item},${original},${lieferant},NULL,NULL,NULL,NULL,95,NULL,
        'unklar','TEST L-A',NULL,NULL,${auth.userId}),
      (${dublette},${tenant},'ER-2026-900102',${item},${kopie},${lieferant},'TEST-L-A','2026-11-30',95,0,95,
        '2026-12-31','doppelt',NULL,${rechnung},'TEST Doppelerfassung',${auth.userId})`;
    const [{ id: quelleId }] = await tx<{ id: string }[]>`INSERT INTO public.quellen_register (tenant_id,art,bezeichnung,is_test)
      VALUES (${tenant},'bank','TEST I04a Bank',true) RETURNING id::text`;
    const [{ id: auszugId }] = await tx<{ id: string }[]>`INSERT INTO public.geld_auszug
      (tenant_id,quelle_id,original_sha256,format,import_status,client_event_id,is_test)
      VALUES (${tenant},${quelleId},${'a'.repeat(64)},'csv_profil','gelesen',${randomUUID()},true) RETURNING id::text`;
    return { quelleId, auszugId };
  });
  const auszug = leseCsvAuszug(readFileSync(new URL(
    '../../modules/accounting/server/geldFormate/__fixtures__/TEST-AUSZUG-NOV.csv', import.meta.url,
  )), {
    trenner: ',', dezimal: '.', datumsformat: 'YYYY-MM-DD', kodierung: 'utf-8', waehrung: 'EUR',
    spalten: { satzart: 'satz', referenz: 'referenz', buchungstag: 'buchungstag', valuta: 'valuta', betrag: 'betrag_eur', verwendung: 'verwendung' },
  });
  const [b4] = auszug.zeilen.filter(zeile => zeile.transaktionsRef === 'TEST-B4');
  const bankzeile = { art: 'umsatz', buchungstag: b4.buchungstag, valuta: b4.valuta,
    betragCents: b4.betragCents, waehrung: b4.waehrung, referenz: b4.transaktionsRef } as const;
  const zeilen = nummeriereAuszugsbewegungen([
    bankzeile,
    { ...bankzeile, referenz: 'TEST-B4-PARALLEL' },
    { ...bankzeile, referenz: 'TEST-B4-CHF', waehrung: 'CHF' },
  ]);
  const { neu: [bank, zweiterBankabgang, fremdwaehrungsabgang] } = await withPrivilegedTenantTransaction(auth,
    tx => erfasseBewegungenInTransaction(tx, auth, { ...quelle, zeilen }));
  const lesen = (id = rechnung, kontext = auth) => withPrivilegedTenantTransaction(kontext,
    tx => leseZugeordnetFuerLieferantenrechnungInTransaction(tx, kontext, id));
  const eingabe = (zielId: string, bewegungId = bank) => ({ clientEventId: randomUUID(), von: { typ: 'bewegung', id: bewegungId, expectedRestCents: 8000 },
    teile: [{ zielTyp: 'lieferantenrechnung', zielId, art: 'teilzahlung', betragCents: 8000,
      expectedVersion: 1, expectedOpenAmountCents: 9500 }] } as const);
  const buchen = (auftrag: Parameters<typeof ordneZuInTransaction>[2]) => withPrivilegedTenantTransaction(auth, tx => ordneZuInTransaction(tx, auth, auftrag, sperreLieferantenrechnungFuerGeldInTransaction));

  expect(await buchen(eingabe(rechnung, fremdwaehrungsabgang))).toEqual({ code: 'VALIDATION_ERROR' });
  expect(await lesen()).toEqual({ cents: 0, anzahl: 0 });

  const versuche = [eingabe(rechnung), eingabe(rechnung, zweiterBankabgang)];
  const parallel = await Promise.all(versuche.map(buchen));
  expect(parallel.map(versuch => versuch.code).sort()).toEqual(['CONFLICT', 'OK']);
  const index = parallel.findIndex(versuch => versuch.code === 'OK');
  expect(await buchen({ ...versuche[index], von: { ...versuche[index].von, expectedRestCents: 0 } })).toEqual({ ...parallel[index], replayed: true });
  expect(await buchen({ ...versuche[index], teile: [{ ...versuche[index].teile[0], betragCents: 7900 }] })).toEqual({ code: 'CONFLICT' });
  expect(await lesen()).toEqual({ cents: 8000, anzahl: 1 });
  expect(9500 - (await lesen()).cents).toBe(1500);
  const ohneGeld = { ...auth, packageSwitches: { ...auth.packageSwitches, p4_geld: false } };
  expect(await lesen(rechnung, ohneGeld)).toEqual({ cents: 0, anzahl: 0 });
  await expect(withPrivilegedTenantTransaction(ohneGeld, tx => ordneZuInTransaction(tx, ohneGeld, versuche[index], sperreLieferantenrechnungFuerGeldInTransaction))).resolves.toEqual({ code: 'FORBIDDEN' });

  const freierAbgang = index === 0 ? zweiterBankabgang : bank;
  expect(await buchen(eingabe(dublette, freierAbgang))).toEqual({ code: 'CONFLICT', grund: 'rechnung_ungueltig' });
  expect(await lesen(dublette)).toEqual({ cents: 0, anzahl: 0 });

  const kartenquelle = await sql.begin(async tx => {
    const [{ id: quelleId }] = await tx<{ id: string }[]>`INSERT INTO public.quellen_register (tenant_id,art,bezeichnung,is_test)
      VALUES (${tenant},'karte','TEST O-PSP',true) RETURNING id::text`;
    const [{ id: auszugId }] = await tx<{ id: string }[]>`INSERT INTO public.geld_auszug
      (tenant_id,quelle_id,original_sha256,format,import_status,client_event_id,is_test)
      VALUES (${tenant},${quelleId},${'b'.repeat(64)},'psp_csv','gelesen',${randomUUID()},true) RETURNING id::text`;
    return { quelleId, auszugId };
  });

  const b3 = auszug.zeilen.find(zeile => zeile.transaktionsRef === 'TEST-B3');
  if (!b3) throw Error('TEST_I04A_AUSZAHLUNG_FEHLT');
  const bankeingangszeile = { art: b3.art, buchungstag: b3.buchungstag, valuta: b3.valuta,
    waehrung: b3.waehrung, betragCents: b3.betragCents, referenz: b3.transaktionsRef };
  const kartenzeilen = nummeriereAuszugsbewegungen([
    { art: 'anbieterauszahlung', buchungstag: '2026-11-14', waehrung: 'EUR', betragCents: -11700, referenz: 'TEST-KARTE-3' },
    { art: 'kartenverkauf', buchungstag: '2026-11-12', waehrung: 'EUR', betragCents: 11900, referenz: 'TEST-KARTE-1' },
    { art: 'anbietergebuehr', buchungstag: '2026-11-13', waehrung: 'EUR', betragCents: -200, referenz: 'TEST-KARTE-2' },
  ]);
  const { neu: [bankeingang] } = await withPrivilegedTenantTransaction(auth, tx =>
    erfasseBewegungenInTransaction(tx, auth, { ...quelle, zeilen: nummeriereAuszugsbewegungen([bankeingangszeile]) }));
  const { neu: [kartenauszahlung] } = await withPrivilegedTenantTransaction(auth, tx =>
    erfasseBewegungenInTransaction(tx, auth, { ...kartenquelle, zeilen: kartenzeilen }));

  const transfer: Parameters<typeof verbindeTransferInTransaction>[2] = {
    clientEventId: randomUUID(), abgangBewegungId: kartenauszahlung, zugangBewegungId: bankeingang, betragCents: 11700,
  };
  const verbinden = (auftrag: typeof transfer) => withPrivilegedTenantTransaction(auth, tx => verbindeTransferInTransaction(tx, auth, auftrag));
  await expect(verbinden({ ...transfer, betragCents: 11701 })).resolves.toMatchObject({ code: 'VALIDATION_ERROR', restCents: 11700 });
  const quittungen = await Promise.all([verbinden(transfer), verbinden(transfer)]);
  const neu = quittungen.find(quittung => quittung.code === 'OK' && !quittung.replayed);
  expect(neu).toMatchObject({ code: 'OK', vorgangId: transfer.clientEventId, replayed: false });
  expect(quittungen).toContainEqual({ ...neu, replayed: true });
  await expect(verbinden({
    ...transfer,
    clientEventId: transfer.clientEventId.toUpperCase(),
    abgangBewegungId: transfer.abgangBewegungId.toUpperCase(),
    zugangBewegungId: transfer.zugangBewegungId.toUpperCase(),
  })).resolves.toEqual({ ...neu, replayed: true });
  await expect(verbinden({ ...transfer, betragCents: 11699 })).resolves.toEqual({ code: 'CONFLICT' });
  await expect(verbinden({ ...transfer, clientEventId: randomUUID() })).resolves.toMatchObject({ code: 'VALIDATION_ERROR', restCents: 0 });
  expect(await sql`SELECT von_id, ziel_id, art, betrag_cents::text FROM public.geld_zuordnung
    WHERE tenant_id=${tenant} AND ziel_typ='transfer' ORDER BY position`).toEqual([kartenauszahlung, bankeingang].map(von_id => ({
    von_id, ziel_id: transfer.clientEventId, art: 'umbuchung', betrag_cents: '11700',
  })));
  expect(await sql`SELECT sum(betrag_cents)::text AS saldo,
    count(*) FILTER (WHERE art='kartenverkauf')::text AS verkaeufe
    FROM public.geld_bewegung WHERE tenant_id=${tenant} AND quelle_id=${kartenquelle.quelleId}`)
    .toEqual([{ saldo: '0', verkaeufe: '1' }]);
});
