import type { CustomersListRead } from "@/lib/server/customersListRead";

export async function fetchCustomersList(signal?: AbortSignal): Promise<CustomersListRead> {
  const page = new AbortController();
  const abort = () => page.abort();
  window.addEventListener("pagehide", abort, { once: true });
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  try {
    const response = await fetch("/api/lesen/kunden", { credentials: "same-origin", signal: page.signal });
    if (!response.ok && response.status !== 401 && response.status !== 403) {
      throw Object.assign(new Error("CUSTOMER_LIST_READ_FAILED"), { status: response.status });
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
