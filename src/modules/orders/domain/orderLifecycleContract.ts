/**
 * F1.2 — D-ARCH-002: single, central naming contract for the operational order
 * status lifecycle. The command writers use the allowed status transitions
 * below while retaining their own facts and permissions.
 * The station status remains a location truth, never a time truth: transition
 * timestamps must never be read as worked time or billing.
 */

export const ORDER_LIFECYCLE_STATUS = {
  ANGENOMMEN: "angenommen",
  GALVANIK: "galvanik",
  FERTIG: "fertig",
  ABGEHOLT: "abgeholt",
} as const;

export type OrderLifecycleStatus =
  (typeof ORDER_LIFECYCLE_STATUS)[keyof typeof ORDER_LIFECYCLE_STATUS];

/** Fixed forward sequence of the lifecycle contract. */
export const ORDER_LIFECYCLE_STATUS_SEQUENCE: readonly OrderLifecycleStatus[] = [
  ORDER_LIFECYCLE_STATUS.ANGENOMMEN,
  ORDER_LIFECYCLE_STATUS.GALVANIK,
  ORDER_LIFECYCLE_STATUS.FERTIG,
  ORDER_LIFECYCLE_STATUS.ABGEHOLT,
];

/** Accounting status is a separate axis from the station lifecycle (D-ARCH-002). */
export const ORDER_ACCOUNTING_STATUS = {
  BEZAHLT: "bezahlt",
} as const;

export type OrderAccountingStatus =
  (typeof ORDER_ACCOUNTING_STATUS)[keyof typeof ORDER_ACCOUNTING_STATUS];

export function isOrderLifecycleStatus(value: unknown): value is OrderLifecycleStatus {
  return (
    typeof value === "string" &&
    (ORDER_LIFECYCLE_STATUS_SEQUENCE as readonly string[]).includes(value)
  );
}

export const ORDER_LIFECYCLE_TRANSITIONS: Readonly<
  Record<OrderLifecycleStatus, readonly OrderLifecycleStatus[]>
> = {
  angenommen: [ORDER_LIFECYCLE_STATUS.GALVANIK],
  galvanik: [ORDER_LIFECYCLE_STATUS.ANGENOMMEN, ORDER_LIFECYCLE_STATUS.FERTIG],
  fertig: [ORDER_LIFECYCLE_STATUS.GALVANIK, ORDER_LIFECYCLE_STATUS.ABGEHOLT],
  abgeholt: [],
};

export function istErlaubterUebergang(from: unknown, to: unknown): boolean {
  return isOrderLifecycleStatus(from)
    && isOrderLifecycleStatus(to)
    && ORDER_LIFECYCLE_TRANSITIONS[from].includes(to);
}

export function assertOrderTransition(from: unknown, to: unknown): void {
  if (!istErlaubterUebergang(from, to)) {
    throw new Error("ORDER_TRANSITION_NOT_ALLOWED");
  }
}
