import "server-only";
import { sql } from "drizzle-orm";
import { hasAuthorizationArea, type AuthorizationSnapshot } from "@/lib/server/authorization";
import type { PrivilegedTenantTransaction } from "@/lib/server/privilegedDb";
import { bewegungsarten, bewegungsDaten, bildeInhaltHash, bildeQuellSchluessel, nummeriereAuszugsbewegungen, type Auszugsbewegung, type RohBewegung } from "./geldSchluessel";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const waehrung = /^[A-Z]{3}$/u;

export class GeldBewegungFehler extends Error {
  constructor(readonly code: "FORBIDDEN" | "NOT_FOUND" | "VALIDATION_ERROR" | "CONFLICT") { super(code); }
}

type Erfassung = { neu: string[]; wiederholt: string[]; konflikte: string[] };

function istBuchungsdatum(tag: string): boolean {
  const datum = new Date(`${tag}T00:00:00.000Z`);
  return /^[1-9]\d{3}-\d{2}-\d{2}$/u.test(tag) && Number.isFinite(datum.getTime()) && datum.toISOString().slice(0, 10) === tag;
}

function istGueltigerBetrag(betrag: { betragCents: number; waehrung: string }): boolean {
  return Number.isSafeInteger(betrag.betragCents) && betrag.betragCents !== 0 && waehrung.test(betrag.waehrung);
}

function istGueltigeBewegung(zeile: RohBewegung): boolean {
  const { original } = zeile;
  return bewegungsarten.includes(zeile.art) && istGueltigerBetrag(zeile)
    && istBuchungsdatum(zeile.buchungstag) && (zeile.valuta == null || istBuchungsdatum(zeile.valuta))
    && (zeile.belegOriginalId == null || uuid.test(zeile.belegOriginalId))
    && (zeile.gegenparteiIbanKurz == null || /^[A-Z0-9]{4}$/u.test(zeile.gegenparteiIbanKurz))
    && (zeile.gegenparteiIbanSha256 == null || /^[a-f0-9]{64}$/u.test(zeile.gegenparteiIbanSha256))
    && (!original || (istGueltigerBetrag(original) && /^\d{1,10}(?:\.\d{1,8})?$/u.test(original.kurs)
      && Number(original.kurs) > 0 && !!original.kursQuelle.trim() && istBuchungsdatum(original.kursDatum)));
}

