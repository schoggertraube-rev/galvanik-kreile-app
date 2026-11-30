import "server-only";

import { sql } from "drizzle-orm";
import { hasAuthorizationArea } from "@/lib/auth/authorizationContract";
import type { AuthorizationSnapshot } from "@/lib/server/authorization";
import type { PrivilegedTenantTransaction } from "@/lib/server/privilegedDb";
import { leseMehrarbeitsfreigabe, verteileMehrarbeit, type Auftragsmehrarbeit } from "../domain/mehrarbeitSpielraum";

type Zeitposition = Auftragsmehrarbeit["positionen"][number];
type Zusage = Auftragsmehrarbeit["zusagen"][number];

type Mehrarbeitsgrenzen = {
  spielraumBasispunkte: number;
  stoppBasispunkte: number;
};

/** Die Auftragsprojektion liefert den belegten Netto-KV bzw. das Netto der Grundpositionen. */
export async function mehrarbeitStand(
  tx: PrivilegedTenantTransaction,
  auth: AuthorizationSnapshot,
  nettoJeAuftrag: ReadonlyMap<string, number>,
  leseGrenzen: (tx: PrivilegedTenantTransaction, tenantId: string) => Promise<Mehrarbeitsgrenzen | null>,
) {
  type Grenzstand = Pick<ReturnType<typeof verteileMehrarbeit>, "spielraumCent" | "stoppCent" | "ueberSpielraum" | "ueberStopp">;
  const stand = new Map<string, Grenzstand>();
  if (!auth.active || auth.packageSwitches?.p3_werkstatt !== true
    || !hasAuthorizationArea(auth, "auftraege") || !hasAuthorizationArea(auth, "preise")) return stand;
  if (nettoJeAuftrag.size === 0) return stand;

  const grenzen = await leseGrenzen(tx, auth.tenantId);
  if (!grenzen) return null;
  const buchungen = await leseMehrarbeitBuchungenInTransaction(tx, auth.tenantId, [...nettoJeAuftrag.keys()]);
  for (const [auftragId, nettoCent] of nettoJeAuftrag) {
    const buchung = buchungen.get(auftragId);
    if (!buchung || !Number.isSafeInteger(nettoCent) || nettoCent < 0) throw Error("ORDER_EXTRA_WORK_BASIS_INVALID");
    const { spielraumCent, stoppCent, ueberSpielraum, ueberStopp } = verteileMehrarbeit(
      buchung.positionen, nettoCent, grenzen.spielraumBasispunkte, grenzen.stoppBasispunkte, buchung.zusagen,
    );
    stand.set(auftragId, { spielraumCent, stoppCent, ueberSpielraum, ueberStopp });
  }
  return stand;
}

