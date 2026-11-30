import 'server-only';

import { sql, type SQL } from 'drizzle-orm';
import { hasAuthorizationArea, type AuthorizationSnapshot } from '@/lib/server/authorization';
import { withTenantSavepoint, type PrivilegedTenantTransaction } from '@/lib/server/privilegedDb';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
type Teil = Readonly<{
  zielTyp: 'lieferantenrechnung';
  zielId: string;
  art: 'zahlung' | 'teilzahlung';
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
type Zuordnung = { id: string; vorgangId: string; position: number; betragCents: string; art: Teil['art'] | 'umbuchung' };
type GespeicherteZuordnung = Zuordnung & {
  bewegungId: string; zielTyp: Teil['zielTyp'] | 'transfer'; zielId: string; wirksamAm: string;
  buchungstag: string | null; grund: string | null; nachweisOriginalId: string | null; stornoVon: string | null;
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

function ausQuittung({ id, vorgangId, position, betragCents, art }: Zuordnung): Zuordnung {
  return { id, vorgangId, position, betragCents, art };
}

async function sperreBewegung(tx: PrivilegedTenantTransaction, mandant: string, id: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('geld:bewegung:' || ${mandant} || ':' || ${id}, 0))`);
  const [bewegung] = await tx.execute<{
    betrag: string; waehrung: string; tag: string; isTest: boolean;
    art: string; empfaengerkreis: string; quelleId: string; quellenArt: string;
  }>(sql`
    SELECT b.betrag_cents::text AS betrag, b.waehrung, b.buchungstag::text AS tag, b.art,
      b.is_test AS "isTest", q.empfaengerkreis, q.id AS "quelleId", q.art AS "quellenArt"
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

async function leseBewegungsrest(tx: PrivilegedTenantTransaction, mandant: string, id: string, betrag: number) {
  const { cents } = await aktiveZuordnungen(tx, mandant, sql`z.von_typ = 'bewegung' AND z.von_id = ${id}`);
  return Math.abs(betrag) - cents;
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
  return teil.zielTyp === 'lieferantenrechnung' && typeof teil.zielId === 'string' && uuid.test(teil.zielId)
    && ['zahlung', 'teilzahlung'].includes(teil.art)
    && Number.isSafeInteger(teil.betragCents) && teil.betragCents > 0
    && (teil.nachweisOriginalId === undefined || uuid.test(teil.nachweisOriginalId));
}

async function sperreUndLeseQuittung(tx: PrivilegedTenantTransaction, mandant: string, clientEventId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('geld:zuordnung:' || ${mandant} || ':' || ${clientEventId}, 0))`);
  return tx.execute<GespeicherteZuordnung>(sql`
    SELECT z.id::text, z.vorgang_id::text AS "vorgangId", z.position, z.betrag_cents::text AS "betragCents", z.art,
      z.von_id AS "bewegungId", z.ziel_typ AS "zielTyp", z.ziel_id AS "zielId", z.wirksam_am::text AS "wirksamAm",
      b.buchungstag::text AS buchungstag, z.grund, z.nachweis_original_id::text AS "nachweisOriginalId", z.storno_von::text AS "stornoVon"
    FROM public.geld_zuordnung z
    LEFT JOIN public.geld_bewegung b ON z.tenant_id = b.tenant_id AND z.von_id = b.id::text AND z.von_typ = 'bewegung'
    WHERE z.tenant_id = ${mandant} AND z.client_event_id = ${clientEventId}::uuid ORDER BY z.position
  `);
}

export async function ordneZuInTransaction(
  tx: PrivilegedTenantTransaction, auth: AuthorizationSnapshot, eingabe: Eingabe,
  sperreLieferantenrechnung: SperreLieferantenrechnung,
): Promise<Ergebnis> {
  if (!auth.active || auth.packageSwitches?.p4_geld !== true || !hasAuthorizationArea(auth, 'zahlungen')) return { code: 'FORBIDDEN' };
  const { von, clientEventId, teile, wirksamAm } = eingabe;
  const summe = teile.reduce((betrag, teil) => betrag + teil.betragCents, 0);
  if (!uuid.test(clientEventId) || von.typ !== 'bewegung' || !uuid.test(von.id)
    || !Number.isSafeInteger(summe) || !teile.length || teile.length > 32767
    || !teile.every(istGueltigerTeil)) return { code: 'VALIDATION_ERROR' };
  const datum = wirksamAm === undefined ? undefined : new Date(`${wirksamAm}T00:00:00Z`);
  if (datum && (!Number.isFinite(datum.getTime()) || datum.toISOString().slice(0, 10) !== wirksamAm)) return { code: 'VALIDATION_ERROR' };
  const mandant = auth.tenantId;
  const quittung = await sperreUndLeseQuittung(tx, mandant, clientEventId);
  if (quittung.length && (quittung.length !== teile.length || quittung.some((zeile, index) => {
    const teil = teile[index];
    return zeile.vorgangId !== clientEventId || zeile.position !== index + 1 || zeile.bewegungId !== von.id
      || zeile.zielTyp !== teil.zielTyp || zeile.zielId !== teil.zielId || zeile.betragCents !== String(teil.betragCents)
      || !zeile.buchungstag || zeile.wirksamAm !== (wirksamAm ?? zeile.buchungstag) || zeile.grund !== (teil.grund ?? null)
      || zeile.nachweisOriginalId !== (teil.nachweisOriginalId ?? null) || zeile.stornoVon !== null;
  }))) return { code: 'CONFLICT' };
  const bewegung = await sperreBewegung(tx, mandant, von.id);
  if (!bewegung) return { code: 'NOT_FOUND' };
  if (bewegung.empfaengerkreis !== 'buchhaltung') return { code: 'FORBIDDEN' };
  const betrag = Number(bewegung.betrag);
  if (!Number.isSafeInteger(betrag)) return { code: 'UNAVAILABLE' };
  // Der Eingang führt Lieferantenrechnungen in EUR.
  if (betrag >= 0 || bewegung.waehrung !== 'EUR') return { code: 'VALIDATION_ERROR' };
  const rest = await leseBewegungsrest(tx, mandant, von.id, betrag);
  if (quittung.length) return { code: 'OK', vorgangId: clientEventId, zuordnungen: quittung.map(ausQuittung), restCents: rest, zahlungsquittungen: [], replayed: true };
  if (!Number.isSafeInteger(von.expectedRestCents) || von.expectedRestCents < 0) return { code: 'VALIDATION_ERROR' };
  if (rest !== von.expectedRestCents) return { code: 'CONFLICT', restCents: rest };
  if (summe > rest) return { code: 'VALIDATION_ERROR', restCents: rest };

  const offeneRechnungsbeträge = new Map<string, number>();
  for (const id of [...new Set(teile.map(teil => teil.zielId))].sort()) {
    const rechnung = await sperreLieferantenrechnung(tx, auth, id);
    if (rechnung.code !== 'OK') return rechnung;
    const { bruttoCents, version } = rechnung.data;
    const offen = bruttoCents - (await leseZugeordnetFuerLieferantenrechnungInTransaction(tx, auth, id)).cents;
    const zuRechnung = teile.filter(teil => teil.zielId === id);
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
        const offen = offeneRechnungsbeträge.get(teil.zielId)!;
        const art = offen === teil.betragCents ? 'zahlung' : 'teilzahlung';
        offeneRechnungsbeträge.set(teil.zielId, offen - teil.betragCents);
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

type TransferEingabe = Readonly<{
  clientEventId: string;
  abgangBewegungId: string;
  zugangBewegungId: string;
  betragCents: number;
}>;

export async function verbindeTransferInTransaction(
  tx: PrivilegedTenantTransaction, auth: AuthorizationSnapshot, eingabe: TransferEingabe,
): Promise<Fehler | { code: 'OK'; vorgangId: string; zuordnungen: Zuordnung[]; replayed: boolean }> {
  if (!auth.active || auth.packageSwitches?.p4_geld !== true || !hasAuthorizationArea(auth, 'zahlungen')) return { code: 'FORBIDDEN' };
  const { betragCents } = eingabe;
  if (![eingabe.clientEventId, eingabe.abgangBewegungId, eingabe.zugangBewegungId]
    .every(id => typeof id === 'string' && uuid.test(id.toLowerCase()))
    || !Number.isSafeInteger(betragCents) || betragCents <= 0) return { code: 'VALIDATION_ERROR' };
  const clientEventId = eingabe.clientEventId.toLowerCase();
  const abgangBewegungId = eingabe.abgangBewegungId.toLowerCase();
  const zugangBewegungId = eingabe.zugangBewegungId.toLowerCase();
  if (abgangBewegungId === zugangBewegungId) return { code: 'VALIDATION_ERROR' };

  const mandant = auth.tenantId;
  const bewegungsIds = [abgangBewegungId, zugangBewegungId];
  const quittung = await sperreUndLeseQuittung(tx, mandant, clientEventId);
  const [ersteId, zweiteId] = [...bewegungsIds].sort();
  const erste = await sperreBewegung(tx, mandant, ersteId);
  const zweite = await sperreBewegung(tx, mandant, zweiteId);
  if (!erste || !zweite) return { code: 'NOT_FOUND' };
  const [abgang, zugang] = ersteId === abgangBewegungId ? [erste, zweite] : [zweite, erste];
  if ([abgang, zugang].some(bewegung => bewegung.empfaengerkreis !== 'buchhaltung')) return { code: 'FORBIDDEN' };
  if (quittung.length) {
    const passt = quittung.length === 2 && quittung.every((zeile, index) => (
      zeile.vorgangId === clientEventId && zeile.position === index + 1 && zeile.bewegungId === bewegungsIds[index]
      && zeile.zielTyp === 'transfer' && zeile.zielId === clientEventId && zeile.art === 'umbuchung'
      && zeile.betragCents === String(betragCents) && zeile.wirksamAm === zeile.buchungstag && zeile.stornoVon === null
    ));
    return passt ? { code: 'OK', vorgangId: clientEventId, zuordnungen: quittung.map(ausQuittung), replayed: true } : { code: 'CONFLICT' };
  }

  const kartenauszahlung = abgang.quellenArt === 'karte' && abgang.art === 'anbieterauszahlung' && zugang.quellenArt === 'bank';
  const quellenPassen = kartenauszahlung
    || (abgang.quellenArt === 'bank' && ['bank', 'kasse'].includes(zugang.quellenArt));
  const abgangBetrag = Number(abgang.betrag);
  const zugangBetrag = Number(zugang.betrag);
  if (![abgangBetrag, zugangBetrag].every(Number.isSafeInteger)) return { code: 'UNAVAILABLE' };
  if (!quellenPassen || abgang.quelleId === zugang.quelleId || abgang.waehrung !== zugang.waehrung
    || abgang.isTest !== zugang.isTest || abgangBetrag >= 0 || zugangBetrag <= 0) return { code: 'VALIDATION_ERROR' };
  if (kartenauszahlung && Math.abs(abgangBetrag) !== zugangBetrag) return { code: 'VALIDATION_ERROR' };
  const abgangRest = await leseBewegungsrest(tx, mandant, abgangBewegungId, abgangBetrag);
  const zugangRest = await leseBewegungsrest(tx, mandant, zugangBewegungId, zugangBetrag);
  const restCents = Math.min(abgangRest, zugangRest);
  if (betragCents > restCents) return { code: 'VALIDATION_ERROR', grund: 'ueberOffen', restCents };

  try {
    const zuordnungen = await withTenantSavepoint(tx, async nested => {
      const zeilen = await nested.execute<Zuordnung>(sql`
        INSERT INTO public.geld_zuordnung (tenant_id, vorgang_id, client_event_id, position, von_typ, von_id,
          ziel_typ, ziel_id, art, betrag_cents, waehrung, wirksam_am, erfasst_von, is_test)
        SELECT b.tenant_id, ${clientEventId}::uuid, ${clientEventId}::uuid, v.position, 'bewegung', b.id::text,
          'transfer', ${clientEventId}::text, 'umbuchung', ${betragCents}::bigint, b.waehrung, b.buchungstag, ${auth.userId}::uuid, b.is_test
        FROM (VALUES (1, ${abgangBewegungId}::uuid), (2, ${zugangBewegungId}::uuid)) v(position, id)
        JOIN public.geld_bewegung b ON b.tenant_id = ${mandant} AND b.id = v.id
        ON CONFLICT (tenant_id, client_event_id, position) DO NOTHING
        RETURNING id::text, vorgang_id::text AS "vorgangId", position, betrag_cents::text AS "betragCents", art
      `);
      if (zeilen.length !== 2) throw bereitsGeschrieben;
      return zeilen.sort((links, rechts) => links.position - rechts.position);
    });
    return { code: 'OK', vorgangId: clientEventId, zuordnungen, replayed: false };
  } catch (error) {
    if (error === bereitsGeschrieben) return verbindeTransferInTransaction(tx, auth, eingabe);
    throw error;
  }
}
