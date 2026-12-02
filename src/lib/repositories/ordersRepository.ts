import { fetchOrdersList } from "@/lib/offline/ordersListClient";

export type Order = {
  id: string;
  orderNumber: string;
  customerId: string;
  title: string;
  station: string; 
  status: string;
  risk: string; 
  currentStationId?: string;
  dueDate?: string;
  parts: Record<string, unknown>[];
  statusText?: string;
  delayReason?: string;
  recommendedAction?: string;
  dueLabel?: string;
  dueValue?: string;
  intakeDate?: string;
  task?: string;
  customerName?: string;
  itemDescription?: string;
  surfaceRequested?: string;
  rawIntakeDate?: string;
  source?: string;
  rawDueDate?: string;
  attachmentUrl?: string;
}

export const ordersRepository = {
  async getAll(): Promise<Order[]> {
    const result = await fetchOrdersList();
    if (!result.ok) {
      throw new Error(`${result.error}: ${result.message}`);
    }
    return result.data as unknown as Order[];
  },
};