export async function leseMehrarbeitBuchungenInTransaction(
  tx: PrivilegedTenantTransaction,
  tenantId: string,
  auftragIds: readonly string[],
): Promise<ReadonlyMap<string, Auftragsmehrarbeit>> {
  const auftraege = new Map<string, { positionen: Zeitposition[]; zusagen: Zusage[] }>(
    auftragIds.map(id => [id, { positionen: [], zusagen: [] }]),
  );
  if (auftraege.size === 0) return auftraege;
  const ids = sql.join([...auftraege.keys()].map(id => sql`${id}`), sql`, `);
  const zeilen = await tx.execute<
    | { order_id: string; kind: "position"; event_id: string; data: Zeitposition }
    | { order_id: string; kind: "zusage"; event_id: string; data: { freigabe: unknown; buchungsstand: Zusage["buchungsstand"] | null } }
  >(sql`
    SELECT zeit.order_id, 'position' AS kind, buchung.event_id,
      jsonb_build_object(
        'id', zeit.line_id, 'version', zeit.line_version, 'itemId', zeit.item_id,
        'catalogPositionId', zeit.catalog_position_id, 'minuten', zeit.minutes,
        'stundensatzCent', zeit.hourly_rate_cents,
        'gebuchtAm', to_char(buchung.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'buchungsId', buchung.event_id
      ) AS data
    FROM private.v_order_extra_work_live_v1 zeit
    JOIN private.v_order_item_extra_work_receipts_v1 buchung ON buchung.tenant_id = zeit.tenant_id
      AND buchung.order_id = zeit.order_id AND buchung.line_id = zeit.line_id::text
      AND buchung.line_version = zeit.line_version AND buchung.active AND buchung.integrity_ok
    WHERE zeit.tenant_id = ${tenantId} AND zeit.order_id IN (${ids}) AND zeit.integrity_ok
    UNION ALL
    SELECT zusage.order_id, 'zusage' AS kind, zusage.id AS event_id,
      jsonb_build_object('freigabe', zusage.payload, 'buchungsstand', (
        SELECT jsonb_agg(jsonb_build_object(
          'id', buchung.line_id, 'version', buchung.line_version, 'minuten', buchung.minutes,
          'gebuchtAm', to_char(buchung.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          'buchungsId', buchung.event_id, 'stundensatzCent', COALESCE(eingefroren.satz, lebend.satz),
          'verbliebeneMinuten', LEAST(buchung.minutes, fortschreibung.minuten)
        ))
        FROM jsonb_to_recordset(zusage.payload->'positions') bezug("lineId" text, "lineVersion" integer)
        JOIN private.v_order_item_extra_work_receipts_v1 buchung
          ON buchung.tenant_id = zusage.tenant_id AND buchung.order_id = zusage.order_id
          AND buchung.line_id = bezug."lineId" AND buchung.line_version = bezug."lineVersion"
          AND buchung.active AND buchung.integrity_ok
        CROSS JOIN LATERAL (
          SELECT min(CASE WHEN aktiv.active THEN aktiv.minutes ELSE 0 END) AS minuten
          FROM private.v_order_item_extra_work_receipts_v1 aktiv
          WHERE aktiv.tenant_id = buchung.tenant_id AND aktiv.order_id = buchung.order_id
            AND aktiv.line_id = buchung.line_id AND aktiv.line_version >= buchung.line_version
            AND aktiv.integrity_ok
        ) fortschreibung
      )) AS data
    FROM public.events zusage
    LEFT JOIN LATERAL (
      SELECT stand.hourly_rate_cents AS satz FROM private.v_order_freeze_state_v1 stand
      WHERE stand.tenant_id = zusage.tenant_id AND stand.order_id = zusage.order_id AND stand.integrity_ok
        AND stand.frozen_at <= zusage.created_at AT TIME ZONE 'UTC'
        AND (stand.corrected_at IS NULL OR stand.corrected_at > zusage.created_at AT TIME ZONE 'UTC')
      ORDER BY stand.order_version DESC LIMIT 1
    ) eingefroren ON true
    LEFT JOIN LATERAL (
      SELECT satz.hourly_rate_cents AS satz FROM private.v_extra_work_rate_receipts_v1 satz
      WHERE satz.tenant_id = zusage.tenant_id AND satz.integrity_ok
        AND satz.occurred_at <= zusage.created_at AT TIME ZONE 'UTC'
      ORDER BY satz.aggregate_version DESC LIMIT 1
    ) lebend ON eingefroren.satz IS NULL
    WHERE zusage.tenant_id = ${tenantId} AND zusage.order_id IN (${ids})
      AND zusage.event_type = 'ORDER_EXTRA_WORK_APPROVED_V1' AND zusage.event_schema_version = 1 AND zusage.status = 'success'
    ORDER BY 1, 2, 3
  `);

  for (const zeile of zeilen) {
    const auftrag = auftraege.get(zeile.order_id);
    if (!auftrag) throw Error("ORDER_EXTRA_WORK_SOURCE_INVALID");
    if (zeile.kind === "position") {
      if (auftrag.positionen.some(position => position.id === zeile.data.id)) throw Error("ORDER_EXTRA_WORK_SOURCE_AMBIGUOUS");
      auftrag.positionen.push(zeile.data);
    } else {
      const zusage = leseMehrarbeitsfreigabe(zeile.data.freigabe);
      if (!zusage) throw Error("ORDER_EXTRA_WORK_APPROVAL_SOURCE_INVALID");
      const aktiveIds = new Set(auftrag.positionen.map(position => position.id));
      if (!zusage.positions.some(bezug => aktiveIds.has(bezug.lineId))) {
        auftrag.zusagen.push({ ...zusage, eventId: zeile.event_id, buchungsstand: [] });
        continue;
      }
      const { buchungsstand } = zeile.data;
      if (!buchungsstand || buchungsstand.length !== zusage.positions.length
        || new Set(buchungsstand.map(buchung => buchung.id)).size !== zusage.positions.length
        || buchungsstand.some(buchung => !Number.isSafeInteger(buchung.stundensatzCent) || buchung.stundensatzCent < 1)) {
        throw Error("ORDER_EXTRA_WORK_APPROVAL_SOURCE_INVALID");
      }
      auftrag.zusagen.push({ ...zusage, eventId: zeile.event_id, buchungsstand });
    }
  }
  return auftraege;
}