export async function erfasseBewegungenInTransaction(
  tx: PrivilegedTenantTransaction,
  auth: AuthorizationSnapshot,
  eingabe: Readonly<{ quelleId: string } & (
    | { auszugId: string; zeilen: readonly Auszugsbewegung[] }
    | { auszugId: null; zeilen: readonly RohBewegung[] }
  )>,
): Promise<Erfassung> {
  if (!auth.active || !hasAuthorizationArea(auth, "zahlungen") || auth.packageSwitches?.p4_geld === false) {
    throw new GeldBewegungFehler("FORBIDDEN");
  }
  const { auszugId, zeilen } = eingabe;
  if (!uuid.test(eingabe.quelleId) || (auszugId !== null && !uuid.test(auszugId))
    || !zeilen.every(istGueltigeBewegung)
    || (auszugId === null
      ? !zeilen.every(zeile => !!zeile.belegOriginalId)
      : !zeilen.every(zeile => Number.isSafeInteger(zeile.vorkommen) && zeile.vorkommen > 0))) {
    throw new GeldBewegungFehler("VALIDATION_ERROR");
  }

  const tenantId = auth.tenantId;
  const quelleId = eingabe.quelleId.toLowerCase();
  const [quelle] = await tx.execute<{ empfaengerkreis: string; is_test: boolean }>(sql`
    SELECT quelle.empfaengerkreis, quelle.is_test FROM public.quellen_register quelle
    WHERE quelle.tenant_id = ${tenantId} AND quelle.id = ${quelleId}::uuid AND (${auszugId}::uuid IS NULL OR EXISTS (
        SELECT 1 FROM public.geld_auszug auszug
        WHERE auszug.tenant_id = quelle.tenant_id AND auszug.quelle_id = quelle.id AND auszug.id = ${auszugId}::uuid
      ))
    FOR SHARE OF quelle
  `);
  if (!quelle) throw new GeldBewegungFehler("NOT_FOUND");
  // I08 ergänzt die Rechte für Lohnquellen und den Inhaber.
  if (quelle.empfaengerkreis !== "buchhaltung") throw new GeldBewegungFehler("FORBIDDEN");

  // Auch zwei Wiederholungen desselben Konflikts dürfen nur einen Konfliktbeleg erzeugen.
  const sperrschluessel = `geld-bewegung:${tenantId}:${quelleId}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${sperrschluessel}, 0))`);
  const ergebnis: Erfassung = { neu: [], wiederholt: [], konflikte: [] };
  // Auszugszeilen behalten die Nummer aus dem vollständigen Original auch bei Teilaufrufen.
  const bewegungen = auszugId === null ? nummeriereAuszugsbewegungen(zeilen) : zeilen;
  for (const zeile of bewegungen) {
    const schluessel = bildeQuellSchluessel(zeile, zeile.vorkommen - 1);
    const daten = JSON.stringify(bewegungsDaten(zeile));
    const inhaltHash = bildeInhaltHash(zeile);

    const [neu] = await tx.execute<{ id: string }>(sql`
      INSERT INTO public.geld_bewegung (
        tenant_id, quelle_id, auszug_id, eintrag_ref, quell_schluessel, inhalt_sha256, art, buchungstag, valuta,
        betrag_cents, waehrung, transaktions_ref, gegenpartei_name, gegenpartei_iban_kurz, gegenpartei_iban_sha256,
        verwendungszweck, beleg_original_id, original_waehrung, original_betrag_cents, kurs, kurs_quelle, kurs_datum,
        erfasst_von, is_test
      )
      SELECT ${tenantId}, ${quelleId}::uuid, ${auszugId}::uuid, ${zeile.eintragRef ?? null}, ${schluessel}, ${inhaltHash},
        daten.art, daten.buchungstag, daten.valuta, daten.betrag_cents, daten.waehrung, daten.transaktions_ref,
        daten.gegenpartei_name, daten.gegenpartei_iban_kurz, daten.gegenpartei_iban_sha256, daten.verwendungszweck,
        daten.beleg_original_id, daten.original_waehrung, daten.original_betrag_cents, daten.kurs, daten.kurs_quelle,
        daten.kurs_datum, ${auth.userId}::uuid, ${quelle.is_test}
      FROM jsonb_populate_record(NULL::public.geld_bewegung, ${daten}::jsonb) daten
      ON CONFLICT (tenant_id, quelle_id, quell_schluessel) DO NOTHING RETURNING id::text
    `);
    if (neu) {
      ergebnis.neu.push(neu.id);
      continue;
    }
    const [vorhanden] = await tx.execute<{ id: string; inhalt_sha256: string }>(sql`
      SELECT id::text, inhalt_sha256 FROM public.geld_bewegung
      WHERE tenant_id = ${tenantId} AND quelle_id = ${quelleId}::uuid AND quell_schluessel = ${schluessel}
    `);
    if (!vorhanden) throw new Error("GELD_BEWEGUNG_NACHWEIS_FEHLT");
    if (vorhanden.inhalt_sha256 === inhaltHash) {
      ergebnis.wiederholt.push(vorhanden.id);
      continue;
    }
    if (auszugId === null) throw new GeldBewegungFehler("CONFLICT");
    const [konflikt] = await tx.execute<{ id: string }>(sql`
      WITH abweichung AS (
        SELECT jsonb_object_agg(feld.key, jsonb_build_object('alt', to_jsonb(alt) -> feld.key, 'neu', feld.value)) AS felder
        FROM public.geld_bewegung alt
        CROSS JOIN jsonb_each(to_jsonb(jsonb_populate_record(NULL::public.geld_bewegung, ${daten}::jsonb))) feld
        WHERE alt.tenant_id = ${tenantId} AND alt.id = ${vorhanden.id}::uuid
          AND ${daten}::jsonb ? feld.key AND (to_jsonb(alt) -> feld.key) IS DISTINCT FROM feld.value
      ), vorhanden AS (
        SELECT konflikt.id FROM public.geld_bewegung_konflikt konflikt CROSS JOIN abweichung
        WHERE konflikt.tenant_id = ${tenantId} AND konflikt.bewegung_id = ${vorhanden.id}::uuid
          AND konflikt.auszug_id = ${auszugId}::uuid AND konflikt.abweichung = abweichung.felder
      ), neu AS (
        INSERT INTO public.geld_bewegung_konflikt (tenant_id, bewegung_id, auszug_id, abweichung)
        SELECT ${tenantId}, ${vorhanden.id}::uuid, ${auszugId}::uuid, felder FROM abweichung
        WHERE felder IS NOT NULL AND NOT EXISTS (SELECT 1 FROM vorhanden) RETURNING id
      )
      SELECT id::text FROM neu UNION ALL SELECT id::text FROM vorhanden
    `);
    if (!konflikt) throw new Error("GELD_BEWEGUNG_KONFLIKTNACHWEIS_FEHLT");
    ergebnis.konflikte.push(konflikt.id);
  }
  return ergebnis;
}
