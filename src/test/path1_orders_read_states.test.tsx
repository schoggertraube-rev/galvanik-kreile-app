import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrdersPage from "@/app/orders/page";
import type { OperationalOrder } from "@/lib/types/operationalOrder";

const ports = vi.hoisted(() => ({
  getOrdersBaseDb: vi.fn(),
  getOrdersDb: vi.fn(),
  openOrder: vi.fn(),
  refreshPermissions: vi.fn(),
}));

vi.mock("@/lib/offline/ordersListClient", () => ({
  fetchOrdersList: vi.fn((stage: string) => stage === "basis" ? ports.getOrdersBaseDb() : ports.getOrdersDb()),
}));
vi.mock("@/components/layout/GlobalCreateFlow", () => ({ requestGlobalCreate: vi.fn() }));
vi.mock("@/lib/auth/PermissionsContext", () => ({
  usePermissions: () => ({ hasPermission: () => false, loading: false, refreshPermissions: ports.refreshPermissions }),
}));
vi.mock("@/lib/overlayStore", () => ({
  useOverlayStore: (selector: (state: { openOrder: typeof ports.openOrder }) => unknown) =>
    selector({ openOrder: ports.openOrder }),
}));

const order = (id = "order-1", orderNumber = "A-100"): OperationalOrder => ({
  id,
  version: 1,
  orderNumber,
  customerId: "customer-1",
  customerName: "Kreile GmbH",
  title: "Welle",
  task: "Welle verzinken",
  itemDescription: "Welle",
  surfaceRequested: "Zink",
  station: "wareneingang",
  status: "ready",
  statusText: "IM PLAN",
  risk: "green",
  currentStationId: "wareneingang",
  parts: [],
  intakeDate: "2026-08-10T08:00:00.000Z",
  dueDate: "2030-08-10T08:00:00.000Z",
  dueLabel: "Fällig",
  dueValue: "später",
  createdAt: "2026-08-10T08:00:00.000Z",
});

beforeEach(() => {
  vi.clearAllMocks();
  ports.getOrdersBaseDb.mockResolvedValue({ok:false,error:'DB_ERROR',message:'TEST base unavailable'});
  window.sessionStorage.clear();
});

afterEach(() => cleanup());

async function findOrderRow(orderNumber = "A-100"): Promise<HTMLElement> {
  const button = await screen.findByRole("button", { name: new RegExp(orderNumber) });
  const row = button.closest(".kr-zeile");
  if (!(row instanceof HTMLElement)) throw new Error("Auftragszeile fehlt");
  return row;
}

