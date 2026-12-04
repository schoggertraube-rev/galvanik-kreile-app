"use client";

import { useEffect, useState } from "react";
import type { OrderPartPhoto } from "@/lib/types/operationalOrder";

/** Die Bildfreigabe gehört zum Beleg. Ein Wechsel der Position entzieht das vorige Bild sofort. */
export function useOrderPartPhotoState(original?: OrderPartPhoto) {
  const receiptId = original?.receiptId;
  const station = original?.station;
  const intakeOrderId = original?.intakeOrderId;
  const [image, setImage] = useState<{ receiptId: string; station: boolean; intakeOrderId?:string; url: string | null } | null>(null);
  useEffect(() => {
    if (!receiptId || station === undefined) return;
    let current = true;
    async function load(id: string, handoff: boolean) {
      let downloadUrl:string;
      let prefix:string;
      if (intakeOrderId) {
        const {openIntakeOriginalAction}=await import("@/app/actions/eingang.actions");
        if(!current)return;
        const result=await openIntakeOriginalAction({orderId:intakeOrderId,fileId:id,clientEventId:crypto.randomUUID()});
        if(result.code!=="OK" || result.original.id!==id || result.original.orderId!==intakeOrderId || !result.original.downloadUrl) throw new Error("PHOTO_UNAVAILABLE");
        downloadUrl=result.original.downloadUrl;
        prefix="/storage/v1/object/sign/scans/";
      } else {
        const actions=await import("@/app/warendurchlauf/actions");
        if (!current) return;
        const read=handoff ? actions.getGalvanikHandoffAttachmentOriginalAction : actions.getOrderIntakeAttachmentOriginalAction;
        const result=await read({receiptId:id});
        if(result.code!=="OK")throw new Error("PHOTO_UNAVAILABLE");
        downloadUrl=result.data.downloadUrl;
        prefix="/storage/v1/object/sign/item-photos/"+(handoff?"order-station-evidence":"order-intake-evidence")+"/v1/";
      }
      const base=process.env.NEXT_PUBLIC_SUPABASE_URL;
      if (!current) return;
      if (!base) throw new Error("PHOTO_SOURCE_INVALID");
      const url=new URL(downloadUrl);
      if (url.origin === new URL(base).origin && !url.username && !url.password && !url.hash &&
          url.pathname.startsWith(prefix) &&
          url.searchParams.getAll("token").length === 1 && url.searchParams.get("token")) {
        setImage({ receiptId: id, station: handoff, intakeOrderId, url: url.href });
      } else throw new Error("PHOTO_SOURCE_INVALID");
    }
    void load(receiptId, station).catch(() => { if (current) setImage({receiptId, station, intakeOrderId, url: null}); });
    return () => { current = false; };
  }, [receiptId, station, intakeOrderId]);
  const result = image?.receiptId === receiptId && image?.station === station && image?.intakeOrderId === intakeOrderId ? image : null;
  return { src: result?.url ?? undefined, loading: Boolean(receiptId && !result), failed: result?.url === null };
}

export function useOrderPartPhoto(original?: OrderPartPhoto) {
  return useOrderPartPhotoState(original).src;
}
