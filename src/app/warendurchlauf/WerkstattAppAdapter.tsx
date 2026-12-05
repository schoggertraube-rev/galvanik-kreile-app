"use client";

import {useEffect} from "react";
import Image from "next/image";
import type { OrderPartPhoto } from "@/lib/types/operationalOrder";
import { useOrderPartPhoto } from "@/components/attachments/useOrderPartPhoto";
import { useRouter } from "next/navigation";
import { useKrGeraet } from "@/ui/kr";
import { requestGlobalCreate } from "@/components/layout/GlobalCreateFlow";
import { usePageView } from "@/hooks/usePageView";
import { useOverlayStore } from "@/lib/overlayStore";
import {
  WerkstattView,
  type WorkshopViewModel,
} from "@/modules/werkstatt/public";

function WerkstattTeilefoto({ original }: { original: OrderPartPhoto }) {
  const src = useOrderPartPhoto(original);
  return src ? <Image src={src} alt={original.part} width={480} height={320} unoptimized referrerPolicy="no-referrer" /> : null;
}

export function WerkstattAppAdapter({
  view,
}: {
  view: WorkshopViewModel;
}) {
  usePageView();
  const router = useRouter();
  const handy = useKrGeraet() === "handy";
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
        teilefoto: foto => <WerkstattTeilefoto original={foto} />,
        onOpenOrder: (...ziel) => {
          const [id, focus, itemId] = ziel;
          if (!handy || view.kind !== "data" || !view.pickerOrders.some(order => order.id === id && order.station === "galvanik")) {
            return openOrder(...ziel);
          }
          const query = new URLSearchParams({ von: "werkstatt" });
          if (itemId) query.set("pos", itemId);
          if (focus) query.set("werkzeug", focus);
          globalThis.location.assign(`/orders/${encodeURIComponent(id)}?${query}`);
        },
        onOpenQuote:openQuote,
        onOpenGoodsOut: openOrder,
        onOpenWip: () => router.push("/warendurchlauf/galvanik"),
        onScanOrder: () => requestGlobalCreate("DIRECT_INTAKE"),
        onCreateOrder: () => requestGlobalCreate("DIRECT_INTAKE"),
      }}
    />
  );
}
