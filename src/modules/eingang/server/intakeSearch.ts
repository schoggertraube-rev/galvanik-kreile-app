import "server-only";

import { sql } from "drizzle-orm";
import { hasAuthorizationArea, type AuthorizationSnapshot } from "@/lib/server/authorization";
import { withPrivilegedTenantTransaction } from "@/lib/server/privilegedDb";
import { foldedSqlContains } from "@/lib/server/searchTextSql";
import { priceTaskReceipt } from "./intakePriceTaskReceipt";

type IntakeSearchRecord = {
  fileId: string;
  fileName: string;
  subject: string | null;
  sender: string | null;
  customerName: string | null;
  orderNumber: string | null;
  status: string;
  match: "file" | "subject" | "sender" | "customer" | "order" | "content";
};

export async function readIntakeSearchRecords(auth: AuthorizationSnapshot, query: string, limit: number) {
  if (!hasAuthorizationArea(auth, "eingang")) throw new Error("INTAKE_SEARCH_FORBIDDEN");

  const mail = hasAuthorizationArea(auth, "mails");
  const prices = hasAuthorizationArea(auth, "preise");
  const customer = sql`CASE WHEN ${hasAuthorizationArea(auth, "kunden")} THEN context.customer_name END`;
  const order = sql`CASE WHEN ${hasAuthorizationArea(auth, "auftraege")} THEN context.order_number END`;
  const sender = sql`CASE WHEN ${mail} THEN coalesce(nullif(btrim(source.absender_name), ''), source.absender_adresse) END`;
  const subjectMatch = foldedSqlContains(sql`source.betreff`, query);
  const customerMatch = foldedSqlContains(customer, query);
  const orderMatch = foldedSqlContains(order, query);
  const senderMatch = foldedSqlContains(sender, query);
  const noteMatch = foldedSqlContains(sql`source.text`, query);

  return withPrivilegedTenantTransaction(auth, (tx) => tx.execute<IntakeSearchRecord>(sql`
    SELECT original.id::text AS "fileId", original.dateiname AS "fileName", source.betreff AS subject,
      ${customer} AS "customerName", ${order} AS "orderNumber", ${sender} AS sender, source.einsatz AS status,
      CASE WHEN original."nameMatch" THEN 'file'
           WHEN ${subjectMatch} THEN 'subject'
           WHEN ${customerMatch} THEN 'customer'
           WHEN ${orderMatch} THEN 'order'
           WHEN ${senderMatch} THEN 'sender'
           ELSE 'content' END AS match
    FROM public.intake_item source
    LEFT JOIN private.v_intake_message_contexts_v1 context
      ON context.tenant_id = source.tenant_id AND context.item_id = source.id
    JOIN LATERAL (
      SELECT file.id, file.dateiname,
        ${foldedSqlContains(sql`file.dateiname`, query)} AS "nameMatch",
        ${foldedSqlContains(sql`file.erkannter_text`, query)} AS "textMatch"
      FROM public.intake_file file
      WHERE file.tenant_id = source.tenant_id AND file.item_id = source.id
        AND (${mail} OR file.art <> 'mime' AND file.mime <> 'message/rfc822' AND lower(file.dateiname) NOT LIKE '%.eml')
        AND EXISTS (
          SELECT 1 FROM public.intake_event saved
          WHERE saved.tenant_id = file.tenant_id AND saved.item_id = file.item_id
            AND saved.art = 'original_gespeichert' AND saved.nachher->>'fileId' = file.id::text
            AND saved.nachher->>'sha256' = file.sha256
        )
      ORDER BY "nameMatch" DESC, "textMatch" DESC, file.reihenfolge, file.id
      LIMIT 1
    ) original ON true
    WHERE source.tenant_id = ${auth.tenantId}
      AND source.aussortiert IS NULL AND source.fortsetzung_von IS NULL
      AND NOT (source.kennzeichen @> ARRAY['in_erfassung_verworfen']::text[])
      AND (source.kanal IN ('foto', 'datei', 'scan', 'notiz') OR ${mail} AND source.kanal IN ('mail', 'weitergeleitet'))
      AND (${prices} OR NOT EXISTS (${priceTaskReceipt("source")}))
      AND (original."nameMatch" OR original."textMatch" OR ${subjectMatch} OR ${noteMatch}
        OR ${customerMatch} OR ${orderMatch} OR ${senderMatch})
    ORDER BY coalesce(source.empfangen_am, source.erstellt_am) DESC, source.id
    LIMIT ${limit}
  `));
}
