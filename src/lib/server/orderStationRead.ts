import "server-only";

import { sql } from "drizzle-orm";
import { orderPositionSurfaceLabel } from "@/lib/orderPositionContract";
import { berlinCalendarDay, leseBetriebsruhetage } from "@/lib/domain/workingDays";
import { fertigtermin, zeigeFertigtermin } from "@/modules/orders/public";
import type { OperationalOrder, OperationalOrderItem } from "@/lib/types/operationalOrder";
import type { AuthorizationSnapshot } from "@/lib/server/authorization";
import type {
  OrderStationCorrectionReceipt,
  OrderStationTransitionReceipt,
} from "@/lib/server/commands/orderStationCommand";
import { withPrivilegedTenantTransaction, type PrivilegedTenantTransaction } from "@/lib/server/privilegedDb";

type Station = "wareneingang" | "angenommen" | "galvanik";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type QueueRow = {
  ausgabe_frei?:boolean;
  id: string;
  tenant_id: string;
  version: number;
  order_number: string;
  customer_id: string;
  customer_name: string | null;
  title: string;
  task: string | null;
  station: string;
  current_station: string | null;
  current_station_id: string | null;
  status: string;
  intake_date: Date | string | null;
  due_date: Date | string | null;
  due_date_text: string | null;
  handover_mode: "pickup" | "shipping" | null;
  created_at: Date | string | null;
  server_changed_at?: Date | string | null;
  tenant_integrity_ok: boolean;
  parts: unknown;
};

type QueueCountRow = {
  order_count: number | string;
  invalid_count: number | string;
};

type ReceiptRow = {
  event_id: string;
  tenant_id: string;
  order_id: string;
  client_event_id: string;
  correlation_id: string;
  event_schema_version: number;
  aggregate_version: number;
  from_station: string;
  to_station: string;
  actor_id: string;
  occurred_at: Date | string;
};

export type OrderStationReceiptReadInput = {
  orderId: string;
  clientEventId: string;
};

type CorrectionReceiptRow = {
  event_id: string;
  tenant_id: string;
  order_id: string;
  client_event_id: string;
  correlation_id: string;
  event_schema_version: number;
  aggregate_version: number;
  from_station: string;
  to_station: string;
  actor_id: string;
  occurred_at: Date | string;
  reason: string;
};

export type OrderStationCorrectionReceiptReadInput = {
  orderId: string;
  clientEventId: string;
};

function toSafeIsoDate(value: Date | string | null | undefined): string {
  if (value === null || value === undefined) return "";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
}

function parseDateOnlyText(textDate: string | null | undefined): string {
  // Null/undefined is acceptable (unknown date, established tuple)
  if (textDate === null || textDate === undefined) return "";

  // Any non-null, non-undefined value must be valid YYYY-MM-DD
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRegex.test(textDate.trim())) {
    throw new Error("ORDER_DUE_DATE_TEXT_INVALID");
  }

  const trimmed = textDate.trim();
  // Validate as actual calendar date
  const [, month, day] = trimmed.split("-").map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error("ORDER_DUE_DATE_TEXT_INVALID");
  }

  // Construct canonical ISO format with UTC midnight
  return `${trimmed}T00:00:00.000Z`;
}

function isPositiveVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isNullableNonBlankString(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.trim().length > 0);
}

