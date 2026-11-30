import 'server-only';

import { sql, type SQL } from 'drizzle-orm';
import { hasAuthorizationArea, type AuthorizationSnapshot } from '@/lib/server/authorization';
import { withTenantSavepoint, type PrivilegedTenantTransaction } from '@/lib/server/privilegedDb';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
type Teil = Readonly<{
  zielTyp: 'lieferantenrechnung' | 'gebuehr';
  zielId: string;
  art: 'zahlung' | 'teilzahlung' | 'gebuehr';
  betragCents: number;
  expectedVersion?: number;
  expectedOpenAmountCents?: number;
  grund?: string;
  nachweisOriginalId?: string;
}>;
type Eingabe = Readonly<{
  clientEventId: string;
  von: { typ: 'bewegung'; id: string; expectedRestCents: number };
  teile: readonly Teil[];
  wirksamAm?: string;
}>;
type Zuordnung = { id: string; vorgangId: string; position: number; betragCents: string; art: Teil['art'] };
type GespeicherteZuordnung = Zuordnung & {
  bewegungId: string; zielTyp: Teil['zielTyp']; zielId: string; wirksamAm: string;
  buchungstag: string; grund: string | null; nachweisOriginalId: string | null; stornoVon: string | null;
};
type Fehler = { code: 'VALIDATION_ERROR' | 'CONFLICT' | 'FORBIDDEN' | 'NOT_FOUND' | 'UNAVAILABLE'; restCents?: number; grund?: string };
type Ergebnis = Fehler | { code: 'OK'; vorgangId: string; zuordnungen: Zuordnung[]; restCents: number; zahlungsquittungen: []; replayed: boolean };
type SperreLieferantenrechnung = (
  tx: PrivilegedTenantTransaction, auth: AuthorizationSnapshot, rechnungId: string,
) => Promise<
  | { code: 'OK'; data: { bruttoCents: number; version: number } }
  | { code: 'FORBIDDEN' | 'NOT_FOUND' }
  | { code: 'CONFLICT'; grund: 'rechnung_ungueltig' | 'betrag_fehlt' }
>;
const bereitsGeschrieben = Symbol('geld-zuordnung-bereits-geschrieben');

function darfZuordnen(auth: AuthorizationSnapshot) {
  return auth.active && auth.packageSwitches?.p4_geld === true && hasAuthorizationArea(auth, 'zahlungen');
}

async function leseQuittung(tx: PrivilegedTenantTransaction, mandant: string, clientEventId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('geld:zuordnung:' || ${mandant} || ':' || ${clientEventId}, 0))`);
  return tx.execute<GespeicherteZuordnung>(sql`
    SELECT z.id::text, z.vorgang_id::text AS "vorgangId", z.position, z.betrag_cents::text AS "betragCents", z.art,
      z.von_id AS "bewegungId", z.ziel_typ AS "zielTyp", z.ziel_id AS "zielId", z.wirksam_am::text AS "wirksamAm",
      b.buchungstag::text AS buchungstag, z.grund, z.nachweis_original_id::text AS "nachweisOriginalId", z.storno_von::text AS "stornoVon"
    FROM public.geld_zuordnung z
    LEFT JOIN public.geld_bewegung b ON z.tenant_id = b.tenant_id AND z.von_typ = 'bewegung' AND z.von_id = b.id::text
    WHERE z.tenant_id = ${mandant} AND z.client_event_id = ${clientEventId}::uuid ORDER BY z.position
  `);
}

function ausQuittung({ id, vorgangId, position, betragCents, art }: Zuordnung): Zuordnung {
  return { id, vorgangId, position, betragCents, art };
}

async function sperreBewegung(tx: PrivilegedTenantTransaction, mandant: string, id: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('geld:bewegung:' || ${mandant} || ':' || ${id}, 0))`);
  const [bewegung] = await tx.execute<{ betrag: string; waehrung: string; tag: string; isTest: boolean; empfaengerkreis: string; quelleId: string }>(sql`
    SELECT b.betrag_cents::text AS betrag, b.waehrung, b.buchungstag::text AS tag,
      b.is_test AS "isTest", q.empfaengerkreis, q.id AS "quelleId"
    FROM public.geld_bewegung b JOIN public.quellen_register q ON q.tenant_id = b.tenant_id AND q.id = b.quelle_id
    WHERE b.tenant_id = ${mandant} AND b.id = ${id}::uuid FOR UPDATE OF b
  `);
  return bewegung;
}

