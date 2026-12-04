import "server-only";

import { sql } from "drizzle-orm";
import type { PrivilegedTenantTransaction } from "@/lib/server/privilegedDb";
import { normaliseOrderPositionUnit } from "@/lib/orderPositionContract";
import { berechneTeilmeldungsstand, type Teilmeldung } from "../domain/teilmeldung";
import { qualifiziereGesamtstueckzahl } from "../domain/gesamtstueckzahl";
import { leseAusschuss } from "./ausschuss";

const MELDUNG = "ORDER_ITEM_QUANTITY_REPORTED_V1";
const RUECKNAHME = "ORDER_ITEM_QUANTITY_REVERSED_V1";

type Beleg = {
  itemId: string;
  eventId: string;
  version: number;
  erfasstAm: string;
  gesamtStueckzahl: number;
  meldung: Teilmeldung;
  zurueckgenommen: boolean;
};

type Teilmeldungsstand = NonNullable<ReturnType<typeof berechneTeilmeldungsstand>> & {
  ausschussBasisVersion: number | null;
  wirksameBelege: readonly Beleg[];
};

/** Liest auch eine vollständig zurückgenommene Mengenhistorie als Mengenbeleg. */
export async function leseTeilmeldungsstaende(
  tx: PrivilegedTenantTransaction,
  mandant: string,
  auftragId: string,
  bisVersion?: number,
) {
  const belege = await tx.execute<Beleg>(sql`
    SELECT meldung.item_id AS "itemId", meldung.id AS "eventId",
      (meldung.payload->>'gesamtStueckzahl')::double precision AS "gesamtStueckzahl",
      meldung.aggregate_version AS version,
      to_char(meldung.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "erfasstAm",
      meldung.payload->'meldung' AS meldung,
      EXISTS (
        SELECT 1 FROM public.events ruecknahme
        WHERE ruecknahme.tenant_id = meldung.tenant_id
          AND ruecknahme.order_id = meldung.order_id AND ruecknahme.item_id = meldung.item_id
          AND ruecknahme.event_type = ${RUECKNAHME} AND ruecknahme.status = 'success'
          AND ruecknahme.payload->>'reversesEventId' = meldung.id::text
          AND (${bisVersion ?? null}::integer IS NULL OR ruecknahme.aggregate_version <= ${bisVersion ?? null}::integer)
      ) AS "zurueckgenommen"
    FROM public.events meldung
    WHERE meldung.tenant_id = ${mandant} AND meldung.order_id = ${auftragId}
      AND meldung.event_type = ${MELDUNG} AND meldung.status = 'success'
      AND (${bisVersion ?? null}::integer IS NULL OR meldung.aggregate_version <= ${bisVersion ?? null}::integer)
    ORDER BY meldung.item_id, meldung.aggregate_version, meldung.id
  `);
  const staende = new Map<string, Teilmeldungsstand>();
  if (!belege.length) return staende;
  const ausschuss = new Map((await leseAusschuss(tx, mandant, [auftragId], bisVersion))
    .map(meldung => [meldung.itemId, meldung]));
  const belegeJeTeil = new Map<string, Beleg[]>();
  for (const beleg of belege) {
    const vorhandene = belegeJeTeil.get(beleg.itemId);
    if (vorhandene) vorhandene.push(beleg);
    else belegeJeTeil.set(beleg.itemId, [beleg]);
  }

  for (const [itemId, meldungen] of belegeJeTeil) {
    const beleg = ausschuss.get(itemId);
    // Der absolute Ausschussbeleg bleibt bei Teilmeldungen und Korrekturen maßgeblich.
    const stand = berechneTeilmeldungsstand(meldungen, beleg ? Number(beleg.menge) : undefined);
    if (!stand) continue;
    if ((!beleg && stand.abgeschlossen.ausschuss > 0)
      || beleg?.gesamt != null && Number(beleg.gesamt) !== stand.gesamtStueckzahl) {
      throw Error("ORDER_ITEM_QUANTITY_SCRAP_CONFLICT");
    }
    staende.set(itemId, {
      ...stand,
      ausschussBasisVersion: beleg?.absoluteVersion ?? null,
      wirksameBelege: meldungen.filter(meldung => !meldung.zurueckgenommen),
    });
  }
  return staende;
}

/** Liefert innerhalb der Auftragssperre auch die erste Meldung auf einer Altposition. */
export async function leseTeilmeldungsPosition(
  tx: PrivilegedTenantTransaction,
  mandant: string,
  input: { orderId: string; itemId: string; version: number; gesamtStueckzahl?: number },
): Promise<Teilmeldungsstand | null> {
  const { orderId, itemId, version, gesamtStueckzahl } = input;
  const bestehend = (await leseTeilmeldungsstaende(tx, mandant, orderId, version)).get(itemId);
  if (bestehend) return bestehend;
  const [teil] = await tx.execute<{ menge: string; einheit: string | null }>(sql`
    SELECT quantity::text AS menge, unit AS einheit FROM public.items
    WHERE tenant_id=${mandant} AND order_id=${orderId} AND id=${itemId}
  `);
  if (!teil) return null;
  const ausschussBeleg = (await leseAusschuss(tx, mandant, [orderId], version)).find(beleg => beleg.itemId === itemId);
  const zaehlung = qualifiziereGesamtstueckzahl(
    normaliseOrderPositionUnit(teil.einheit), Number(teil.menge),
    [ausschussBeleg?.gesamt == null ? undefined : Number(ausschussBeleg.gesamt), gesamtStueckzahl]
      .filter((wert): wert is number => wert !== undefined),
  );
  if (zaehlung.art !== "belegt") return null;
  const ausschuss = Number(ausschussBeleg?.menge ?? 0);
  if (!Number.isSafeInteger(ausschuss) || ausschuss < 0 || ausschuss > zaehlung.stueckzahl) {
    throw Error("ORDER_ITEM_QUANTITY_SCRAP_CONFLICT");
  }
  return {
    gesamtStueckzahl: zaehlung.stueckzahl,
    abgeschlossen: { gut: 0, ausschuss, rueckgabe: 0 },
    offen: zaehlung.stueckzahl - ausschuss,
    meldungen: new Map(),
    ausschussBasisVersion: ausschussBeleg?.absoluteVersion ?? null,
    wirksameBelege: [],
  };
}
