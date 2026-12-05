import { AppShell, KrApp } from "@/ui/kr/AppShell";
import { KREILE_TENANT_SLUG } from "@/lib/tenant";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stationDenial =
  "Die Aufträge im Wareneingang sind gerade nicht abrufbar. Es wurde nichts verändert. Bitte prüfen Sie die Verbindung und versuchen Sie es erneut.";
const stationThrowDenial =
  "Die Aufträge im Wareneingang sind gerade nicht abrufbar. Es wurde nichts verändert. Bitte prüfen Sie die Verbindung und versuchen Sie es erneut.";
const discardedUiTerms = [
  "Demo",
  "Mock",
  ["Station", " öffnen"].join(""),
  ["In Galvanik", " starten"].join(""),
  ["Als", " Nächstes"].join(""),
  ["Theme", "Toggle"].join(""),
];
const discardedUiPattern = new RegExp(discardedUiTerms.join("|"), "i");
const ports = vi.hoisted(() => ({
  resolveAuthorization: vi.fn(),
  getWareneingangOrdersAction: vi.fn(),
  getGalvanikOrdersAction: vi.fn(),
  getWarendurchlaufKPIs: vi.fn(),
  openGlobalCreate: vi.fn(),
  openOrder: vi.fn(),
  pushRoute: vi.fn(),
  refreshRoute: vi.fn(),
}));

vi.mock("@/app/warendurchlauf/actions", () => ({
  getWareneingangOrdersAction: ports.getWareneingangOrdersAction,
  getGalvanikOrdersAction: ports.getGalvanikOrdersAction,
  getWarendurchlaufKPIs: ports.getWarendurchlaufKPIs,
}));
// Keep this station-reader unit fixture isolated from the separate real KV reader.
vi.mock("@/app/actions/quotes.actions",()=>({readWorkshopQuoteGoodsAction:async()=>({code:'OK',quotes:[],limited:false})}));
vi.mock("@/lib/server/authorization", () => ({
  resolveAuthorization: ports.resolveAuthorization,
  hasAuthorizationArea: (authorization: { areas?: readonly string[] }, area: string) =>
    authorization.areas?.includes(area) === true,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: ports.pushRoute, refresh: ports.refreshRoute }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/layout/GlobalCreateFlow", () => ({
  requestGlobalCreate: ports.openGlobalCreate,
}));
vi.mock("@/modules/orders/public", () => ({
  isOrderStationForwardRole: (role: string) =>
    ["buero", "werkstatt", "meister", "admin"].includes(role),
  OrderQueueRow: ({ order }: { order: { orderNumber: string } }) => (
    <div>{order.orderNumber}</div>
  ),
}));
vi.mock("@/lib/overlayStore", () => ({
  useOverlayStore: (
    selector?: (state: { openOrder: typeof ports.openOrder }) => unknown,
  ) =>
    selector
      ? selector({ openOrder: ports.openOrder })
      : { openOrder: ports.openOrder },
}));
vi.mock("@/hooks/usePageView", () => ({ usePageView: vi.fn() }));
vi.mock("lucide-react", () => ({
  Camera: () => null,
  PenLine: () => null,
  Phone: () => null,
  MessageSquare: () => null,
  Clock: () => null,
  ChevronRight: () => null,
  Zap: () => null,
}));

const allowedAuthorization = (role: string = "werkstatt") => ({
  ok: true as const,
  data: {
    userId: "user-phillip",
    tenantId: KREILE_TENANT_SLUG,
    displayName: "Phillip",
    role,
    areas: role === "buero" ? ["eingang"] : role === "developer" ? ["wartung"] : [],
    permissions:
      role === "werkstatt"
        ? ["perm_view_leitstand"]
        : ["perm_view_leitstand", "perm_data_orders"],
    active: true as const,
  },
});