async function aktiveZuordnungen(tx: PrivilegedTenantTransaction, mandant: string, bezug: SQL) {
  const [zeile] = await tx.execute<{ cents: string; anzahl: string }>(sql`
    SELECT coalesce(sum(z.betrag_cents), 0)::text AS cents, count(*)::text AS anzahl FROM public.geld_zuordnung z
    WHERE z.tenant_id = ${mandant} AND ${bezug} AND z.storno_von IS NULL AND NOT EXISTS (
      SELECT 1 FROM public.geld_zuordnung storno WHERE storno.tenant_id = z.tenant_id AND storno.storno_von = z.id
    )
  `);
  const cents = Number(zeile.cents);
  const anzahl = Number(zeile.anzahl);
  if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(anzahl)) throw Error('GELD_ZUORDNUNG_SUMME_UNGUELTIG');
  return { cents, anzahl };
}

export async function leseZugeordnetFuerLieferantenrechnungInTransaction(
  tx: PrivilegedTenantTransaction, auth: AuthorizationSnapshot, rechnungId: string,
) {
  if (!auth.active || (!hasAuthorizationArea(auth, 'buchhaltung') && !hasAuthorizationArea(auth, 'zahlungen'))) {
    throw Error('GELD_ZUORDNUNG_FORBIDDEN');
  }
  if (!uuid.test(rechnungId)) throw Error('GELD_ZUORDNUNG_RECHNUNG_UNGUELTIG');
  if (auth.packageSwitches?.p4_geld === false) return { cents: 0, anzahl: 0 };
  return aktiveZuordnungen(tx, auth.tenantId, sql`z.ziel_typ = 'lieferantenrechnung' AND z.ziel_id = ${rechnungId}`);
}

function istGueltigerTeil(teil: Teil) {
  if (typeof teil.zielId !== 'string') return false;
  const zielPasst = teil.zielTyp === 'lieferantenrechnung'
    ? uuid.test(teil.zielId) && ['zahlung', 'teilzahlung'].includes(teil.art)
    : teil.zielTyp === 'gebuehr' && teil.art === 'gebuehr' && Boolean(teil.zielId.trim());
  return zielPasst && Number.isSafeInteger(teil.betragCents) && teil.betragCents > 0
    && (teil.nachweisOriginalId === undefined || uuid.test(teil.nachweisOriginalId));
}

