/** orderId bezeichnet einen bestätigten Eingangsfotobeleg am Auftrag. */
export type OrderPartPhoto = { receiptId: string; part: string; station: boolean; intakeOrderId?:string; intakeItemId?:string };

export type OperationalOrderItem = {
  id: string;
  tenantId: string | null;
  orderId: string;
  customerId: string;
  name: string;
  quantity: number;
  currentStationId: string | null;
  material: string | null;
  surfaceRequested: string | null;
  photoIds: string[] | null;
  photo: string | null;
  repairTypes: string[] | null;
  stationSequence: unknown;
  currentStep: number | null;
  internalNotes: string | null;
  createdAt: Date;
};

export type OperationalOrder = {
  finishedDispatch?:{collectionSend?:{allowed:boolean;requiresMoney:boolean;message:string|null};state:'available'|'unavailable';rank?:number;handover?:'pickup'|'shipping'|null;color?:'rot'|'gelb'|'gruen'|null;releaseAllowed?:boolean;informedAt?:string|null;channel?:'mail'|'telefon'|null;blockReason?:string|null;workingDays?:number|null;gaps?:string[];storage?:import('@/modules/orders/public').StorageEligibility;reminder?:import('@/modules/orders/public').InitialDispatchReminderPlan;pickupAppointment?:import('@/modules/orders/public').PickupAppointmentProjection};
  ausgabeFrei?:boolean;
  id: string;
  version: number;
  orderNumber: string;
  customerId: string;
  customerName: string | null;
  title: string;
  task: string | null;
  itemDescription: string | null;
  surfaceRequested: string | null;
  station: string;
  status: string;
  statusText: string;
  risk: string;
  currentStationId: string;
  parts: OperationalOrderItem[];
  intakeDate: string;
  dueDate: string;
  terminStand?: ReturnType<typeof import('@/modules/orders/public').fertigtermin>;
  dueLabel: string;
  dueValue: string;
  kurzfrist?: string;
  createdAt: string | undefined;
  /** Latest persisted business-event server time; null means no qualified source. */
  serverChangedAt?: string | null;
};