function parseParts(value: unknown, row: QueueRow): OperationalOrderItem[] {
  if (!Array.isArray(value)) {
    throw new Error("ORDER_ITEM_READMODEL_INVALID");
  }

  return value.map((candidate) => {
    if (candidate === null || typeof candidate !== "object") {
      throw new Error("ORDER_ITEM_READMODEL_INVALID");
    }
    const item = candidate as Record<string, unknown>;
    const createdAt = new Date(String(item.createdAt ?? ""));
    if (
      typeof item.id !== "string" ||
      item.tenantId !== row.tenant_id ||
      item.orderId !== row.id ||
      item.customerId !== row.customer_id ||
      typeof item.name !== "string" ||
      typeof item.quantity !== "number" ||
      Number.isNaN(createdAt.getTime())
    ) {
      throw new Error("ORDER_ITEM_OWNERSHIP_INVALID");
    }

    return {
      id: item.id,
      tenantId: item.tenantId,
      orderId: item.orderId,
      customerId: item.customerId,
      name: item.name,
      quantity: item.quantity,
      currentStationId: typeof item.currentStationId === "string" ? item.currentStationId : null,
      material: typeof item.material === "string" ? item.material : null,
      surfaceRequested: typeof item.surfaceRequested === "string" ? orderPositionSurfaceLabel(item.surfaceRequested) : null,
      photoIds: Array.isArray(item.photoIds) && item.photoIds.every((id) => typeof id === "string")
        ? item.photoIds
        : null,
      photo: typeof item.photo === "string" ? item.photo : null,
      repairTypes: Array.isArray(item.repairTypes) && item.repairTypes.every((entry) => typeof entry === "string")
        ? item.repairTypes
        : null,
      stationSequence: item.stationSequence,
      currentStep: typeof item.currentStep === "number" ? item.currentStep : null,
      internalNotes: typeof item.internalNotes === "string" ? item.internalNotes : null,
      createdAt,
    };
  });
}

type TerminAnzeige = (row: QueueRow, dueDate: string) => ReturnType<typeof zeigeFertigtermin> & {
  terminStand: ReturnType<typeof fertigtermin>;
};

export type TerminEinstellungenLeser = (tx: PrivilegedTenantTransaction, tenantId: string) => Promise<{
  betriebsruhe: unknown;
  versandpufferArbeitstage: number;
  knappAbArbeitstagen: number | null;
}>;

export async function leseFertigterminKalender(
  tx: PrivilegedTenantTransaction, tenantId: string, liesEinstellungen: TerminEinstellungenLeser,
) {
  const einstellungen = await liesEinstellungen(tx, tenantId);
  return { ...einstellungen, betriebsruhe: leseBetriebsruhetage(einstellungen.betriebsruhe) };
}

async function leseTerminAnzeige(
  tx: PrivilegedTenantTransaction, tenantId: string, rows: QueueRow[], liesEinstellungen?: TerminEinstellungenLeser,
  fuerHeute = false, heute = berlinCalendarDay(),
): Promise<TerminAnzeige> {
  const hatLiefertermin = rows.some(row =>
    (fuerHeute || row.status !== "blocked") && row.handover_mode && parseDateOnlyText(row.due_date_text),
  );
  if (hatLiefertermin && !liesEinstellungen) throw Error("BETRIEBSKALENDER_LESER_FEHLT");
  const kalender = hatLiefertermin && liesEinstellungen
    ? await leseFertigterminKalender(tx, tenantId, liesEinstellungen)
    : null;
  return (row, dueDate) => {
    const auftrag = { dueDate: dueDate.slice(0, 10) || null, handoverMode: row.handover_mode };
    const terminStand = kalender && fertigtermin(auftrag, kalender, heute);
    return { ...zeigeFertigtermin(auftrag, kalender, heute, row.status === "blocked", terminStand), terminStand };
  };
}

