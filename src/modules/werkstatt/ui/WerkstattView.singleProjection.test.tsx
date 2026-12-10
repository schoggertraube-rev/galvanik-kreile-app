import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkshopOrderCard, WorkshopViewModel, WerkstattViewPorts } from "../server/types";
import { Ausgangslager } from "./Ausgangslager";
import { HandyPlattenbibliothek } from "./HandyPlattenbibliothek";
import { WerkstattView } from "./WerkstattView";

const view: WorkshopViewModel = {
  kind: "data",
  source: "Auftragsbestand",
  loadedAt: "2026-09-24T08:00:00.000Z",
  dominant: null,
  greetingName: "Rolf",
  dringendCount: 0,
  weitereCount: 0,
  held: [],
  bundleSuggestion: null,
  wipCount: 0,
  dueThisWeekCount: 0,
  pickerOrders: [],
  goodsOutCandidates: [],
  canCreateOrder: true,
};

const ports: WerkstattViewPorts = {
  onOpenOrder: vi.fn(),
  onOpenGoodsOut: vi.fn(),
  onOpenWip: vi.fn(),
  onScanOrder: vi.fn(),
  onCreateOrder: vi.fn(),
};

afterEach(() => {
  cleanup();
});

describe("WerkstattView projection", () => {
  it("keeps status, WIP and actions inside the named Werkstatt region", () => {
    render(<WerkstattView view={view} ports={ports} onRetry={vi.fn()} />);

    expect(screen.getByRole("heading", { level: 1, name: "Werkstatt" })).toBeVisible();
    expect(screen.getByTestId("werkstatt-status")).toBeVisible();
    expect(screen.getByTestId("werkstatt-wip-tile")).toBeVisible();
    expect(screen.getByRole("group", { name: "Werkstattaktionen" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Werkstattaktionen" })).not.toBeInTheDocument();
  });

  it("keeps every action attached to an injected real port", () => {
    render(<WerkstattView view={view} ports={ports} onRetry={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Auftrag öffnen" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Neu erfassen" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Ware raus" })).toBeVisible();
  });
});

it('KV goods filters partition the actual reader rows and open the exact quote',()=>{
 const open=vi.fn();render(<WerkstattView onRetry={vi.fn()} ports={{...ports,onOpenQuote:open}} view={{...view,kind:'data',quoteGoods:[{id:'TEST-KV-A',number:'TEST-KV-1',customer:'TEST Kunde A',parts:'3 × TEST Halter',due:'2026-12-01',kind:'expected',locations:[],reason:null},{id:'TEST-KV-B',number:'TEST-KV-2',customer:'TEST Kunde B',parts:'4 × TEST Griff',due:'2026-12-01',kind:'blocked',locations:['TEST Regal'],reason:'Zusage fehlt'}]}}/>);
 expect(screen.getByRole('button',{name:'Alle · 2'})).toBeVisible();
 expect(screen.getByRole('button',{name:'Ware erwartet · 1'})).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'Gesperrt · 1'}));
 expect(screen.queryByRole('heading',{name:'TEST-KV-1 · TEST Kunde A'})).toBeNull();
 expect(screen.getByText('gesperrt · TEST Regal · Zusage fehlt')).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'KV öffnen'}));expect(open).toHaveBeenCalledWith('TEST-KV-B');
});

it('never hides the canonical list limit when no loaded quote is a goods candidate',()=>{
 render(<WerkstattView view={{...view,kind:'data',quoteGoods:[],quoteGoodsLimited:true}} ports={ports} onRetry={vi.fn()}/>);
 expect(screen.getByText('Anzeige auf die 100 zuletzt geänderten offenen KVs beschränkt.')).toBeVisible();
});

it("öffnet bei ausstehender Kundenantwort den vorhandenen Antwortdialog vom nächsten Schritt", () => {
  const open = vi.fn();
  const auftrag = {
    id: "test-auftrag", orderNumber: "TEST-42", title: "TEST Zierringe", customerName: "TEST Ost",
    itemDescription: null, surfaceRequested: null, station: "galvanik", status: "galvanik",
    statusText: "Galvanik", risk: "green", dueDate: "", dueLabel: "", dueValue: "",
    erstesTeil: { id: "test-teil", name: "TEST Zierringe" }, offenePositionen: 1,
  };
  const plate = (kundenantwortOffen?: true) => <HandyPlattenbibliothek auftraege={[{...auftrag, kundenantwortOffen}]}
    station="galvanik" onStation={vi.fn()} terminFuer={order => order.dueValue} ports={{ ...ports, onOpenOrder: open }}/>;
  const view = render(plate(true));
  fireEvent.click(screen.getByRole("button", { name: /Antwort eintragen/ }));
  expect(open).toHaveBeenLastCalledWith("test-auftrag", "extra-work-approval", "test-teil");
  view.rerender(plate());
  fireEvent.click(screen.getByRole("button", { name: /Fertig melden/ }));
  expect(open).toHaveBeenLastCalledWith("test-auftrag", "report", "test-teil");
});

