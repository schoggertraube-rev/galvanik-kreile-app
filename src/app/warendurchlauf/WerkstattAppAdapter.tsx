"use client";

import {useEffect} from "react";
import { useRouter } from "next/navigation";
import { requestGlobalCreate } from "@/components/layout/GlobalCreateFlow";
import { usePageView } from "@/hooks/usePageView";
import { useOverlayStore } from "@/lib/overlayStore";
import {
  WerkstattView,
  type WorkshopViewModel,
} from "@/modules/werkstatt/public";

/** App composition adapter: owns legacy app hooks and injects narrow Werkstatt ports. */
export function WerkstattAppAdapter({
  view,
}: {
  view: WorkshopViewModel;
}) {
  usePageView();
  const router = useRouter();
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("kreile:intake-changed", refresh);
    window.addEventListener("kreile-sync-orders", refresh);
    return () => {
      window.removeEventListener("kreile:intake-changed", refresh);
      window.removeEventListener("kreile-sync-orders", refresh);
    };
  }, [router]);
  const openQuote=useOverlayStore(state=>state.openQuote);
  const openOrder = useOverlayStore((state) => state.openOrder);

  return (
    <WerkstattView
      view={view}
      onRetry={() => router.refresh()}
      ports={{
        onOpenOrder: openOrder,
        onOpenQuote:openQuote,
        onOpenGoodsOut: openOrder,
        onOpenWip: () => router.push("/warendurchlauf/galvanik"),
        onScanOrder: () => requestGlobalCreate("DIRECT_INTAKE"),
        onCreateOrder: () => requestGlobalCreate("DIRECT_INTAKE"),
      }}
    />
  );
}
