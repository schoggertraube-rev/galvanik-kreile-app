export type WorkshopQuoteGoods={id:string;number:string;customer:string;parts:string;due:string;kind:'expected'|'blocked'|'here';locations:string[];reason:string|null};
/** Minimal real order surface injected by the route composition root. */
export type WerkstattSurfaceOrder = {
  foto?: import("@/lib/types/operationalOrder").OrderPartPhoto;
  erstesTeil?: { id: string; name: string; quantity?: number; unit?: string | null };
  plattenPositionen?: { id:string; name:string; quantity?:number; unit?:string|null }[];
  offenePositionen?: number;
  naechsterSchritt?: string;
  kundenantwortOffen?: true;
  ausgabeFrei?:boolean;
  ausgang?: { uebergabe: "pickup" | "shipping" | null; freigegeben: boolean; zahlungOffen: boolean };
  id: string;
  orderNumber: string;
  customerName: string | null;
  title: string;
  itemDescription: string | null;
  surfaceRequested: string | null;
  station: string;
  status: string;
  statusText: string;
  risk: string;
  dueDate: string;
  dueLabel: string;
  dueValue: string;
  kurzfrist?: string;
};

export type WorkshopOrderCard = Pick<
  WerkstattSurfaceOrder,
  | "foto"
  | "ausgabeFrei"
  | "ausgang"
  | "plattenPositionen"
  | "erstesTeil"
  | "offenePositionen"
  | "naechsterSchritt"
  | "kundenantwortOffen"
  | "id"
  | "orderNumber"
  | "customerName"
  | "title"
  | "itemDescription"
  | "surfaceRequested"
  | "station"
  | "status"
  | "statusText"
  | "risk"
  | "dueDate"
  | "dueLabel"
  | "dueValue"
  | "kurzfrist"
>;

export type WerkstattHeldGroup = "crit" | "soon";

export type WerkstattHeldCard = WorkshopOrderCard & { heldGroup: WerkstattHeldGroup };

export type WerkstattBundleSuggestion = {
  surfaceRequested: string;
  orders: readonly WerkstattHeldCard[];
};

/** Tenant-bound KPI snapshot supplied by the canonical SQL read model. */
export type WerkstattKpiSnapshot = {
  wipCount: number;
  dueThisWeekCount: number;
};

/** App-owned interactions injected into the reusable Werkstatt UI. */
export type WerkstattViewPorts = {
  teilefoto?: (foto: NonNullable<WorkshopOrderCard["foto"]>) => import("react").ReactNode;
  onOpenOrder: (orderId: string, focus?: "work-time" | "extra-work" | "extra-work-approval" | "report" | "goods-out", itemId?: string) => void;
  onPrefetchOrder?: WerkstattViewPorts["onOpenOrder"];
  onOpenQuote?:(quoteId:string)=>void;
  onOpenGoodsOut: (orderId: string) => void;
  onOpenWip: () => void;
  onScanOrder: () => void;
  onCreateOrder: () => void;
};

export type WerkstattData = {
  quoteGoods?:WorkshopQuoteGoods[];quoteGoodsError?:string|null;quoteGoodsLimited?:boolean;
  source: "Auftragsbestand";
  loadedAt: string;
  dominant: null | { orderId: string; reason: string };
  greetingName: string | null;
  dringendCount: number;
  weitereCount: number;
  held: readonly WerkstattHeldCard[];
  bundleSuggestion: WerkstattBundleSuggestion | null;
  wipCount: number;
  dueThisWeekCount: number;
  pickerOrders: readonly WorkshopOrderCard[];
  goodsOutCandidates: readonly WorkshopOrderCard[];
  canCreateOrder: boolean;
};

export type WorkshopViewModel =
  | ({ kind: "data" } & WerkstattData)
  | { kind: "empty"; canCreateOrder: boolean }
  | { kind: "denied"; message: string }
  | { kind: "conflict"; message: string }
  | { kind: "error"; message: string };
