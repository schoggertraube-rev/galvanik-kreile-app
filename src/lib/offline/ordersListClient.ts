import type { OrdersListRead } from "@/lib/server/ordersListRead";

export async function fetchOrdersList(stufe: "basis" | "voll" = "voll", signal?: AbortSignal): Promise<OrdersListRead> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  window.addEventListener("pagehide", abort, { once: true });
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  try {
    const url = stufe === "basis" ? "/api/lesen/auftraege?stufe=basis" : "/api/lesen/auftraege";
    const response = await fetch(url, { credentials: "same-origin", signal: controller.signal });
    if (!response.ok && response.status !== 401 && response.status !== 403) {
      throw Object.assign(new Error("ORDER_LIST_READ_FAILED"), { status: response.status });
    }
    const result = await response.json();
    if (response.status === 401 && result.error === "UNAUTHORIZED" && result.ok === undefined) {
      return { ok: false, error: "UNAUTHORIZED", message: "AUTH_ERROR: Nicht angemeldet" };
    }
    return result;
  } finally {
    window.removeEventListener("pagehide", abort);
    signal?.removeEventListener("abort", abort);
  }
}
