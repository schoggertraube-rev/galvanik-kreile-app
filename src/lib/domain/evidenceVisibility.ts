/** S11: metadata of the same stored original, never a copy of its bytes. */
export type ChangeEvidenceVisibilityInput={evidenceKey:string;customerVisible:boolean;expectedVersion:number;clientEventId:string};

/** Pure transport validation; importing a reader must not initialize a DB. */
export function splitUploadVisibility(input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input))return {valid:true,base:input,requested:undefined};
 const base={...input} as Record<string,unknown>;
 const present=Object.hasOwn(base,'customerVisible'),requested=base.customerVisible;
 delete base.customerVisible;
 return {valid:!present||typeof requested==='boolean',base,requested:typeof requested==='boolean'?requested:undefined};
}
export type EvidenceVisibility = {
  customerVisible: boolean;
  version: number;
  eventId: string | null;
  actorId: string | null;
  occurredAt: string | null;
};

export type EvidenceVisibilityRow = {
  customer_visible: boolean;
  visibility_version: number;
  visibility_event_id: string | null;
  visibility_actor_id: string | null;
  visibility_occurred_at: Date | string | null;
};

/** The SQL projection alone supplies the explicit N9 default. Missing columns
 * are a broken source, not an alternative JavaScript default. */
export function mapEvidenceVisibility(row: EvidenceVisibilityRow): EvidenceVisibility {
  if (typeof row.customer_visible !== 'boolean'
    || !Number.isSafeInteger(row.visibility_version) || row.visibility_version < 0
    || row.visibility_event_id !== null && typeof row.visibility_event_id !== 'string'
    || row.visibility_actor_id !== null && typeof row.visibility_actor_id !== 'string'
    || row.visibility_occurred_at === undefined) throw Error('EVIDENCE_VISIBILITY_SOURCE_INVALID');
  const at = row.visibility_occurred_at === null ? null : new Date(row.visibility_occurred_at);
  if (at !== null && !Number.isFinite(at.getTime())) throw Error('EVIDENCE_VISIBILITY_TIME_INVALID');
  if (row.visibility_version === 0
    ? row.customer_visible || row.visibility_actor_id !== null
    : !row.visibility_event_id || !row.visibility_actor_id || at === null) {
    throw Error('EVIDENCE_VISIBILITY_RECEIPT_INVALID');
  }
  return {customerVisible:row.customer_visible,version:row.visibility_version,
    eventId:row.visibility_event_id,actorId:row.visibility_actor_id,occurredAt:at?.toISOString() ?? null};
}

/** Tag, Werkstatt und Auftragskarte verwenden dieselben belegten Positionsfotos. */
export function orderPartPhotos(
  auth: Pick<import("@/lib/server/authorization").AuthorizationSnapshot, "permissions">,
  orderId: string,
  parts: readonly { id: string; name: string }[],
  records: readonly import("@/lib/server/evidenceRead").EvidenceReadRecord[],
  intakeFiles:readonly {id:string;orderId:string;itemId:string;mime:string;intakeItemId?:string}[] = [],
): Array<import("@/lib/types/operationalOrder").OrderPartPhoto & { itemId: string }> {
  if (!auth.permissions.includes("perm_op_photos")) return [];
  const images = records.filter(record =>
    (record.source === "ORDER_STATION_ATTACHMENT" || record.source === "ORDER_INTAKE_ATTACHMENT") &&
    record.original.state === "VERIFIED" && ["image/jpeg", "image/png", "image/webp"].includes(record.original.mimeType ?? "") &&
    record.targets.some(target => target.targetType === "ORDER" && target.targetId === orderId));
  return parts.flatMap(part => [
    ...images.filter(record=>record.targets.some(target=>target.targetType==="ORDER_ITEM" && target.targetId===part.id))
      .map(record=>({itemId:part.id,receiptId:record.sourceId,part:part.name,station:record.source==="ORDER_STATION_ATTACHMENT"})),
    ...intakeFiles.filter(file=>file.orderId===orderId && file.itemId===part.id && ["image/jpeg","image/png","image/webp"].includes(file.mime))
      .map(file=>({itemId:part.id,receiptId:file.id,part:part.name,station:false,intakeOrderId:orderId,...(file.intakeItemId ? {intakeItemId:file.intakeItemId} : {})})),
  ]);
}

export function findOrderPartPhoto(...args: Parameters<typeof orderPartPhotos>): import("@/lib/types/operationalOrder").OrderPartPhoto | undefined {
  const photo = orderPartPhotos(...args)[0];
  if (photo) return { receiptId: photo.receiptId, part: photo.part, station: photo.station, ...(photo.intakeOrderId?{intakeOrderId:photo.intakeOrderId}:{}) };
}
