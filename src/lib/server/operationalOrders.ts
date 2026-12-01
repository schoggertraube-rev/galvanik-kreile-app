import "server-only";

import type { OperationalOrder } from "@/lib/types/operationalOrder";
import type { AuthorizationSnapshot } from "@/lib/server/authorization";
import {
  readTenantOperationalOrderCount,
  readTenantOperationalOrders,
  type TerminEinstellungenLeser,
} from "@/lib/server/orderStationRead";

export type { OperationalOrder, OperationalOrderItem } from "@/lib/types/operationalOrder";

export async function getOperationalOrders(
  authorization: Pick<AuthorizationSnapshot,'tenantId'>,
  projection: Parameters<typeof readTenantOperationalOrders>[2],
  readTerminEinstellungen: TerminEinstellungenLeser,
): Promise<OperationalOrder[]> {
  return readTenantOperationalOrders(authorization,readTerminEinstellungen,projection);
}

export async function getOperationalOrderCount(
  authorization: Pick<AuthorizationSnapshot,'tenantId'>,
): Promise<number> {
  return readTenantOperationalOrderCount(authorization);
}
