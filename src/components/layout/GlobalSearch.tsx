"use client";
import {useCallback} from 'react';

import { searchTenantAction } from "@/app/actions/search.actions";
import {searchDeviceStand} from '@/lib/offline/searchDeviceStand';
import {canSearchTenant} from '@/lib/auth/authorizationContract';
import {TENANT_SEARCH_COPY} from '@/ui/situationCatalog';
import {readDeviceFirst} from '@/lib/offline/serverReachability';
import { useRouter } from "next/navigation";
import { useOverlayStore } from "@/lib/overlayStore";
import { SearchDialog, type SearchHit } from "@/modules/suche/public";
import { usePermissions } from "@/lib/auth/PermissionsContext";
import { ORDER_WEEK_ROUTE } from '@/ui/navigation/orders';
import { requestGlobalCreate } from "./globalCreateRequest";

type GlobalSearchProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function GlobalSearch({ open, onOpenChange }: GlobalSearchProps) {
  const router = useRouter();
  const openOrder = useOverlayStore((state) => state.openOrder);
  const openCustomer = useOverlayStore((state) => state.openCustomer);
  const openInvoice = useOverlayStore((state) => state.openInvoice);
  const permissions = usePermissions();
  const {offline24h,offlineScope,permissions:grants}=permissions;
  const search = useCallback(async (
    query: string,
    showDevice?: (result: Awaited<ReturnType<typeof searchTenantAction>>) => void,
  ) => {
    const { value } = await readDeviceFirst(
      () => searchTenantAction(query),
      () => {
        if (!canSearchTenant({ permissions: grants })) {
          return Promise.resolve({ code: 'FORBIDDEN' as const, message: TENANT_SEARCH_COPY.denied });
        }
        return searchDeviceStand(offlineScope, true, query);
      },
      offline24h && Boolean(offlineScope),
      (result) => {
        if (result.code === 'OK') showDevice?.(result);
      },
    );
    return value;
  }, [offline24h, offlineScope, grants]);

  const selectHit = (hit: SearchHit) => {
    if (hit.type === "ORDER") openOrder(hit.id);
    else if (hit.type === "CUSTOMER") openCustomer(hit.id);
    else if (hit.type === "INVOICE") openInvoice(hit.id);
    else if (hit.type === "INTAKE") {
      window.dispatchEvent(new CustomEvent("kreile:oeffne", {
        detail: { ziel: "original", arg: hit.id },
        cancelable: true,
      }));
    }
    else router.push(hit.href);
  };

  const canWorkOrders = permissions.hasPermission("perm_data_orders");
  const canCreate = canWorkOrders || permissions.hasPermission("perm_data_customers");

  return <SearchDialog
    onOpenChange={onOpenChange}
    onSelect={selectHit}
    open={open}
    search={search}
    commands={{
      onNewIntake: canCreate ? () => requestGlobalCreate("DIRECT_INTAKE") : undefined,
      onGoodsOut: canWorkOrders ? () => router.push("/orders?station=fertig") : undefined,
      onFinish: canWorkOrders ? () => router.push("/warendurchlauf") : undefined,
      onExtraWork: canWorkOrders ? () => router.push("/warendurchlauf") : undefined,
      onWeek: () => router.push(ORDER_WEEK_ROUTE),
    }}
  />;
}
