import "server-only";

import { sql } from "drizzle-orm";
import { hasAuthorizationArea, type AuthorizationSnapshot } from "@/lib/server/authorization";
import type { PrivilegedTenantTransaction } from "@/lib/server/privilegedDb";
import { priceTaskReceipt } from "./intakePriceTaskReceipt";

/** Use the existing note or the qualified OCR text of the saved original. */
export async function readIntakeQuoteTextInTransaction(
  tx: PrivilegedTenantTransaction,
  auth: AuthorizationSnapshot,
  source: { itemId: string; version: number },
): Promise<string | null | undefined> {
  const canReadMail = hasAuthorizationArea(auth, "mails");
  const rows = await tx.execute<{ text: string | null }>(sql`
    SELECT coalesce(nullif(btrim(source.text), ''), documents.text) AS text
    FROM public.intake_item source
    LEFT JOIN LATERAL (
      SELECT string_agg(btrim(file.erkannter_text), chr(10) ORDER BY file.reihenfolge, file.id) AS text
      FROM public.intake_file file
      WHERE file.tenant_id = source.tenant_id AND file.item_id = source.id
        AND file.erkennung_status = 'fertig' AND file.lesbar AND btrim(file.erkannter_text) <> ''
        AND (${canReadMail} OR (file.art <> 'mime' AND file.mime <> 'message/rfc822' AND lower(file.dateiname) NOT LIKE '%.eml'))
        AND EXISTS (
          SELECT 1 FROM public.intake_event saved
          WHERE saved.tenant_id = file.tenant_id AND saved.item_id = file.item_id
            AND saved.art = 'original_gespeichert' AND saved.nachher->>'fileId' = file.id::text
            AND saved.nachher->>'sha256' = file.sha256
        )
    ) documents ON nullif(btrim(source.text), '') IS NULL
    WHERE source.tenant_id = ${auth.tenantId} AND source.id = ${source.itemId}::uuid
      AND source.version = ${source.version}
      AND (${canReadMail} OR source.kanal NOT IN ('mail', 'weitergeleitet'))
      AND (${hasAuthorizationArea(auth, "preise")} OR NOT EXISTS (${priceTaskReceipt("source")}))
  `);
  return rows[0]?.text;
}