function mapOperationalQueueRow(row: QueueRow, tenantId: string, zeigeTermin: TerminAnzeige): OperationalOrder {
  const stationValues = [row.station, row.current_station, row.current_station_id]
    .filter((value): value is string => typeof value === "string");

  if (row.tenant_id !== tenantId || row.tenant_integrity_ok !== true) {
    throw new Error("ORDER_OWNERSHIP_INVALID");
  }

  if (
    typeof row.id !== "string" ||
    row.id.length === 0 ||
    !isPositiveVersion(row.version) ||
    typeof row.order_number !== "string" ||
    row.order_number.length === 0 ||
    typeof row.customer_id !== "string" ||
    row.customer_id.length === 0 ||
    !isNullableString(row.customer_name) ||
    typeof row.title !== "string" ||
    row.title.length === 0 ||
    !isNullableString(row.task) ||
    typeof row.station !== "string" ||
    row.station.trim().length === 0 ||
    !isNullableNonBlankString(row.current_station) ||
    !isNullableNonBlankString(row.current_station_id) ||
    stationValues.some((value) => value !== stationValues[0]) ||
    typeof row.status !== "string" ||
    row.status.length === 0
  ) {
    throw new Error("ORDER_READMODEL_INVALID");
  }

  const parts = parseParts(row.parts, row);
  const dueDate = parseDateOnlyText(row.due_date_text);
  const priority = zeigeTermin(row, dueDate);
  const currentStationId = row.station;

  return {
    id: row.id,
    version: row.version,
    ...(typeof row.ausgabe_frei==='boolean'?{ausgabeFrei:row.ausgabe_frei}:{}),
    orderNumber: row.order_number,
    customerId: row.customer_id,
    customerName: row.customer_name,
    title: row.title,
    task: row.task,
    itemDescription: row.task || parts[0]?.name || null,
    surfaceRequested: parts[0]?.surfaceRequested || null,
    station: currentStationId,
    status: row.status,
    statusText: priority.statusText,
    risk: priority.risk,
    currentStationId,
    parts,
    intakeDate: toSafeIsoDate(row.intake_date),
    dueDate,
    terminStand: priority.terminStand,
    dueLabel: priority.dueLabel,
    dueValue: priority.dueValue,
    ...("kurzfrist" in priority && priority.kurzfrist ? {kurzfrist:priority.kurzfrist} : {}),
    createdAt: toSafeIsoDate(row.created_at) || undefined,
    ...('server_changed_at' in row ? {serverChangedAt:toSafeIsoDate(row.server_changed_at)||null} : {}),
  };
}

function mapOperationalQueueRows(rows: QueueRow[], tenantId: string, zeigeTermin: TerminAnzeige): OperationalOrder[] {
  return rows.map((row) => mapOperationalQueueRow(row, tenantId, zeigeTermin));
}

function parseSafeCount(value: number | string): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error("ORDER_COUNT_READMODEL_INVALID");
  }
  return parsed;
}

/** Fresh per invocation, tenant-bound full operational read port. */
export async function readTenantOperationalOrders(
  authorization: Pick<AuthorizationSnapshot, "tenantId">,
  liesEinstellungen?: TerminEinstellungenLeser,
  projection?:{purpose:'today'; heute?:string},
): Promise<OperationalOrder[]> {
  return withPrivilegedTenantTransaction(authorization, async (tx) => {
    // Same canonical view and mapper. Today does not display release authority
    // or per-order change timestamps; selecting queue.* needlessly evaluates
    // those correlated physical/financial proofs for every displayed row.
    const rows = await tx.execute<QueueRow>(sql`
      SELECT ${projection?.purpose==='today'?sql`queue.id,queue.tenant_id,queue.version,queue.order_number,queue.customer_id,queue.customer_name,
        queue.title,queue.task,queue.station,queue.current_station,queue.current_station_id,queue.status,queue.handover_mode,
        queue.intake_date,queue.due_date,queue.created_at,queue.tenant_integrity_ok,queue.parts`:sql`queue.*,
        (SELECT max(event.created_at) FROM public.events event
         WHERE event.tenant_id = queue.tenant_id AND event.order_id = queue.id) AS server_changed_at`},
        queue.due_date::date::text AS due_date_text
      FROM private.v_operational_station_queue_v1 queue
      ORDER BY created_at DESC,id
    `);
    const zeigeTermin = await leseTerminAnzeige(tx, authorization.tenantId, rows, liesEinstellungen, projection?.purpose === "today", projection?.heute);
    return mapOperationalQueueRows(rows, authorization.tenantId, zeigeTermin);
  });
}