export async function ordneZuInTransaction(
  tx: PrivilegedTenantTransaction, auth: AuthorizationSnapshot, eingabe: Eingabe,
  sperreLieferantenrechnung: SperreLieferantenrechnung,
): Promise<Ergebnis> {
  if (!darfZuordnen(auth)) return { code: 'FORBIDDEN' };
  const { von, clientEventId, teile, wirksamAm } = eingabe;
  const summe = teile.reduce((betrag, teil) => betrag + teil.betragCents, 0);
  if (!uuid.test(clientEventId) || von.typ !== 'bewegung' || !uuid.test(von.id)
    || !Number.isSafeInteger(summe) || !teile.length || teile.length > 32767
    || !teile.every(istGueltigerTeil)) return { code: 'VALIDATION_ERROR' };
  if (wirksamAm !== undefined) {
    const datum = new Date(`${wirksamAm}T00:00:00Z`);
    if (!Number.isFinite(datum.getTime()) || datum.toISOString().slice(0, 10) !== wirksamAm) return { code: 'VALIDATION_ERROR' };
  }
  const mandant = auth.tenantId;
  const quittung = await leseQuittung(tx, mandant, clientEventId);
  if (quittung.length && (quittung.length !== teile.length || quittung.some((zeile, index) => {
    const teil = teile[index];
    return zeile.vorgangId !== clientEventId || zeile.position !== index + 1 || zeile.bewegungId !== von.id
      || zeile.zielTyp !== teil.zielTyp || zeile.zielId !== teil.zielId || zeile.betragCents !== String(teil.betragCents)
      || zeile.wirksamAm !== (wirksamAm ?? zeile.buchungstag) || zeile.grund !== (teil.grund ?? null)
      || zeile.nachweisOriginalId !== (teil.nachweisOriginalId ?? null) || zeile.stornoVon !== null;
  }))) return { code: 'CONFLICT' };
  const bewegung = await sperreBewegung(tx, mandant, von.id);
  if (!bewegung) return { code: 'NOT_FOUND' };
  if (bewegung.empfaengerkreis !== 'buchhaltung') return { code: 'FORBIDDEN' };
  if (teile.some(teil => teil.zielTyp === 'gebuehr' && teil.zielId !== bewegung.quelleId)) return { code: 'VALIDATION_ERROR' };
  const betrag = Number(bewegung.betrag);
  if (!Number.isSafeInteger(betrag)) return { code: 'UNAVAILABLE' };
  if (betrag >= 0) return { code: 'VALIDATION_ERROR' };
  const rest = -betrag - (await aktiveZuordnungen(tx, mandant, sql`z.von_typ = 'bewegung' AND z.von_id = ${von.id}`)).cents;
  if (quittung.length) return { code: 'OK', vorgangId: clientEventId, zuordnungen: quittung.map(ausQuittung), restCents: rest, zahlungsquittungen: [], replayed: true };
  if (!Number.isSafeInteger(von.expectedRestCents) || von.expectedRestCents < 0) return { code: 'VALIDATION_ERROR' };
  if (rest !== von.expectedRestCents) return { code: 'CONFLICT', restCents: rest };
  if (summe > rest) return { code: 'VALIDATION_ERROR', restCents: rest };

  const rechnungen = teile.filter(teil => teil.zielTyp === 'lieferantenrechnung');
  const offeneRechnungsbeträge = new Map<string, number>();
  for (const id of [...new Set(rechnungen.map(teil => teil.zielId))].sort()) {
    const rechnung = await sperreLieferantenrechnung(tx, auth, id);
    if (rechnung.code !== 'OK') return rechnung;
    const { bruttoCents, version } = rechnung.data;
    const offen = bruttoCents - (await leseZugeordnetFuerLieferantenrechnungInTransaction(tx, auth, id)).cents;
    const zuRechnung = rechnungen.filter(teil => teil.zielId === id);
    if (zuRechnung.some(teil => teil.expectedVersion !== version
      || (teil.expectedOpenAmountCents !== undefined && teil.expectedOpenAmountCents !== offen))) {
      return { code: 'CONFLICT', restCents: offen };
    }
    if (zuRechnung.reduce((cents, teil) => cents + teil.betragCents, 0) > offen) {
      return { code: 'VALIDATION_ERROR', restCents: offen };
    }
    offeneRechnungsbeträge.set(id, offen);
  }

  try {
    const zuordnungen = await withTenantSavepoint(tx, async nested => {
      const geschrieben: Zuordnung[] = [];
      for (const [index, teil] of teile.entries()) {
        const offen = offeneRechnungsbeträge.get(teil.zielId);
        const art = teil.zielTyp === 'gebuehr' ? 'gebuehr' : offen === teil.betragCents ? 'zahlung' : 'teilzahlung';
        if (teil.zielTyp === 'lieferantenrechnung' && offen !== undefined) offeneRechnungsbeträge.set(teil.zielId, offen - teil.betragCents);
        const [zeile] = await nested.execute<Zuordnung>(sql`
          INSERT INTO public.geld_zuordnung (tenant_id, vorgang_id, client_event_id, position, von_typ, von_id, ziel_typ,
            ziel_id, art, betrag_cents, waehrung, wirksam_am, grund, nachweis_original_id, erfasst_von, is_test)
          VALUES (${mandant}, ${clientEventId}::uuid, ${clientEventId}::uuid, ${index + 1}, 'bewegung', ${von.id}, ${teil.zielTyp},
            ${teil.zielId}, ${art}, ${teil.betragCents}, ${bewegung.waehrung}, ${wirksamAm ?? bewegung.tag}::date,
            ${teil.grund ?? null}, ${teil.nachweisOriginalId ?? null}::uuid, ${auth.userId}::uuid, ${bewegung.isTest})
          ON CONFLICT (tenant_id, client_event_id, position) DO NOTHING
          RETURNING id::text, vorgang_id::text AS "vorgangId", position, betrag_cents::text AS "betragCents", art
        `);
        if (!zeile) throw bereitsGeschrieben;
        geschrieben.push(zeile);
      }
      return geschrieben;
    });
    return { code: 'OK', vorgangId: clientEventId, zuordnungen, restCents: rest - summe, zahlungsquittungen: [], replayed: false };
  } catch (error) {
    if (error === bereitsGeschrieben) return ordneZuInTransaction(tx, auth, eingabe, sperreLieferantenrechnung);
    throw error;
  }
}