const order = (
  id: string,
  orderNumber: string,
  title: string,
  station: string,
  risk: string = "green",
) => ({
  id,
  version: 1,
  orderNumber,
  customerId: `customer-${id}`,
  customerName: `Kunde ${id}`,
  title,
  task: null,
  itemDescription: `Artikel ${id}`,
  surfaceRequested: "Verzinken",
  station,
  status: station,
  statusText: station === "wareneingang" ? "Angenommen" : "Fertig gemeldet",
  risk,
  currentStationId: station,
  parts: [],
  intakeDate: "2026-08-30",
  dueDate: "2026-09-01",
  dueLabel: "Termin",
  dueValue: "01.09.2026",
  createdAt: "2026-08-30T08:00:00.000Z",
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  ports.resolveAuthorization.mockResolvedValue(allowedAuthorization());
  ports.getWareneingangOrdersAction.mockResolvedValue({ ok: true, data: [] });
  ports.getGalvanikOrdersAction.mockResolvedValue({ ok: true, data: [] });
  ports.getWarendurchlaufKPIs.mockResolvedValue({
    ok: true,
    data: { wipCount: 0, dueThisWeekCount: 0 },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("W2C-B2M5J unavailable UI", () => {
  it("erreicht Station, Plus und die Positionsmeldung aus derselben Handy-Bibliothek", async () => {
    const entry = { ...order("m1-auftrag", "TEST-M1", "TEST-Teil", "galvanik"),
      parts: [{ id: "m1-position", name: "TEST Winkel", quantity: 1 }] };
    const auth = allowedAuthorization();
    auth.data.permissions.push("perm_op_status");
    ports.resolveAuthorization.mockResolvedValue(auth);
    ports.getGalvanikOrdersAction.mockResolvedValueOnce({ ok: true, data: [entry] });
    const { default: Seite } = await import("../page");
    const plus = vi.fn();
    render(<KrApp geraet="handy"><AppShell geraet="handy" variante="werkstatt" aktiv="werkstatt"
      werkstattUebersicht kuerzel="T" suche={null} plus={null} onKonto={vi.fn()} onStart={vi.fn()}
      onNav={vi.fn()} onNeuerEingang={plus}>{await Seite()}</AppShell></KrApp>);

    const stationen = screen.getByRole("navigation", {name: "Station wählen"});
    fireEvent.click(within(stationen).getByRole("button", {name: /Galvanik/}));
    expect(screen.getByRole("heading", {level: 1, name: "Aufträge"})).toBeVisible();
    expect(screen.getAllByRole("navigation", {name: "Station wählen"})).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", {name: /Durchlaufzettel scannen/}));
    expect(ports.openGlobalCreate).toHaveBeenCalledExactlyOnceWith("DIRECT_INTAKE");
    const assign = vi.fn();
    vi.stubGlobal("location", {...globalThis.location,assign});
    try {
      fireEvent.click(screen.getByRole("button", {name:/Nächster Schritt.*Fertig melden/}));
      expect(assign).toHaveBeenCalledExactlyOnceWith("/orders/m1-auftrag?von=werkstatt&pos=m1-position&werkzeug=report");
    } finally { vi.unstubAllGlobals(); }
  });

  it("liest nach einer bestätigten Auftragsänderung den Werkstattbestand erneut", async () => {
    const { default: WarendurchlaufIndex } = await import("../page");
    const mounted = render(await WarendurchlaufIndex());
    window.dispatchEvent(new Event("kreile-sync-orders"));
    expect(ports.refreshRoute).toHaveBeenCalledTimes(1);
    mounted.unmount();
    window.dispatchEvent(new Event("kreile-sync-orders"));
    expect(ports.refreshRoute).toHaveBeenCalledTimes(1);
  });

  it("renders only the truthful station-loading status while the initial station read is pending", async () => {
    let resolveStationOrders!: (value: { ok: true; data: [] }) => void;
    const deferredStationOrders = new Promise<{ ok: true; data: [] }>(
      (resolvePromise) => {
        resolveStationOrders = resolvePromise;
      },
    );
    ports.getWareneingangOrdersAction.mockReturnValueOnce(
      deferredStationOrders,
    );
    const { default: WareneingangPage } = await import("../wareneingang/page");
    const view = render(<WareneingangPage />);

    await waitFor(() =>
      expect(
        screen.getByText("Stationsliste wird geladen.", { exact: true }),
      ).toBeInTheDocument(),
    );
    expect(
      screen
        .getByText("Stationsliste wird geladen.", { exact: true })
        .closest('[role="status"]'),
    ).not.toBeNull();
    expect(screen.queryByText("0", { exact: true })).not.toBeInTheDocument();
    expect(
      screen.queryByText("Noch keine Daten erfasst."),
    ).not.toBeInTheDocument();

    view.unmount();
    resolveStationOrders({ ok: true, data: [] });
  });

  it("renders authorized real werkstatt data with real risk-derived Heute-sichern cards and opens only the existing order", async () => {
    const wareneingang = order(
      "we-1",
      "WE-001",
      "Wareneingang Sentinel",
      "wareneingang",
      "orange",
    );
    const galvanik = order(
      "ga-1",
      "GA-001",
      "Galvanik Sentinel",
      "fertig",
      "yellow",
    );
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [wareneingang],
    });
    ports.getGalvanikOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [galvanik],
    });
    ports.getWarendurchlaufKPIs.mockResolvedValueOnce({
      ok: true,
      data: { wipCount: 1, dueThisWeekCount: 2 },
    });
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    expect(
      screen.getByRole("heading", { level: 1, name: "Werkstatt" }),
    ).toBeInTheDocument();
    const status = screen.getByTestId("werkstatt-status");
    expect(status).toHaveTextContent("Servus Phillip.");
    expect(status).toHaveTextContent("1 dringend");
    expect(status).toHaveTextContent("1 weitere");
    expect(
      screen.getByRole("group", { name: "Werkstattaktionen" }),
    ).toBeInTheDocument();

    expect(screen.getByTestId("werkstatt-held-we-1")).toHaveTextContent("Wareneingang Sentinel");
    expect(screen.getByTestId("werkstatt-held-ga-1")).toHaveTextContent("Galvanik Sentinel");
    expect(screen.getByTestId("werkstatt-held-we-1")).toBeInTheDocument();
    expect(screen.getByTestId("werkstatt-held-ga-1")).toBeInTheDocument();
    const wipTile = screen.getByRole("button", { name: /In Arbeit/ });
    expect(wipTile).toHaveTextContent("1");
    fireEvent.click(wipTile);
    expect(ports.pushRoute).toHaveBeenCalledTimes(1);
    expect(ports.pushRoute).toHaveBeenCalledWith("/warendurchlauf/galvanik");

    const wareneingangOrder = within(screen.getByTestId("werkstatt-held-we-1")).getByRole("button", { name: "Auftrag öffnen" });
    const galvanikOrder = within(screen.getByTestId("werkstatt-held-ga-1")).getByRole("button", { name: "Auftrag öffnen" });
    fireEvent.click(galvanikOrder);
    fireEvent.click(wareneingangOrder);
    expect(ports.openOrder).toHaveBeenNthCalledWith(1, "ga-1");
    expect(ports.openOrder).toHaveBeenNthCalledWith(2, "we-1");

    expect(
      screen.queryByRole("button", { name: "Neu erfassen" }),
    ).not.toBeInTheDocument();
    expect(ports.openGlobalCreate).not.toHaveBeenCalled();

    expect(ports.resolveAuthorization.mock.invocationCallOrder[0]).toBeLessThan(
      ports.getWareneingangOrdersAction.mock.invocationCallOrder[0],
    );
    expect(ports.resolveAuthorization.mock.invocationCallOrder[0]).toBeLessThan(
      ports.getGalvanikOrdersAction.mock.invocationCallOrder[0],
    );
    expect(
      screen.queryByText(discardedUiPattern),
    ).not.toBeInTheDocument();
  });

  it("suggests a bundle only when surfaceRequested repeats and treats it as a filter, never a mutation", async () => {
    const shared = "Verzinken";
    const wareneingang = order(
      "we-b1",
      "WE-B1",
      "Bündel Wareneingang",
      "wareneingang",
      "orange",
    );
    const galvanik = order(
      "ga-b1",
      "GA-B1",
      "Bündel Galvanik",
      "fertig",
      "orange",
    );
    galvanik.surfaceRequested = shared;
    wareneingang.surfaceRequested = shared;
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [wareneingang],
    });
    ports.getGalvanikOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [galvanik],
    });
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    const bundle = screen.getByTestId("werkstatt-bundle");
    expect(bundle).toHaveTextContent("2 Aufträge mit");
    expect(bundle).toHaveTextContent(shared);
    const filterButton = within(bundle).getByRole("button", {
      name: "Diese Aufträge zeigen",
    });
    fireEvent.click(filterButton);
    expect(within(bundle).getByRole("button", { name: "Alle Aufträge zeigen" })).toBeVisible();
    const heldList = screen.getByTestId("werkstatt-held-list");
    expect(within(heldList).getAllByTestId(/^werkstatt-held-/)).toHaveLength(2);
    expect(ports.openOrder).not.toHaveBeenCalled();
  });

  it("shows an order subject without repeating an identical leading customer name", async () => {
    const incoming = order(
      "we-subject",
      "WE-SUBJECT",
      "Sabrina Schmidt · stosstange",
      "wareneingang",
      "orange",
    );
    incoming.customerName = "Sabrina Schmidt";
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({ ok: true, data: [incoming] });

    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    const card = screen.getByTestId("werkstatt-held-we-subject");
    expect(card).toHaveTextContent("Sabrina Schmidt — stosstange");
    expect(card).not.toHaveTextContent("Sabrina Schmidt — Sabrina Schmidt");
  });

  it("opens the real-order picker in Galvanik-first order and selects the exact existing order id", async () => {
    const wareneingang = order(
      "we-picker",
      "WE-PICKER",
      "Wareneingang Picker Sentinel",
      "wareneingang",
    );
    const galvanik = order(
      "ga-picker",
      "GA-PICKER",
      "Galvanik Picker Sentinel",
      "fertig",
    );
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [wareneingang],
    });
    ports.getGalvanikOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [galvanik],
    });
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    const trigger = within(screen.getByRole("group", { name: "Werkstattaktionen" })).getByRole("button", { name: "Auftrag öffnen" });
    expect(
      screen.queryByRole("dialog", { name: "Auftrag öffnen" }),
    ).not.toBeInTheDocument();

    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Auftrag öffnen" });
    const pickerRows = within(dialog).getAllByTestId(/^order-picker-order-/);
    expect(pickerRows.map((row) => row.getAttribute("data-testid"))).toEqual([
      "order-picker-order-ga-picker",
      "order-picker-order-we-picker",
    ]);
    expect(
      within(dialog).getAllByText("GA-PICKER", { exact: true }),
    ).toHaveLength(1);
    expect(
      within(dialog).getAllByText("WE-PICKER", { exact: true }),
    ).toHaveLength(1);

    fireEvent.click(within(within(dialog).getByTestId("order-picker-order-ga-picker")).getByRole("button"));

    expect(ports.openOrder).toHaveBeenCalledTimes(1);
    expect(ports.openOrder).toHaveBeenCalledWith("ga-picker");
    expect(
      screen.queryByRole("dialog", { name: "Auftrag öffnen" }),
    ).not.toBeInTheDocument();
  });

  it("also opens the same real-order picker from Mehrarbeit and Fertig melden, never faking a mutation", async () => {
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [order("we-x", "WE-X", "Wareneingang X", "wareneingang")],
    });
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    const actions = within(screen.getByRole("group", { name: "Werkstattaktionen" }));
    fireEvent.click(actions.getByRole("button", { name: "Mehrarbeit" }));
    expect(
      screen.getByRole("dialog", { name: "Auftrag öffnen" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Schließen" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(actions.getByRole("button", { name: "Fertig melden" }));
    expect(
      screen.getByRole("dialog", { name: "Auftrag öffnen" }),
    ).toBeInTheDocument();
    expect(ports.openOrder).not.toHaveBeenCalled();
  });

  it("uses the existing fail-closed scan capture path from the Mock picker", async () => {
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [order("we-scan", "WE-SCAN", "Scan Sentinel", "wareneingang")],
    });
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    fireEvent.click(within(screen.getByRole("group", { name: "Werkstattaktionen" })).getByRole("button", { name: "Auftrag öffnen" }));
    fireEvent.click(screen.getByRole("button", { name: "Nummer, Kunde oder Scan …" }));
    expect(ports.openGlobalCreate).toHaveBeenCalledWith("DIRECT_INTAKE");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens Ware raus with only canonical fertig candidates and selects through the injected app port", async () => {
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [
        order(
          "we-out",
          "WE-OUT",
          "Wareneingang Ausgang Sentinel",
          "wareneingang",
        ),
      ],
    });
    ports.getGalvanikOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [
        order("ga-out", "GA-OUT", "Galvanik Ausgang Sentinel", "galvanik"),
        { ...order("fi-out", "FI-OUT", "Fertiger Ausgang Sentinel", "fertig"), ausgabeFrei: true },
      ],
    });
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    const trigger = within(screen.getByRole("group", { name: "Werkstattaktionen" })).getByRole("button", { name: "Ware raus" });
    expect(trigger).toBeEnabled();
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Ware raus" });
    expect(
      within(dialog).getByTestId("goods-out-picker-order-fi-out"),
    ).toBeVisible();
    expect(
      within(dialog).queryByText("WE-OUT", { exact: true }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByText("GA-OUT", { exact: true }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "Auftrag scannen" }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(within(dialog).getByTestId("goods-out-picker-order-fi-out")).getByRole("button"));

    expect(ports.openOrder).toHaveBeenCalledTimes(1);
    expect(ports.openOrder).toHaveBeenCalledWith("fi-out");
    expect(
      screen.queryByRole("dialog", { name: "Ware raus" }),
    ).not.toBeInTheDocument();
  });

  it("shows an honest Ware-raus empty picker when real data contains no fertig order", async () => {
    ports.getGalvanikOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [order("ga-no-out", "GA-NO-OUT", "Noch in Galvanik", "galvanik")],
    });
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    fireEvent.click(within(screen.getByRole("group", { name: "Werkstattaktionen" })).getByRole("button", { name: "Ware raus" }));

    const dialog = screen.getByRole("dialog", { name: "Ware raus" });
    expect(
      within(dialog).getByTestId("goods-out-picker-empty"),
    ).toHaveTextContent("Keine fertig gemeldete Ware zur Ausgabe vorhanden.");
    expect(
      within(dialog).queryAllByTestId(/^goods-out-picker-order-/),
    ).toHaveLength(0);
    expect(ports.openOrder).not.toHaveBeenCalled();
  });

  it("traps Tab focus, closes the real-order picker explicitly or with Escape, and returns focus", async () => {
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [
        order(
          "we-focus-last",
          "WE-FOCUS",
          "Letzter Fokus Sentinel",
          "wareneingang",
        ),
      ],
    });
    ports.getGalvanikOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [order("ga-focus", "GA-FOCUS", "Fokus Sentinel", "fertig")],
    });
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    const trigger = within(screen.getByRole("group", { name: "Werkstattaktionen" })).getByRole("button", { name: "Auftrag öffnen" });
    trigger.focus();
    fireEvent.click(trigger);
    const closeButton = screen.getByRole("button", { name: "Schließen" });
    await waitFor(() => expect(closeButton).toHaveFocus());
    const dialog = screen.getByRole("dialog", { name: "Auftrag öffnen" });
    const lastPickerOrder = within(
      within(dialog).getByTestId("order-picker-order-we-focus-last"),
    ).getByRole("button");

    fireEvent.keyDown(closeButton, { key: "Tab", shiftKey: true });
    expect(lastPickerOrder).toHaveFocus();
    fireEvent.keyDown(lastPickerOrder, { key: "Tab" });
    expect(closeButton).toHaveFocus();

    fireEvent.click(closeButton);
    await waitFor(() => expect(trigger).toHaveFocus());

    fireEvent.click(trigger);
    expect(
      screen.getByRole("dialog", { name: "Auftrag öffnen" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Auftrag öffnen" }),
      ).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveFocus();
    expect(ports.openOrder).not.toHaveBeenCalled();
  });

  it("offers the existing intake path only when the authorized role has the order-write permission", async () => {
    ports.resolveAuthorization.mockResolvedValueOnce(
      allowedAuthorization("buero"),
    );
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    const intakeButton = screen.getByRole("button", { name: "Neu erfassen" });
    fireEvent.click(intakeButton);
    expect(ports.openGlobalCreate).toHaveBeenCalledWith("DIRECT_INTAKE");
  });

  it("renders a truthful root empty state only after both station ports succeed empty", async () => {
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    expect(screen.getByRole("heading", { level: 1, name: "Werkstatt" })).toBeInTheDocument();
    expect(screen.getByTestId("werkstatt-status")).toHaveTextContent("Heute keine Termine.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Auftrag öffnen" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Auftrag öffnen" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Neu erfassen" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Werkstattaktionen" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ware raus" })).not.toBeInTheDocument();
  });

  it("allows developer insight but suppresses the employee intake action", async () => {
    ports.resolveAuthorization.mockResolvedValueOnce(
      allowedAuthorization("developer"),
    );
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    expect(screen.getByRole("heading", { level: 1, name: "Werkstatt" })).toBeInTheDocument();
    expect(ports.getWareneingangOrdersAction).toHaveBeenCalledTimes(1);
    expect(ports.getGalvanikOrdersAction).toHaveBeenCalledTimes(1);
    expect(ports.getWarendurchlaufKPIs).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("button", { name: "Auftrag öffnen" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Auftrag öffnen" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Neu erfassen" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Werkstattaktionen" })).toBeInTheDocument();
  });

  it("suppresses a successful Wareneingang payload when Galvanik denies the atomic root read", async () => {
    const sentinel = order(
      "we-secret",
      "WE-SECRET",
      "Wareneingang Teilresultat Sentinel",
      "wareneingang",
    );
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [sentinel],
    });
    ports.getGalvanikOrdersAction.mockResolvedValueOnce({
      ok: false,
      error: "FORBIDDEN",
      message: "forbidden",
    });
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    expect(screen.getByText("Zugriff nicht erlaubt.")).toBeInTheDocument();
    expect(
      screen.queryByText("Wareneingang Teilresultat Sentinel"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("werkstatt-held-we-secret"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Auftrag öffnen" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Auftrag öffnen" }),
    ).not.toBeInTheDocument();
  });

  it("suppresses a successful Galvanik payload when Wareneingang fails the atomic root read", async () => {
    const sentinel = order(
      "ga-secret",
      "GA-SECRET",
      "Galvanik Teilresultat Sentinel",
      "fertig",
    );
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({
      ok: false,
      error: "QUERY_ERROR",
      message: "query",
    });
    ports.getGalvanikOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [sentinel],
    });
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    expect(
      screen.getByText("Werkstattdaten konnten nicht sicher geladen werden."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Galvanik Teilresultat Sentinel"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("werkstatt-held-ga-secret"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Auftrag öffnen" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Auftrag öffnen" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Werkstattaktionen" }),
    ).not.toBeInTheDocument();
    const retry = screen.getByRole("button", { name: "Erneut laden" });
    expect(
      screen.getAllByRole("button", { name: "Erneut laden" }),
    ).toHaveLength(1);
    fireEvent.click(retry);
    expect(ports.refreshRoute).toHaveBeenCalledTimes(1);
    expect(ports.openGlobalCreate).not.toHaveBeenCalled();
    expect(ports.openOrder).not.toHaveBeenCalled();
    expect(ports.pushRoute).not.toHaveBeenCalled();
  });

  it("suppresses both station payloads when the canonical KPI read fails closed", async () => {
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [
        order("we-kpi", "WE-KPI", "Wareneingang KPI Sentinel", "wareneingang"),
      ],
    });
    ports.getGalvanikOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [order("ga-kpi", "GA-KPI", "Galvanik KPI Sentinel", "galvanik")],
    });
    ports.getWarendurchlaufKPIs.mockResolvedValueOnce({
      ok: false,
      error: "QUERY_ERROR",
      message: "query",
    });
    const { default: WarendurchlaufIndex } = await import("../page");
    render(await WarendurchlaufIndex());

    expect(
      screen.getByText("Werkstattdaten konnten nicht sicher geladen werden."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/KPI Sentinel/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Werkstattaktionen" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    [
      "id",
      order(
        "duplicate-id",
        "WE-DUP-ID",
        "Duplicate ID Wareneingang Sentinel",
        "wareneingang",
      ),
      order(
        "duplicate-id",
        "GA-DUP-ID",
        "Duplicate ID Galvanik Sentinel",
        "galvanik",
      ),
    ],
    [
      "orderNumber",
      order(
        "we-duplicate-number",
        "DUP-NUMBER",
        "Duplicate Number Wareneingang Sentinel",
        "wareneingang",
      ),
      order(
        "ga-duplicate-number",
        "DUP-NUMBER",
        "Duplicate Number Galvanik Sentinel",
        "galvanik",
      ),
    ],
  ])(
    "renders a data-free conflict for a duplicate canonical %s",
    async (_field, wareneingang, galvanik) => {
      ports.resolveAuthorization.mockResolvedValueOnce(
        allowedAuthorization("buero"),
      );
      ports.getWareneingangOrdersAction.mockResolvedValueOnce({
        ok: true,
        data: [wareneingang],
      });
      ports.getGalvanikOrdersAction.mockResolvedValueOnce({
        ok: true,
        data: [galvanik],
      });
      const { default: WarendurchlaufIndex } = await import("../page");
      render(await WarendurchlaufIndex());

      expect(screen.getByRole("alert")).toHaveTextContent("Werkstattdaten enthalten widersprüchliche Auftragskennungen.");
      expect(
        screen.getByText(
          "Werkstattdaten enthalten widersprüchliche Auftragskennungen.",
        ),
      ).toBeVisible();
      expect(screen.queryByText(wareneingang.title)).not.toBeInTheDocument();
      expect(screen.queryByText(galvanik.title)).not.toBeInTheDocument();
      expect(
        screen.queryByTestId(`werkstatt-held-${wareneingang.id}`),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId(`werkstatt-held-${galvanik.id}`),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Neu erfassen" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Auftrag öffnen" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("dialog", { name: "Auftrag öffnen" }),
      ).not.toBeInTheDocument();
      expect(
      screen.queryByRole("group", { name: "Werkstattaktionen" }),
      ).not.toBeInTheDocument();
      const retry = screen.getByRole("button", { name: "Erneut laden" });
      expect(
        screen.getAllByRole("button", { name: "Erneut laden" }),
      ).toHaveLength(1);
      fireEvent.click(retry);
      expect(ports.refreshRoute).toHaveBeenCalledTimes(1);
      expect(ports.openGlobalCreate).not.toHaveBeenCalled();
      expect(ports.openOrder).not.toHaveBeenCalled();
      expect(ports.pushRoute).not.toHaveBeenCalled();
    },
  );

  it("renders an honest loading state without fake operational data", async () => {
    const { default: Loading } = await import("../loading");
    render(<Loading />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Werkstattdaten werden geladen.",
    );
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
    expect(
      screen.getByRole("region", { name: "Werkstatt" }),
    ).toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByRole("heading", { level: 1, name: "Werkstatt" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/WE-001|GA-001|Noch keine Daten erfasst/),
    ).not.toBeInTheDocument();
  });

  it("source-locks the V1.1 hierarchy and real ports", () => {
    const clientSource = readFileSync(
      resolve(process.cwd(), "src/modules/werkstatt/ui/WerkstattView.tsx"),
      "utf8",
    );
    const adapterSource = readFileSync(
      resolve(process.cwd(), "src/app/warendurchlauf/WerkstattAppAdapter.tsx"),
      "utf8",
    );
    const routeSource = readFileSync(
      resolve(process.cwd(), "src/app/warendurchlauf/page.tsx"),
      "utf8",
    );
    const typesSource = readFileSync(
      resolve(process.cwd(), "src/modules/werkstatt/server/types.ts"),
      "utf8",
    );
    const manifestSource = readFileSync(
      resolve(process.cwd(), "src/modules/werkstatt/werkstatt.manifest.json"),
      "utf8",
    );

    expect(clientSource).toContain('data-testid="werkstatt-held-list"');
    expect(clientSource).toContain('role="group" aria-label="Werkstattaktionen"');
    expect(clientSource).not.toContain(
      'role="navigation" aria-label="Werkstattaktionen"',
    );
    expect(clientSource).toContain("Auftrag öffnen");
    expect(clientSource).toContain("aria-controls={PICKER_DIALOG_ID}");
    expect(clientSource).toContain('activePicker === "goods-out"');
    expect(clientSource).toContain("view.goodsOutCandidates");
    expect(clientSource).toContain('from "@/ui/kr"');
    expect(clientSource).toContain('data-testid="werkstatt-v11"');
    expect(clientSource).not.toContain('className="mock-kreile-phillip-home"');
    expect(clientSource).not.toContain("WerkstattView.module.css");
    expect(typesSource).not.toContain("OperationalOrder");
    expect(typesSource).toContain("export type WerkstattViewPorts");
    expect(typesSource).toContain("onOpenWip: () => void;");
    expect(typesSource).toContain("onOpenGoodsOut: (orderId: string) => void;");
    expect(typesSource).not.toContain("onRetry");
    expect(clientSource).toContain("onRetry: () => void;");
    expect(clientSource).not.toMatch(
      /@\/components\/|@\/hooks\/|@\/lib\/overlayStore/,
    );
    expect(clientSource).toContain("onOeffnen={ports.onOpenWip}");
    expect(clientSource).not.toMatch(
      /next\/link|next\/navigation|\/warendurchlauf\//,
    );
    expect(adapterSource).toContain(
      'from "@/components/layout/GlobalCreateFlow"',
    );
    expect(adapterSource).not.toContain("ErfassungProvider");
    expect(adapterSource).toContain('from "@/hooks/usePageView"');
    expect(adapterSource).toContain('from "@/lib/overlayStore"');
    expect(adapterSource).toContain('from "next/navigation"');
    expect(adapterSource).toContain(
      'onOpenWip: () => router.push("/warendurchlauf/galvanik")',
    );
    expect(adapterSource).toContain("onOpenGoodsOut: openOrder");
    expect(adapterSource).toContain("onRetry={() => router.refresh()}");
    expect(adapterSource).not.toMatch(/ports=\{\{[\s\S]*onRetry/);
    expect(routeSource).toContain(
      "wareneingangResult.data.map(toWerkstattSurfaceOrder)",
    );
    expect(routeSource).toContain(
      "galvanikResult.data.map(toWerkstattSurfaceOrder)",
    );
    expect(manifestSource).toContain(
      "@/modules/werkstatt/public#WerkstattViewPorts",
    );
    expect(manifestSource).toContain('"dependencies": []');
    for (const discardedTerm of discardedUiTerms) {
      expect(clientSource).not.toContain(discardedTerm);
    }
  });

  it("keeps the discarded station band out of every canonical workshop route", () => {
    const repoRoot = resolve(process.cwd());
    const workshopSource = readFileSync(
      resolve(repoRoot, "src/app/warendurchlauf/page.tsx"),
      "utf8",
    );
    const intakeSource = readFileSync(
      resolve(repoRoot, "src/app/warendurchlauf/wareneingang/page.tsx"),
      "utf8",
    );
    const discardedRouteNavPath = resolve(
      repoRoot,
      "src/app/warendurchlauf",
      ["Warendurchlauf", "RouteNav.tsx"].join(""),
    );
    const discardedStationNavPath = resolve(
      repoRoot,
      "src/components/warendurchlauf",
      ["Warendurchlauf", "StationNav.tsx"].join(""),
    );

    expect(
      existsSync(resolve(repoRoot, "src/app/warendurchlauf/layout.tsx")),
    ).toBe(false);
    expect(
      existsSync(discardedRouteNavPath),
    ).toBe(false);
    expect(existsSync(discardedStationNavPath)).toBe(false);
    expect(existsSync(resolve(repoRoot, "src/app/station/layout.tsx"))).toBe(
      false,
    );
    const activeRouteSources = `${workshopSource}\n${intakeSource}`;
    expect(activeRouteSources).not.toContain(
      ["Warendurchlauf", "RouteNav"].join(""),
    );
    expect(activeRouteSources).not.toContain(
      ["Warendurchlauf", "StationNav"].join(""),
    );
    expect(activeRouteSources).not.toContain("/station/");
  });

  it("renders station denial without confirmed empty-station success while KPI tiles remain unavailable", async () => {
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({
      ok: false,
      error: "NOT_AVAILABLE",
      message: stationDenial,
    } as never);
    const { default: WareneingangPage } = await import("../wareneingang/page");
    render(<WareneingangPage />);

    await waitFor(() =>
      expect(screen.getByText(stationDenial)).toBeInTheDocument(),
    );
    expect(
      screen.getByText(stationDenial).closest('[role="status"]'),
    ).not.toBeNull();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Noch keine Daten erfasst."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Termintreue Durchlaufzeit Engpass Offene Aufträge"),
    ).not.toBeInTheDocument();
    expect(ports.getWareneingangOrdersAction).toHaveBeenCalledWith();
  });

  it("renders the stable station denial when the station read throws", async () => {
    ports.getWareneingangOrdersAction.mockRejectedValueOnce(
      new Error("network failure"),
    );
    const { default: WareneingangPage } = await import("../wareneingang/page");
    render(<WareneingangPage />);

    await waitFor(() =>
      expect(screen.getByText(stationThrowDenial)).toBeInTheDocument(),
    );
    expect(
      screen.getByText(stationThrowDenial).closest('[role="status"]'),
    ).not.toBeNull();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Noch keine Daten erfasst."),
    ).not.toBeInTheDocument();
  });

  it("keeps a successful empty station list free of any derived KPI display", async () => {
    ports.getWareneingangOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: [],
    });
    const { default: WareneingangPage } = await import("../wareneingang/page");
    render(<WareneingangPage />);

    await waitFor(() =>
      expect(screen.getByText("Noch keine Daten erfasst.")).toBeInTheDocument(),
    );
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(
      screen.queryByText("Termintreue Durchlaufzeit Engpass Offene Aufträge"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        /Tagesstand|Checkliste Heute|Überfällig|Diese Woche|Im Plan/,
      ),
    ).not.toBeInTheDocument();
  });

  it("source-locks the truthful station states without any KPI-derived display", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/app/warendurchlauf/wareneingang/page.tsx"),
      "utf8",
    );
    expect(source).not.toContain("getWarendurchlaufKPIs");
    expect(source).not.toContain("kpiUnavailableMessage");
    expect(source).toContain(
      "const [stationUnavailableMessage, setStationUnavailableMessage]",
    );
    expect(source).toContain(
      "const [stationListPending, setStationListPending] = useState(true);",
    );
    expect(source).toContain("setStationListPending(true);");
    expect(source).toContain("setStationListPending(false);");
    expect(source).toContain("{stationListPending ? (");
    expect(source).toContain("Stationsliste wird geladen.");
    expect(source).toContain("setStationUnavailableMessage(safeStationError)");
    expect(source).toContain(
      "Die Aufträge im Wareneingang sind gerade nicht abrufbar. Es wurde nichts verändert. Bitte prüfen Sie die Verbindung und versuchen Sie es erneut.",
    );
    expect(source).toContain("getWareneingangOrdersAction()");
    expect(source).not.toContain('getStationOrders("wareneingang")');
    expect(source).not.toContain("} catch {} ");
  });
});