it("öffnet die bewusst gewählte Position B und merkt die Auswahl beim Rückweg", () => {
  const onOpenOrder = vi.fn();
  const auftrag = {
    id: "test-mehrfach", orderNumber: "TEST-Mehrfach", customerName: "TEST Weber", title: "TEST Auftrag",
    itemDescription: null, surfaceRequested: "Verchromen", station: "galvanik", status: "galvanik",
    statusText: "Galvanik", risk: "green", dueDate: "", dueLabel: "Termin", dueValue: "Heute fällig",
    offenePositionen: 2, erstesTeil: { id: "test-a", name: "TEST Ring A" },
    plattenPositionen: [{ id: "test-a", name: "TEST Ring A" }, { id: "test-b", name: "TEST Ring B", quantity: 3, unit: "Stück" }],
  };
  const platte = <HandyPlattenbibliothek auftraege={[auftrag]} station="galvanik" onStation={vi.fn()}
    terminFuer={order => order.dueValue} ports={{ ...ports, onOpenOrder }}/>;
  const storageKey = "kreile:werkstatt:position:" + auftrag.id;
  try {
    const ansicht = render(platte);
    fireEvent.click(screen.getByRole("button", { name: /Fertig melden/ }));
    expect(onOpenOrder).not.toHaveBeenCalled();
    const auswahl = screen.getByRole("dialog", { name: "Position auswählen" });
    fireEvent.click(within(auswahl).getByRole("button", { name: /TEST Ring B/ }));
    expect(onOpenOrder).toHaveBeenCalledExactlyOnceWith(auftrag.id, "report", "test-b");
    ansicht.unmount();

    render(platte);
    fireEvent.click(screen.getByRole("button", { name: /Öffnen · TEST Weber/ }));
    expect(within(screen.getByRole("dialog", { name: "Position auswählen" }))
      .getByRole("button", { name: /TEST Ring B/ })).toHaveAttribute("aria-current", "true");
  } finally {
    sessionStorage.removeItem(storageKey);
  }
});

it("hält den Versandzähler im Abholfilter sichtbar und öffnet nur freigegebene Abholung direkt", () => {
  const grundlage = {
    customerName: "TEST Kunde", title: "TEST Teil", itemDescription: null, surfaceRequested: null,
    station: "fertig", status: "fertig", statusText: "Fertig", risk: "green",
    dueDate: "", dueLabel: "", dueValue: "",
  };
  const auftraege: WorkshopOrderCard[] = [
    { ...grundlage, id: "versand", orderNumber: "TEST-1", ausgabeFrei: true,
      ausgang: { uebergabe: "shipping", freigegeben: true, zahlungOffen: false } },
    { ...grundlage, id: "abholung", orderNumber: "TEST-2", ausgabeFrei: true,
      ausgang: { uebergabe: "pickup", freigegeben: true, zahlungOffen: false } },
    { ...grundlage, id: "blockiert", orderNumber: "TEST-3", ausgabeFrei: false,
      ausgang: { uebergabe: "pickup", freigegeben: false, zahlungOffen: true } },
    { ...grundlage, id: "ohneLesestand", orderNumber: "TEST-4", ausgabeFrei: true },
  ];
  auftraege[1].plattenPositionen = [{ id: "a", name: "TEST Ring A" }, { id: "b", name: "TEST Ring B" }];
  const onOpenOrder = vi.fn();
  render(<Ausgangslager auftraege={auftraege} ports={{ onOpenOrder }} />);
  expect(screen.getByText("TEST Ring A · TEST Ring B")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Versandbereit" })).toBeVisible();
  expect(screen.getByText("Ausgabestand nicht verfügbar")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Abholung" }));
  expect(screen.queryByRole("heading", { name: "Versandbereit" })).toBeNull();
  expect(screen.getByRole("button", { name: "1 Versandauftrag offen" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Abholbereit" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Bleibt hier" })).toBeVisible();
  expect(screen.getByText("Zahlung offen")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Ware raus" }));
  expect(onOpenOrder).toHaveBeenCalledWith("abholung", "goods-out");
  fireEvent.click(screen.getByRole("button", { name: "1 Versandauftrag offen" }));
  expect(screen.getByRole("button", { name: "Kommt noch: Druckstand" })).toBeDisabled();
});
