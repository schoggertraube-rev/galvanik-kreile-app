import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ports = vi.hoisted(() => ({ search: vi.fn(),offlineSearch:vi.fn(), openOrder: vi.fn(), openCustomer: vi.fn(), openInvoice: vi.fn(), push: vi.fn() }));
const auth=vi.hoisted(()=>({offline24h:false,offlineScope:'a'.repeat(64),permissions:['perm_view_leitstand']}));
vi.mock('@/lib/offline/searchDeviceStand',()=>({searchDeviceStand:ports.offlineSearch}));

vi.mock("@/app/actions/search.actions", () => ({ searchTenantAction: ports.search }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: ports.push }) }));
vi.mock("@/lib/auth/PermissionsContext", () => ({
  usePermissions: () => ({...auth,hasPermission: () => true }),
}));
vi.mock("@/lib/overlayStore", () => ({
  useOverlayStore: (selector: (state: { openOrder: typeof ports.openOrder; openCustomer: typeof ports.openCustomer; openInvoice: typeof ports.openInvoice }) => unknown) => selector({ openOrder: ports.openOrder, openCustomer: ports.openCustomer, openInvoice: ports.openInvoice }),
}));

import { GlobalSearch } from "../GlobalSearch";

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks();auth.offline24h=false;auth.permissions=['perm_view_leitstand']; });
afterEach(() => {vi.useRealTimers();vi.restoreAllMocks();});

