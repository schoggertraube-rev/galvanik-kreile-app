import "server-only";

import { sql } from "drizzle-orm";
import type { PrivilegedTenantTransaction } from "@/lib/server/privilegedDb";
import { berechneTeilmeldungsstand, type Teilmeldung } from "../domain/teilmeldung";
import { leseAusschuss } from "./ausschuss";

const MELDUNG = "ORDER_ITEM_QUANTITY_REPORTED_V1";
const RUECKNAHME = "ORDER_ITEM_QUANTITY_REVERSED_V1";

type Beleg = {
  itemId: string;
  eventId: string;
  gesamtStueckzahl: number;
  meldung: Teilmeldung;
  zurueckgenommen: boolean;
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
  const staende = new Map<string, NonNullable<ReturnType<typeof berechneTeilmeldungsstand>>>();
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
    staende.set(itemId, stand);
  }
  return staende;
}
