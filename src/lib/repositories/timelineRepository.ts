import { OfflineManager } from "@/lib/offline/OfflineManager";
import { getGlobalTimelineDb, getTimelineForCustomerDb } from "@/app/actions/timeline.actions";
import { leseObjektVerlaufAction } from "@/app/actions/logging.actions";
import type { ObjektVerlaufZeile } from "@/lib/server/objektVerlauf";

export type TimelineEntry = {
  id: string;
  customerId: string;
  orderId?: string;
  itemId?: string;
  type:
    | "order"
    | "status"
    | "photo"
    | "document"
    | "communication"
    | "price"
    | "complaint"
    | "stock"
    | "bath"
    | "note"
    | "customer";
  title: string;
  subtitle?: string;
  timestamp: string;
  severity?: "neutral" | "good" | "watch" | "critical";
  relatedIds?: string[];
};

export const timelineRepository = {
  /**
   * Generiert einen aggregierten Zeitstrahl für einen Kunden aus Events, Aufträgen und Reklamationen
   */
  async getForCustomer(customerId: string): Promise<TimelineEntry[]> {
    if (OfflineManager.isOffline()) return [];
    try {
      const result = await getTimelineForCustomerDb(customerId);
      if (!result.ok) {
        console.error("timelineRepository.getForCustomer error:", result.message);
        return [];
      }
      return result.data as TimelineEntry[];
    } catch (err) {
      console.error("Error fetching customer timeline:", err);
      return [];
    }
  },
  
  async getForOrder(orderId: string): Promise<ObjektVerlaufZeile[]> {
    if (OfflineManager.isOffline()) return [];
    try {
      const result = await leseObjektVerlaufAction({ typ: "auftrag", id: orderId });
      if (result.code !== "OK") {
        console.error("timelineRepository.getForOrder error:", result.code);
        return [];
      }
      return result.zeilen;
    } catch (err) {
      console.error("Error fetching order timeline:", err);
      return [];
    }
  },

  async getGlobalTimeline(): Promise<TimelineEntry[]> {
    if (OfflineManager.isOffline()) return [];
    try {
      const result = await getGlobalTimelineDb();
      if (!result.ok) {
        console.error("timelineRepository.getGlobalTimeline error:", result.message);
        return [];
      }
      return result.data as TimelineEntry[];
    } catch (err) {
      console.error("Error fetching global timeline:", err);
      return [];
    }
  }
};