describe("W2C GlobalSearch real Lane-0 contract", () => {
  it('offline uses only the cached search port and preserves the canonical search authority',async()=>{
    auth.offline24h=true;vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
    ports.offlineSearch.mockResolvedValue({code:'OK',query:'Müler',hits:[],checkedSources:['Kundenstamm'],checkedAt:'2026-11-13T10:00:00.000Z',coverage:{returnedHits:0,matchingHitsAtLeast:0,truncated:false}});
    const view=render(<GlobalSearch onOpenChange={vi.fn()} open/>);fireEvent.change(screen.getByPlaceholderText('Suchen oder tun'),{target:{value:'Müler'}});await act(()=>vi.runAllTimersAsync());
    expect(ports.offlineSearch).toHaveBeenCalledWith(auth.offlineScope,true,'Müler');expect(ports.search).not.toHaveBeenCalled();
    auth.permissions=[];view.rerender(<GlobalSearch onOpenChange={vi.fn()} open/>);fireEvent.change(screen.getByPlaceholderText('Suchen oder tun'),{target:{value:'intern'}});await act(()=>vi.runAllTimersAsync());
    expect(screen.getByText(/aktuelle Sitzung nicht freigegeben/)).toBeInTheDocument();expect(ports.offlineSearch).toHaveBeenCalledTimes(1);expect(ports.search).not.toHaveBeenCalled();
  });
  it("shows device hits while the server is pending and replaces them with server hits", async () => {
    auth.offline24h = true;
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const cachedHit = {
      type: "ORDER", id: "order-1", title: "TEST Auftrag vom Gerät", subtitle: "A-42",
      status: "angenommen", matchField: "orderNumber", source: "Auftragsbestand",
      matchLabel: "Auftragsnummer", matchValue: "A-42", context: "A-42 · Kunde",
      href: "/orders/order-1", actionLabel: "Auftragskarte öffnen",
    };
    const deviceResult = {
      code: "OK" as const,
      query: "TEST Auftrag",
      hits: [cachedHit],
      checkedSources: ["Auftragsbestand"],
      checkedAt: "2026-11-30T10:00:00.000Z",
      coverage: { returnedHits: 1, matchingHitsAtLeast: 1, truncated: false },
    };
    let finish!: (result: typeof deviceResult) => void;
    ports.search.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    ports.offlineSearch.mockResolvedValueOnce(deviceResult);

    render(<GlobalSearch onOpenChange={vi.fn()} open />);
    const input = screen.getByPlaceholderText("Suchen oder tun");
    fireEvent.change(input, { target: { value: deviceResult.query } });
    await act(() => vi.runAllTimersAsync());

    expect(ports.search).toHaveBeenCalledWith(deviceResult.query);
    expect(ports.offlineSearch).toHaveBeenCalledWith(auth.offlineScope, true, deviceResult.query);
    expect(screen.getByText(cachedHit.title)).toBeInTheDocument();

    const serverTitle = "TEST Auftrag vom Server";
    await act(async () => { finish({ ...deviceResult, hits: [{ ...cachedHit, title: serverTitle }] }); });
    expect(screen.getByText(serverTitle)).toBeInTheDocument();
    expect(screen.queryByText(cachedHit.title)).not.toBeInTheDocument();
    expect(input).toHaveValue(deviceResult.query);
  });

  it("renders only while open and contains no unavailable shell", () => {
    const { rerender } = render(<GlobalSearch onOpenChange={vi.fn()} open={false} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(<GlobalSearch onOpenChange={vi.fn()} open />);
    expect(screen.getByRole("dialog", { name: "Suchen oder tun" })).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("dialog", { name: "Suchen oder tun" }).parentElement?.parentElement).toBe(document.body);
    expect(screen.queryByText("NOT_AVAILABLE")).not.toBeInTheDocument();
    expect(screen.queryByText(/nicht verfügbar/i)).not.toBeInTheDocument();
  });

  it("opens the same V8/V2 overlay truth for order and customer hits", async () => {
    ports.search.mockResolvedValueOnce({
      code: "OK", query: "A-42", checkedSources: ["Auftragsbestand", "Kundenstamm"], checkedAt: "2026-09-16T08:15:00.000Z",
      coverage: { returnedHits: 1, matchingHitsAtLeast: 1, truncated: false },
      hits: [{ type: "ORDER", id: "order-1", title: "Auftrag", subtitle: "A-42", status: "angenommen", matchField: "orderNumber", source: "Auftragsbestand", matchLabel: "Auftragsnummer", matchValue: "A-42", context: "A-42 · Kunde", href: "/orders/order-1", actionLabel: "Auftragskarte öffnen" }],
    });
    const { rerender } = render(<GlobalSearch onOpenChange={vi.fn()} open />);
    fireEvent.change(screen.getByPlaceholderText("Suchen oder tun"), { target: { value: "A-42" } });
    await act(() => vi.runAllTimersAsync());
    fireEvent.click(screen.getAllByText("Auftrag", { exact: true })[0].closest("button")!);
    expect(ports.openOrder).toHaveBeenCalledWith("order-1");

    ports.search.mockResolvedValueOnce({
      code: "OK", query: "Kunde", checkedSources: ["Auftragsbestand", "Kundenstamm"], checkedAt: "2026-09-16T08:16:00.000Z",
      coverage: { returnedHits: 1, matchingHitsAtLeast: 1, truncated: false },
      hits: [{ type: "CUSTOMER", id: "customer-1", title: "Muster GmbH", subtitle: "K-1", status: "business", matchField: "companyName", source: "Kundenstamm", matchLabel: "Firma", matchValue: "Muster GmbH", context: "Muster GmbH · K-1", href: "/customers/customer-1", actionLabel: "Kundenkarte öffnen" }],
    });
    rerender(<GlobalSearch onOpenChange={vi.fn()} open />);
    fireEvent.change(screen.getByPlaceholderText("Suchen oder tun"), { target: { value: "Kunde" } });
    await act(() => vi.runAllTimersAsync());
    fireEvent.click(screen.getByText("Muster GmbH").closest("button")!);
    expect(ports.openCustomer).toHaveBeenCalledWith("customer-1");
  });

  it("portals above an existing entity overlay and focuses after Ctrl+K opens it", () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <div data-testid="entity-overlay" style={{ position: "fixed", zIndex: 500 }}>
        <GlobalSearch onOpenChange={onOpenChange} open={false} />
      </div>,
    );
    fireEvent.keyDown(document, { ctrlKey: true, key: "k" });
    expect(onOpenChange).toHaveBeenCalledWith(true);
    rerender(
      <div data-testid="entity-overlay" style={{ position: "fixed", zIndex: 500 }}>
        <GlobalSearch onOpenChange={onOpenChange} open />
      </div>,
    );
    expect(screen.getByRole("dialog", { name: "Suchen oder tun" }).parentElement?.parentElement).toBe(document.body);
    expect(screen.getByPlaceholderText("Suchen oder tun")).toHaveFocus();
  });

  it("keeps denial and port failure fail-closed without partial results", async () => {
    ports.search.mockResolvedValueOnce({ code: "FORBIDDEN", message: "Diese Suche ist für die aktuelle Sitzung nicht freigegeben." });
    const { rerender } = render(<GlobalSearch onOpenChange={vi.fn()} open />);
    fireEvent.change(screen.getByPlaceholderText("Suchen oder tun"), { target: { value: "intern" } });
    await act(() => vi.runAllTimersAsync());
    expect(screen.getByText(/aktuelle Sitzung nicht freigegeben/)).toBeInTheDocument();
    expect(screen.queryByText("Auftrag", { exact: true })).not.toBeInTheDocument();

    ports.search.mockResolvedValueOnce({ code: "UNAVAILABLE", message: "Die internen Bestände konnten nicht sicher durchsucht werden." });
    rerender(<GlobalSearch onOpenChange={vi.fn()} open />);
    fireEvent.change(screen.getByPlaceholderText("Suchen oder tun"), { target: { value: "Fehler" } });
    await act(() => vi.runAllTimersAsync());
    expect(screen.getByText(/nicht sicher durchsucht/)).toBeInTheDocument();
    expect(screen.queryByText("Auftrag", { exact: true })).not.toBeInTheDocument();
  });
});