/** Count from the same tenant-bound v1 read port; any corrupt aggregate fails closed. */
export async function readTenantOperationalOrderCount(
  authorization: Pick<AuthorizationSnapshot, "tenantId">,
): Promise<number> {
  return withPrivilegedTenantTransaction(authorization, async (tx) => {
    const rows = await tx.execute<QueueCountRow>(sql`
      SELECT
        count(*)::int AS order_count,
        count(*) FILTER (
          WHERE tenant_id IS DISTINCT FROM ${authorization.tenantId}
             OR tenant_integrity_ok IS NOT TRUE
             OR version IS NULL
             OR version <= 0
             OR nullif(btrim(id), '') IS NULL
             OR nullif(btrim(order_number), '') IS NULL
             OR nullif(btrim(customer_id), '') IS NULL
             OR nullif(btrim(title), '') IS NULL
             OR nullif(btrim(station), '') IS NULL
             OR nullif(btrim(status), '') IS NULL
             OR (current_station IS NOT NULL AND nullif(btrim(current_station), '') IS NULL)
             OR (current_station_id IS NOT NULL AND nullif(btrim(current_station_id), '') IS NULL)
             OR (current_station IS NOT NULL AND current_station IS DISTINCT FROM station)
             OR (current_station_id IS NOT NULL AND current_station_id IS DISTINCT FROM station)
        )::int AS invalid_count
      FROM private.v_operational_station_queue_v1
    `);
    if (rows.length !== 1 || !rows[0]) {
      throw new Error("ORDER_COUNT_READMODEL_INVALID");
    }
    const count = parseSafeCount(rows[0].order_count);
    if (parseSafeCount(rows[0].invalid_count) !== 0) {
      throw new Error("ORDER_OWNERSHIP_INVALID");
    }
    return count;
  });
}

/**
 * Fresh, tenant-bound W3 station read. Its station is internal and selected only
 * by a server action after authorization; it is never a client supplied route value.
 */
export async function readTenantStationOrders(
  authorization: Pick<AuthorizationSnapshot, "tenantId">,
  station: Station,
  liesEinstellungen?: TerminEinstellungenLeser,
): Promise<OperationalOrder[]> {
  const { tenantId } = authorization;
  return withPrivilegedTenantTransaction({ tenantId }, async (tx) => {
    const rows = await tx.execute<QueueRow>(station === "galvanik" ? sql`
      SELECT queue.*, queue.due_date::date::text AS due_date_text
      FROM private.v_operational_station_queue_v1 queue
      WHERE station IN ('galvanik', 'fertig')
        AND current_station = station
        AND current_station_id = station
        AND status = station
      ORDER BY created_at DESC
    ` : sql`
      SELECT queue.*, queue.due_date::date::text AS due_date_text
      FROM private.v_operational_station_queue_v1 queue
      WHERE station = 'angenommen'
        AND (current_station = 'angenommen' OR current_station IS NULL)
        AND (current_station_id = 'angenommen' OR current_station_id IS NULL)
      ORDER BY created_at DESC
    `);

    const zeigeTermin = await leseTerminAnzeige(tx, tenantId, rows, liesEinstellungen);
    return mapOperationalQueueRows(rows, tenantId, zeigeTermin);
  });
}