export async function storniereZuordnungInTransaction(tx: PrivilegedTenantTransaction, auth: AuthorizationSnapshot, eingabe: Readonly<{
  clientEventId: string; zuordnungId: string; grund: string;
}>): Promise<Fehler | { code: 'OK'; zuordnung: Zuordnung; replayed: boolean }> {
  if (!darfZuordnen(auth) || !hasAuthorizationArea(auth, 'entscheiden')) return { code: 'FORBIDDEN' };
  const { clientEventId, zuordnungId, grund } = eingabe;
  if (!uuid.test(clientEventId) || !uuid.test(zuordnungId) || typeof grund !== 'string' || !grund.trim()) return { code: 'VALIDATION_ERROR' };
  const mandant = auth.tenantId;
  const quittung = await leseQuittung(tx, mandant, clientEventId);
  if (quittung.length) {
    const [zeile] = quittung;
    return quittung.length === 1 && zeile.vorgangId === clientEventId && zeile.stornoVon === zuordnungId && zeile.grund === grund.trim()
      ? { code: 'OK', zuordnung: ausQuittung(zeile), replayed: true } : { code: 'CONFLICT' };
  }
  const [original] = await tx.execute<{ bewegungId: string; zielTyp: string }>(sql`
    SELECT von_id AS "bewegungId", ziel_typ AS "zielTyp" FROM public.geld_zuordnung
    WHERE tenant_id = ${mandant} AND id = ${zuordnungId}::uuid AND von_typ = 'bewegung' AND storno_von IS NULL
  `);
  if (!original) return { code: 'NOT_FOUND' };
  if (original.zielTyp === 'kundenrechnung') return { code: 'CONFLICT', grund: 'zahlungZuruecknehmenFehlt' };
  if (original.zielTyp !== 'lieferantenrechnung' && original.zielTyp !== 'gebuehr') return { code: 'CONFLICT' };
  const bewegung = await sperreBewegung(tx, mandant, original.bewegungId);
  if (!bewegung) return { code: 'NOT_FOUND' };
  if (bewegung.empfaengerkreis !== 'buchhaltung') return { code: 'FORBIDDEN' };
  const [zuordnung] = await tx.execute<Zuordnung>(sql`
    INSERT INTO public.geld_zuordnung (tenant_id, vorgang_id, client_event_id, position, von_typ, von_id, ziel_typ,
      ziel_id, art, betrag_cents, waehrung, wirksam_am, storno_von, grund, erfasst_von, is_test)
    SELECT tenant_id, ${clientEventId}::uuid, ${clientEventId}::uuid, 1, von_typ, von_id, ziel_typ, ziel_id, art,
      betrag_cents, waehrung, ${bewegung.tag}::date, id, ${grund.trim()}, ${auth.userId}::uuid, is_test
    FROM public.geld_zuordnung z WHERE tenant_id = ${mandant} AND id = ${zuordnungId}::uuid AND NOT EXISTS (
      SELECT 1 FROM public.geld_zuordnung s WHERE s.tenant_id = z.tenant_id AND s.storno_von = z.id
    ) RETURNING id::text, vorgang_id::text AS "vorgangId", position, betrag_cents::text AS "betragCents", art
  `);
  return zuordnung ? { code: 'OK', zuordnung, replayed: false } : { code: 'CONFLICT' };
}