describe("W4 orders read states", () => {
  it("shows loading without a false zero or empty claim", () => {
    ports.getOrdersDb.mockReturnValue(new Promise(() => undefined));
    render(<OrdersPage />);

    expect(screen.getByRole("status")).toHaveTextContent("Aufträge werden geladen.");
    expect(screen.queryByText("Noch keine Aufträge.")).not.toBeInTheDocument();
  });

  it("shows unavailable without presenting failure as an empty list", async () => {
    ports.getOrdersDb.mockResolvedValue({
      ok: false,
      error: "DB_ERROR",
      message: "neutral",
    });
    render(<OrdersPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent("neutral");
    expect(screen.queryByText("Noch keine Aufträge.")).not.toBeInTheDocument();
  });

  it("shows true loaded-empty only after a successful empty read", async () => {
    ports.getOrdersDb.mockResolvedValue({ ok: true, data: [] });
    render(<OrdersPage />);

    expect(await screen.findByText("Noch keine Aufträge.")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it.each(["UNAUTHORIZED", "FORBIDDEN"] as const)("keeps %s out of the list and follows the session flow only for 401", async (error) => {
    ports.getOrdersBaseDb.mockResolvedValue({ ok: false, error, message: "TEST kein Zugriff" });
    render(<OrdersPage />);
    expect(await screen.findByText("TEST kein Zugriff")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("TEST kein Zugriff");
    expect(ports.getOrdersDb).not.toHaveBeenCalled();
    expect(ports.refreshPermissions).toHaveBeenCalledTimes(error === "UNAUTHORIZED" ? 1 : 0);
  });

  it("renders loaded data and labels a filter miss without denying the underlying orders", async () => {
    ports.getOrdersDb.mockResolvedValue({ ok: true, data: [order()] });
    render(<OrdersPage />);

    const row = await findOrderRow();
    expect(row).toHaveTextContent("A-100");
    expect(row).toHaveTextContent("Kreile GmbH · Welle");
    expect(row).toHaveTextContent("Welle · Zink");
    expect(row).not.toHaveTextContent("Welle verzinken");
    fireEvent.change(screen.getByPlaceholderText("Auftrag, Kunde, Teil oder Oberfläche"), { target: { value: "nicht-vorhanden" } });
    expect(await screen.findByText("Kein Auftrag für „nicht-vorhanden“.")).toBeInTheDocument();
    expect(screen.queryByText("Noch keine Aufträge.")).not.toBeInTheDocument();
  });

  it("opens the selected order with its ID", async () => {
    ports.getOrdersDb.mockResolvedValue({ ok: true, data: [order("order-42", "A-100")] });
    render(<OrdersPage />);

    fireEvent.click(await screen.findByRole("button", { name: /A-100/ }));

    expect(ports.openOrder).toHaveBeenCalledWith("order-42");
  });

  it("starts opening the card while the device list GET is still in flight", async () => {
    const endpoint = "@/lib/offline/ordersListClient";
    const { fetchOrdersList } = await vi.importActual<typeof import("@/lib/offline/ordersListClient")>(endpoint);
    const { fetchOrdersList: mockedRead } = await import("@/lib/offline/ordersListClient");
    const list = { ok: true, data: [order("TEST-order-42")] };
    let finishDeviceRead!: () => void;
    const pending = new Promise<Response>(resolve => {
      finishDeviceRead = () => resolve(Response.json(list));
    });
    const network = vi.fn()
      .mockReturnValueOnce(pending)
      .mockImplementation(async () => Response.json(list));
    vi.stubGlobal("fetch", network);
    const deviceRead = fetchOrdersList();
    try {
      vi.mocked(mockedRead).mockImplementationOnce(fetchOrdersList).mockImplementationOnce(fetchOrdersList);
      render(<OrdersPage />);
      fireEvent.click(await screen.findByRole("button", { name: /A-100/ }));
      expect(ports.openOrder).toHaveBeenCalledWith("TEST-order-42");
      expect(network.mock.calls.map(([url, request]) => [url, request.method ?? "GET"])).toEqual([
        ["/api/lesen/auftraege", "GET"],
        ["/api/lesen/auftraege?stufe=basis", "GET"],
        ["/api/lesen/auftraege", "GET"],
      ]);
    } finally {
      finishDeviceRead();
      await deviceRead;
      vi.unstubAllGlobals();
    }
  });

  it("clears stale values when a sync reload returns non-ok", async () => {
    let finishReload!: (value: {
      ok: false;
      error: "DB_ERROR";
      message: string;
    }) => void;
    ports.getOrdersDb
      .mockResolvedValueOnce({ ok: true, data: [order()] })
      .mockReturnValueOnce(new Promise((resolve) => {
        finishReload = resolve;
      }));
    render(<OrdersPage />);
    await findOrderRow();

    fireEvent(window, new Event("kreile-sync-orders"));
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Aufträge werden geladen.");
    });
    expect(screen.queryByRole("button", { name: /A-100/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Noch keine Aufträge.")).not.toBeInTheDocument();

    finishReload({ ok: false, error: "DB_ERROR", message: "neutral" });
    expect(await screen.findByRole("alert")).toHaveTextContent("neutral");
    expect(screen.queryByRole("button", { name: /A-100/ })).not.toBeInTheDocument();
  });

  it("clears stale values and shows unavailable when a sync reload rejects", async () => {
    ports.getOrdersDb
      .mockResolvedValueOnce({ ok: true, data: [order()] })
      .mockRejectedValueOnce(new Error("offline"));
    render(<OrdersPage />);
    await findOrderRow();

    fireEvent(window, new Event("kreile-sync-orders"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Aufträge konnten nicht sicher geladen werden.");
    expect(screen.queryByRole("button", { name: /A-100/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Noch keine Aufträge.")).not.toBeInTheDocument();
  });
});