export async function readTenantOrderStationReceipt(
  authorization: Pick<AuthorizationSnapshot, "tenantId">,
  input: OrderStationReceiptReadInput,
): Promise<OrderStationTransitionReceipt | null> {
  if (
    !input ||
    typeof input.orderId !== "string" ||
    input.orderId.trim().length === 0 ||
    typeof input.clientEventId !== "string" ||
    !UUID_PATTERN.test(input.clientEventId)
  ) {
    throw new Error("ORDER_STATION_RECEIPT_INPUT_INVALID");
  }

  return withPrivilegedTenantTransaction(authorization, async (tx) => {
    const rows = await tx.execute<ReceiptRow>(sql`
      SELECT *
      FROM private.v_order_station_receipts_v1
      WHERE order_id = ${input.orderId}
        AND client_event_id = ${input.clientEventId}
      LIMIT 2
    `);

    if (rows.length === 0) return null;
    const row = rows[0];
    const occurredAt = row ? toSafeIsoDate(row.occurred_at) : "";
    if (
      rows.length !== 1 ||
      !row ||
      row.tenant_id !== authorization.tenantId ||
      row.order_id !== input.orderId ||
      row.client_event_id !== input.clientEventId ||
      !UUID_PATTERN.test(row.correlation_id) ||
      row.event_schema_version !== 1 ||
      !isPositiveVersion(row.aggregate_version) ||
      row.from_station !== "angenommen" ||
      row.to_station !== "galvanik" ||
      !UUID_PATTERN.test(row.actor_id) ||
      !occurredAt
    ) {
      throw new Error("ORDER_STATION_RECEIPT_INVALID");
    }

    return {
      eventId: row.event_id,
      clientEventId: row.client_event_id,
      correlationId: row.correlation_id,
      eventSchemaVersion: 1,
      orderId: row.order_id,
      aggregateVersion: row.aggregate_version,
      fromStation: "angenommen",
      toStation: "galvanik",
      actorId: row.actor_id,
      occurredAt,
    };
  });
}

/**
 * D-F12-004: fresh, tenant-bound read port for the persisted correction
 * receipt, mirroring readTenantOrderStationReceipt exactly but against
 * private.v_order_station_correction_receipts_v1. Absence is a plain `null`;
 * any inconsistent multi-row or invalid projection fails closed.
 */
export async function readTenantOrderStationCorrectionReceipt(
  authorization: Pick<AuthorizationSnapshot, "tenantId">,
  input: OrderStationCorrectionReceiptReadInput,
): Promise<OrderStationCorrectionReceipt | null> {
  if (
    !input ||
    typeof input.orderId !== "string" ||
    input.orderId.trim().length === 0 ||
    typeof input.clientEventId !== "string" ||
    !UUID_PATTERN.test(input.clientEventId)
  ) {
    throw new Error("ORDER_STATION_CORRECTION_RECEIPT_INPUT_INVALID");
  }

  return withPrivilegedTenantTransaction(authorization, async (tx) => {
    const rows = await tx.execute<CorrectionReceiptRow>(sql`
      SELECT *
      FROM private.v_order_station_correction_receipts_v1
      WHERE order_id = ${input.orderId}
        AND client_event_id = ${input.clientEventId}
      LIMIT 2
    `);

    if (rows.length === 0) return null;
    const row = rows[0];
    const occurredAt = row ? toSafeIsoDate(row.occurred_at) : "";
    if (
      rows.length !== 1 ||
      !row ||
      row.tenant_id !== authorization.tenantId ||
      row.order_id !== input.orderId ||
      row.client_event_id !== input.clientEventId ||
      !UUID_PATTERN.test(row.correlation_id) ||
      row.event_schema_version !== 1 ||
      !isPositiveVersion(row.aggregate_version) ||
      row.from_station !== "galvanik" ||
      row.to_station !== "angenommen" ||
      !UUID_PATTERN.test(row.actor_id) ||
      typeof row.reason !== "string" ||
      row.reason.trim().length === 0 ||
      !occurredAt
    ) {
      throw new Error("ORDER_STATION_CORRECTION_RECEIPT_INVALID");
    }

    return {
      eventId: row.event_id,
      clientEventId: row.client_event_id,
      correlationId: row.correlation_id,
      eventSchemaVersion: 1,
      orderId: row.order_id,
      aggregateVersion: row.aggregate_version,
      fromStation: "galvanik",
      toStation: "angenommen",
      actorId: row.actor_id,
      occurredAt,
      reason: row.reason,
    };
  });
}
