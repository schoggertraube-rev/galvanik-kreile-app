import "server-only";

import { sql } from "drizzle-orm";
import type { PrivilegedTenantTransaction } from "./privilegedDb";

export async function readCustomerUpdateReceipt(
  tx: PrivilegedTenantTransaction,
  { tenantId, userId, clientEventId }: { tenantId: string; userId: string; clientEventId: string },
) {
  const [receipt] = await tx.execute<{ customerId: string; intentSha256: string }>(sql`
    SELECT payload->>'customerId' AS "customerId", payload->>'intentSha256' AS "intentSha256"
    FROM public.events WHERE tenant_id=${tenantId} AND user_id=${userId}::uuid
      AND client_event_id=${clientEventId}::uuid AND event_type='CUSTOMER_UPDATED_V1'
      AND event_schema_version=1 AND status='success'
  `);
  return receipt;
}
