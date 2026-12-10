import { act, fireEvent, render, screen, waitFor,within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OrderCardView,InvoiceSourceCorrectionDialog, type OrderCardActionPorts, type OrderCardModel } from "../public";
import {KrApp} from "@/ui/kr";
import { HandyTeilegalerie } from "../ui/HandyTeilegalerie";
import {INVOICE_DELIVERY_COPY} from '@/ui/situationCatalog';

const actions: OrderCardActionPorts = {
  dueDate: { visible: true, enabled: true, reason: null },
  handoff: { visible: false, enabled: false, reason: null },
  evidence: { visible: false, enabled: false, reason: null },
  freeze: { visible: false, enabled: false, reason: null },
  invoice: { visible: false, enabled: false, reason: null },
  payment: { visible: false, enabled: false, reason: null },
  goodsOut: { visible: false, enabled: false, reason: null },
  label: { visible: false, enabled: false, reason: null },
  feedback: { kind: "idle", message: "" },
  onChangeDueDate: vi.fn(),
  onHandoff: vi.fn(),
  onFreeze: vi.fn(),
  onIssueInvoice: vi.fn(),
  onConfirmPayment: vi.fn(),
  onRecordGoodsOut: vi.fn(),
  onPrintLabel: vi.fn(),
  onReload: vi.fn(),
};

const card: OrderCardModel = {
  id: "order-1",
  version: 1,
  orderNumber: "A-2026-0042",
  customerId: "customer-1",
  customerName: "Muster GmbH",
  title: "Geländer Süd",
  note: "Bitte separat verpacken",
  station: "angenommen",
  status: "angenommen",
  dueAt: "2026-09-20",
  intakeAt: "2026-09-16T08:00:00.000Z",
  assignedTo: null,
  dueDateChanges: [{ eventId: "event-1", changedTo: "2026-09-20", reason: "Kundenwunsch", changedAt: "2026-09-17T09:00:00.000Z", changedBy: "Rolf Kreile", aggregateVersion: 2 }],
  labelPrints: [],
  items: [{ id: "item-1", position: 1, name: "Haltewinkel", quantity: 2, material: "Stahl", surface: "Blau verzinken", extraWork: [] }],
  evidence: [],
  frozenAt: null,
  totalAmountCents: null,
  payment: { kind: "available", value: { mode: "vorkasse", invoiceState: "not_issued", status: null, openAmountCents: null, goodsOutAllowed: false, paymentEvent: null, goodsOut: null } },
  catalog: [{ id: "11111111-1111-4111-8111-111111111111", name: "Vernickeln", surface: "Nickel", unit: "Stück", netPriceCents: 1200, vatRateBasisPoints: 1900 }],
};

describe("Orders V1.1 one-surface truth", () => {
  it("M1: meldet am Handy nur die gewählte TEST-Position und sperrt eine bereits bestätigte Meldung", () => {
    const breite = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    const melden = vi.fn();
    const auswahl = vi.fn();
    const teile = ["TEST Winkel", "TEST Ring"].map((name, index) => ({
      ...card.items[0], id: "TEST-m1-" + index, position: index + 1, name, unit: "Stück", finished: false,
    }));
    const testAuftrag = { ...card, station: "galvanik", status: "galvanik", items: teile };
    const rechte = { ...actions, itemStatus: { visible: true, enabled: true, reason: null }, onToggleItemFinished: melden };
    const props = { actions: rechte, onClose: vi.fn(), onOpenCustomer: vi.fn(), onSelectItem: auswahl };
    try {
      const start = render(<OrderCardView {...props} state={{kind:"data",card:testAuftrag}}/>);
      fireEvent.click(screen.getByRole("button", {name:"Position auswählen"}));
      fireEvent.click(screen.getByRole("button", {name:/TEST Ring.*offen/i}));
      expect(auswahl).toHaveBeenCalledWith(teile[1].id);
      fireEvent.click(screen.getByRole("button", {name:/fertig melden/i}));
      expect(melden).toHaveBeenCalledExactlyOnceWith(teile[1].id, true);
      start.unmount();
      const bestaetigt = {...testAuftrag,version:testAuftrag.version + 1,items:[teile[0],{...teile[1],finished:true}]};
      render(<OrderCardView {...props} initialItemId={teile[1].id} state={{kind:"data",card:bestaetigt}}/>);
      expect(screen.queryByRole("button",{name:/fertig melden/i})).toBeNull();
      fireEvent.click(screen.getByRole("button",{name:"Offene Position wählen"}));
      expect(melden).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button",{name:/TEST Winkel.*offen/i}));
      expect(screen.getByRole("button",{name:/fertig melden/i})).toBeEnabled();
      expect(screen.getByText("Galvanik")).toBeVisible();
    } finally { Object.defineProperty(window, "innerWidth", { configurable: true, value: breite }); }
  });
  it("zeigt am Handy den KV-Verbrauch mit Entwurf und ersetzt die vorhandene Tätigkeitszeile genau einmal", () => {
    const breite=window.innerWidth;
    Object.defineProperty(window,"innerWidth",{configurable:true,value:390});
    const buchen=vi.fn();
    try {
      render(<OrderCardView state={{kind:"data",card:{...card,station:"galvanik"}}} actions={actions}
        onClose={vi.fn()} onOpenCustomer={vi.fn()} onSelectItem={vi.fn()} onSaveExtraWork={buchen}
        templateTools={{identity:{customerName:card.customerName,orderNumber:card.orderNumber,title:card.title},imageCount:0,workTime:null,
          quote:{id:"kv",number:"TEST-KV",totalNetCents:25000},extraWork:{hourlyRateCents:12000,totalCents:2000,marginCents:2500,stopCents:3000,stepMinutes:5,maxMinutes:120,
            items:[{id:card.items[0].id,name:"TEST Teil",lines:[{lineId:"linie",catalogPositionId:"abdecken",minutes:5,lineVersion:1,amountCents:1000}]}],
            catalog:[{id:"abdecken",name:"Abdecken",standardMinutes:5}]}}}/>);
      fireEvent.click(screen.getByRole("button",{name:"Mehrarbeit"}));
      const blatt=within(screen.getByRole("dialog",{name:"Mehrarbeit"}));
      expect(blatt.getByText(/20\s*€ gebucht/)).toBeVisible();
      fireEvent.click(blatt.getByRole("button",{name:/Abdecken/}));
      expect(blatt.getByText(/30\s*€ mit Entwurf/)).toBeVisible();
      expect(blatt.getByText("Stoppgrenze erreicht")).toBeVisible();
      expect(buchen).not.toHaveBeenCalled();
    } finally {Object.defineProperty(window,"innerWidth",{configurable:true,value:breite});}
  });
  it("bindet die Ausschussregler an die gespeicherte Position und meldet erst mit Grund", async () => {
    const reportScrap = vi.fn().mockResolvedValue({ ok: true });
    const item = { ...card.items[0], unit: "stueck" };
    render(<OrderCardView state={{ kind: "data", card: { ...card, items: [item], scrapReports: [] } }}
      actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()} reportScrap={reportScrap}/>);

    fireEvent.click(screen.getByRole("button", { name: "Ausschuss für Haltewinkel melden" }));
    const reduzieren = screen.getByRole("button", { name: "Haltewinkel: Ausschuss verringern" });
    const erhoehen = screen.getByRole("button", { name: "Haltewinkel: Ausschuss erhöhen" });
    const menge = screen.getByRole("spinbutton", { name: "Haltewinkel: Ausschuss einstellen" });
    expect(reduzieren).toBeDisabled();
    fireEvent.click(erhoehen);
    fireEvent.click(erhoehen);
    expect(menge).toHaveValue(2);
    expect(erhoehen).toBeDisabled();
    fireEvent.click(reduzieren);
    const buchen = screen.getByRole("button", { name: "Ausschuss melden" });
    expect(buchen).toBeDisabled();
    expect(reportScrap).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Grund"), { target: { value: "TEST Oberflächenfehler" } });
    fireEvent.click(buchen);
    await waitFor(() => expect(reportScrap).toHaveBeenCalledExactlyOnceWith(item.id, 1, 2, "TEST Oberflächenfehler"));
  });

  it("bucht an der Ost-Karte nur offene Stücke mit einem gemeinsamen Positionsaufruf", async () => {
    const item = { ...card.items[0], quantity: 4, unit: "stueck" };
    const onReportPosition = vi.fn().mockResolvedValue(true);
    const onToggleItemFinished = vi.fn();
    render(<OrderCardView state={{ kind: "data", card: {
      ...card, station: "galvanik", items: [item], scrapReports: [{ itemId: item.id, quantity: 1, total: 4 }],
      teilmeldungsstaende: [{ itemId: item.id, gesamt: 4, gut: 1, offen: 2, rueckgabe: 0 }],
    } }} actions={{
      ...actions, itemStatus: { visible: true, enabled: true, reason: null }, onReportPosition, onToggleItemFinished,
    }} onClose={vi.fn()} onOpenCustomer={vi.fn()}/>);

    expect(screen.getByText("4 Stück · 2 schon gemeldet")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: `${item.name}: Gutmenge erhöhen` }));
    fireEvent.click(screen.getByRole("button", { name: `${item.name}: Nacharbeit erhöhen` }));
    expect(screen.getByRole("button", { name: `${item.name}: Gutmenge erhöhen` })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "1 gut, 1 in Nacharbeit melden" }));
    await waitFor(() => expect(onReportPosition).toHaveBeenCalledExactlyOnceWith(
      item.id, { gut: 1, nacharbeit: 1, ausschuss: 0, rueckgabe: 0, gesamtStueckzahl: 4 },
    ));
    expect(onToggleItemFinished).not.toHaveBeenCalled();
  });

  it("hält am Handy alle Auftragsaktionen über das vorhandene Mehr-Menü erreichbar", () => {
    const width = window.innerWidth;
    const photo = vi.fn();
    const enabled = { visible: true, enabled: true, reason: null };
    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 375 });
      render(<OrderCardView state={{ kind: "data", card }} onClose={vi.fn()} onOpenCustomer={vi.fn()}
        actions={{ ...actions, handoff: enabled, freeze: enabled, photo: enabled, onOpenPhoto: photo }} />);
      const dock = screen.getByRole("button", { name: "Mehr" });
      fireEvent.click(dock);
      const more = within(screen.getByRole("dialog", { name: "Mehr zum Auftrag" }));
      fireEvent.click(more.getByRole("button", { name: "Foto +" }));
      expect(photo).toHaveBeenCalledOnce();
      expect(screen.queryByRole("dialog", { name: "Mehr zum Auftrag" })).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it.each(["invoice", "payment"] as const)("holds %s while the order is from the device and keeps customer navigation active", (action) => {
    const openCustomer = vi.fn();
    const props = {
      state: { kind: "data" as const, card },
      actions: { ...actions, [action]: { visible: true, enabled: true, reason: null } },
      onClose: vi.fn(),
      onOpenCustomer: openCustomer,
    };
    const name = action === "invoice" ? "Rechnung" : "Zahlung";
    const view = render(<OrderCardView {...props} standVom="2026-11-30T16:00:00Z" />);
    for (const button of screen.getAllByRole("button", { name })) {
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute("aria-busy", "true");
    }
    fireEvent.click(screen.getByRole("button", { name: /Kundenakte/ }));
    expect(openCustomer).toHaveBeenCalledExactlyOnceWith(card.customerId);
    view.rerender(<OrderCardView {...props} />);
    for (const button of screen.getAllByRole("button", { name })) {
      expect(button).toBeEnabled();
      expect(button).not.toHaveAttribute("aria-busy");
    }
  });
  it("focuses the scanned position when the order finishes loading", () => {
    const props = { actions, onClose: vi.fn(), onOpenCustomer: vi.fn(), initialItemId: "item-2" };
    const view = render(<OrderCardView {...props} state={{kind:"loading"}}/>);
    expect(screen.getByRole("status")).toHaveTextContent("Auftragskarte wird geladen.");
    expect(screen.queryByRole("dialog", { name: "Auftragskarte" })).not.toBeInTheDocument();
    const items = [...card.items, {...card.items[0], id:"item-2", position:2, name:"TEST QR-Position"}];
    view.rerender(<OrderCardView {...props} state={{kind:"data", card:{...card,items}}}/>);
    expect(screen.getByText("TEST QR-Position").closest(".kr-teil")).toHaveFocus();
  });

  it("keeps the selected position visible while the order details load", () => {
    const props = { actions, onClose: vi.fn(), onOpenCustomer: vi.fn(), initialItemId: card.items[0]!.id };
    const view = render(<OrderCardView {...props} state={{ kind: "data", card: { ...card, payment: { kind: "loading" } } }} />);
    expect(screen.getByRole("dialog", { name: "Auftragskarte " + card.orderNumber })).toBeVisible();
    expect(screen.getByText("Haltewinkel")).toBeVisible();
    expect(screen.getByRole("tab", { name: "Positionen" })).toHaveAttribute("aria-selected", "true");
    view.rerender(<OrderCardView {...props} state={{ kind: "data", card }} />);
    expect(screen.getByText("Haltewinkel")).toBeVisible();
    expect(screen.getByRole("tab", { name: "Positionen" })).toHaveAttribute("aria-selected", "true");
  });

  it("shows the secured intake photo only on its linked part", () => {
    const items = [card.items[0], { ...card.items[0], id: "item-2", position: 2, name: "TEST zweites Teil" }];
    render(<OrderCardView state={{kind:"data",card:{...card,items,intakePhotoParts:["item-1"]}}}
      actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", {name:"Positionen"}));
    const first = screen.getByText("Haltewinkel").closest(".kr-teil");
    const second = screen.getByText("TEST zweites Teil").closest(".kr-teil");
    expect(first?.querySelector(".kr-bild svg")).toBeInTheDocument();
    expect(first?.querySelector(".kr-bild")).not.toHaveClass("kr-bild--leer");
    expect(second?.querySelector(".kr-bild")).toHaveClass("kr-bild--leer");
  });
  it('TEST PL09:37 existing position editor opens after loading, uniquely prefills from the central alias, and preserves stored line values',()=>{
    const save=vi.fn(),ports={...actions,content:{visible:true,enabled:true,reason:null},onSaveContent:save};
    const raw='TEST chrom Spezial';
    const source={...card,items:[{...card.items[0],surface:raw,surfaceAssignmentRequired:raw,catalogServiceId:null,unit:'Stück',unitPriceCents:10000,vatRateBasisPoints:1900 as const}]};
    const view=render(<OrderCardView initialSurfaceAssignmentOpen state={{kind:'loading'}} actions={ports} onClose={vi.fn()} onOpenCustomer={vi.fn()}/>);
    expect(screen.queryByRole('dialog',{name:'Teil bearbeiten'})).not.toBeInTheDocument();
    view.rerender(<OrderCardView initialSurfaceAssignmentOpen state={{kind:'data',card:source}} actions={ports} onClose={vi.fn()} onOpenCustomer={vi.fn()}/>);
    expect(screen.getByLabelText('Oberfläche')).toHaveValue('Verchromen');
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Teil speichern'}));
    expect(save).toHaveBeenCalledExactlyOnceWith({note:card.note,items:[expect.objectContaining({id:'item-1',surface:'Verchromen',quantity:2,material:'Stahl',unit:'Stück',unitPriceCents:10000,vatRateBasisPoints:1900})]});
    expect(screen.queryByLabelText('Oberfläche')).not.toBeInTheDocument();
  });
  it('TEST PL09:37 absent or ambiguous matching never chooses an arbitrary surface; missing edit rights never open the editor',()=>{
    const raw='TEST chrom verzinken',source={...card,items:[{...card.items[0],surface:raw,surfaceAssignmentRequired:raw}]};
    const ports={...actions,content:{visible:true,enabled:true,reason:null},onSaveContent:vi.fn()};
    const view=render(<OrderCardView initialSurfaceAssignmentOpen state={{kind:'data',card:source}} actions={ports} onClose={vi.fn()} onOpenCustomer={vi.fn()}/>);
    expect(screen.getByLabelText('Oberfläche')).toHaveValue('');
    expect(screen.queryByRole('option',{name:raw})).not.toBeInTheDocument();
    view.rerender(<OrderCardView initialSurfaceAssignmentOpen state={{kind:'data',card:source}} actions={{...ports,content:{visible:true,enabled:false,reason:'TEST kein Auftragsrecht'}}} onClose={vi.fn()} onOpenCustomer={vi.fn()}/>);
    expect(screen.queryByLabelText('Oberfläche')).not.toBeInTheDocument();
    expect(ports.onSaveContent).not.toHaveBeenCalled();
  });
  it('PL01:02 renders the catalogued invoice queue status without a second send button',()=>{
    const text=INVOICE_DELIVERY_COPY.queued(card.customerName);
    const view=render(<OrderCardView actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{kind:'data',card:{...card,invoiceMailWaiting:text}}}/>);
    expect(screen.getByText(text)).toHaveAttribute('role','status');
    expect(screen.queryByRole('button',{name:text})).not.toBeInTheDocument();
    view.rerender(<OrderCardView actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{kind:'data',card}}/>);
    expect(screen.queryByText(text)).not.toBeInTheDocument();
  });
  it('S54o A15:27 asks before reopening and cancel has no correction effect',()=>{
    const confirm=vi.fn(),cancel=vi.fn();
    const view=render(<InvoiceSourceCorrectionDialog orderNumber="A-2026-0042" busy={false} error={null} onCancel={cancel} onConfirm={confirm}/>);
    expect(screen.getByText('Auftrag A-2026-0042 wird wieder geöffnet. Danach Feld korrigieren und erneut fertig melden.')).toBeInTheDocument();expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Abbrechen'}));expect(cancel).toHaveBeenCalledOnce();expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Auftrag A-2026-0042 zur Korrektur wieder öffnen'}));expect(confirm).toHaveBeenCalledOnce();
    view.rerender(<InvoiceSourceCorrectionDialog orderNumber="A-2026-0042" busy error={null} onCancel={cancel} onConfirm={confirm}/>);
    expect(screen.getByRole('button',{name:'Auftrag A-2026-0042 zur Korrektur wieder öffnen'})).toBeDisabled();expect(screen.getByRole('button',{name:'Abbrechen'})).toBeDisabled();
  });
  it('S54o source feedback invokes the existing settings correction port and preserves the actual refusal',()=>{
    const correct=vi.fn();
    render(<OrderCardView actions={{...actions,onCorrectInvoiceSource:correct,feedback:{kind:'error',message:'TEST no invoice original created',correction:{label:'TEST correct issuer field',href:'/settings?returnTo=%2Forders%2Forder-1#company-taxNumber'}}}} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{kind:'data',card}}/>);
    expect(screen.getByText('TEST no invoice original created')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'TEST correct issuer field'}));expect(correct).toHaveBeenCalledOnce();
  });
  it('S54o C12 keeps the real original PDF control and places the approved paper notice beside it',()=>{
    const openInvoice = vi.fn();
    render(<OrderCardView actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()} onOpenInvoice={openInvoice} state={{kind:'data',card:{...card,payment:{kind:'available',value:{mode:'rechnung',invoiceState:'issued',invoiceId:'TEST-hybrid-original',invoiceNumber:'R-2026-0001',status:'offen',openAmountCents:11900,goodsOutAllowed:false,paymentEvent:null,goodsOut:null}}}}}/>);
    expect(screen.getByText('Ausdruck ist für Firmenkunden keine gültige Rechnung · per Mail senden')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Rechnungs-PDF öffnen'}));
    expect(openInvoice).toHaveBeenCalledExactlyOnceWith('TEST-hybrid-original');
  });
  it('opens the original PDF and shows the paper notice in the device state', () => {
    const openInvoice = vi.fn();
    render(<OrderCardView
      actions={actions}
      onClose={vi.fn()}
      onOpenCustomer={vi.fn()}
      onOpenInvoice={openInvoice}
      state={{ kind: 'data', card }}
      standVom="2026-11-30T16:00:00Z"
      deviceInvoiceId="TEST-hybrid-original"
    />);
    expect(screen.getByText('Ausdruck ist für Firmenkunden keine gültige Rechnung · per Mail senden')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Rechnungs-PDF öffnen' }));
    expect(openInvoice).toHaveBeenCalledExactlyOnceWith('TEST-hybrid-original');
  });
  it('S09 a login-bound handover notice opens its real task without offering a fictitious original mail',()=>{
    render(<OrderCardView actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{kind:'data',card:{...card,station:'fertig',handoverMode:'pickup',handoverNotice:{message:'TEST Manueller Übergabebeleg',taskId:'TEST-task',taskState:'offen',originalItemId:null}}}}/>);
    const panel=document.querySelector('[data-spec-id="auftrag.uebergabe"]')!;
    expect(within(panel as HTMLElement).queryByRole('button',{name:/Original/i})).not.toBeInTheDocument();
    expect(within(panel as HTMLElement).getByRole('button',{name:/Aufgabe/i})).toBeEnabled();
  });
  it('AF19 shows the stored handover and real callback/original in the card and outgoing check',()=>{
    const dispatch=vi.fn((event:Event)=>event.preventDefault());
    window.addEventListener('kreile:oeffne',dispatch);
    try{
      render(<OrderCardView actions={{...actions,goodsOut:{visible:true,enabled:true,reason:null}}} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{kind:'data',card:{...card,station:'fertig',handoverMode:'shipping',shippingService:'TEST Versanddienst',handoverNotice:{message:'TEST Bitte ruf den Kunden an.',taskId:'TEST-task',taskState:'offen',originalItemId:'TEST-mail'}}}}/>);
      const panel=document.querySelector('[data-spec-id="auftrag.uebergabe"]')!;
      expect(panel).toHaveTextContent('TEST Versanddienst');
      expect(panel).toHaveTextContent('TEST Bitte ruf den Kunden an.');
      fireEvent.click(within(panel as HTMLElement).getByRole('button',{name:/Original/i}));
      expect(dispatch.mock.calls.at(-1)?.[0]).toMatchObject({detail:{ziel:'mailein',arg:'TEST-mail'}});
      fireEvent.click(within(panel as HTMLElement).getByRole('button',{name:/Aufgabe/i}));
      expect(dispatch.mock.calls.at(-1)?.[0]).toMatchObject({detail:{ziel:'aufgabe',arg:'TEST-task'}});
      fireEvent.click(screen.getAllByRole('button',{name:'Ware raus'}).at(-1)!);
      const outgoing=document.querySelector('[data-spec-id="rauspruefen"]')!;
      expect(outgoing).toHaveTextContent('TEST Versanddienst');
      expect(outgoing).toHaveTextContent('TEST Bitte ruf den Kunden an.');
    }finally{window.removeEventListener('kreile:oeffne',dispatch);}
  });
  it('R53 opens exactly one existing photo panel and protects an unfinished upload from closing',async()=>{
    vi.stubGlobal('matchMedia',()=>({matches:true}));
    try {
    const onClose=vi.fn();
    const panel=(busy:boolean)=><section aria-label="TEST Upload" data-domain-uploading={busy?'true':undefined}><input type="file" aria-label="TEST Foto"/></section>;
    const view=render(<OrderCardView state={{kind:'data',card}} actions={actions} photoPanel={panel(true)} initialPhotosOpen onOpenCustomer={vi.fn()} onClose={onClose}/>);
    const dialog=screen.getByRole('dialog',{name:'Fotos & Dokumente'});
    expect(screen.getAllByLabelText('TEST Foto')).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('button',{name:'Schließen'}));
    expect(screen.getByRole('dialog',{name:'Fotos & Dokumente'})).toBeInTheDocument();
    view.rerender(<OrderCardView state={{kind:'data',card}} actions={actions} photoPanel={panel(false)} initialPhotosOpen onOpenCustomer={vi.fn()} onClose={onClose}/>);
    fireEvent.click(within(dialog).getByRole('button',{name:'Schließen'}));
    await waitFor(()=>expect(screen.queryByRole('dialog',{name:'Fotos & Dokumente'})).not.toBeInTheDocument());
    expect(screen.getAllByLabelText('TEST Foto')).toHaveLength(1);expect(onClose).not.toHaveBeenCalled();
    }finally{vi.unstubAllGlobals();}
  });
  it("shows each stored unit and makes a missing unit visible", () => {
    const items = [
      { ...card.items[0], id: "synthetic-kg", name: "SYNTHETISCH Gewicht", quantity: 2.5, unit: "kg" },
      { ...card.items[0], id: "synthetic-missing", position: 2, name: "SYNTHETISCH ohne Einheit", unit: null },
    ];
    render(<OrderCardView actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{ kind: "data", card: { ...card, items } }} />);
    expect(screen.getByText(/2\.5 kg/)).toBeInTheDocument();
    expect(screen.getByText(/Einheit fehlt/)).toBeInTheDocument();
    expect(screen.queryByText(/2\.5 Stück/)).not.toBeInTheDocument();
  });
  it("renders the complete V1.1 card and customer cross-link", () => {
    const openCustomer = vi.fn();
    render(<OrderCardView actions={actions} onClose={vi.fn()} onOpenCustomer={openCustomer} state={{ kind: "data", card }} />);
    expect(document.querySelector('[data-spec-id="auftrag"]')).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Auftragskarte A-2026-0042" })).toHaveTextContent("A-2026-0042");
    expect(screen.getByRole("heading",{name:"Teile fertig melden"})).toBeVisible();
    expect(screen.getByText("Ware da").closest("li")).toHaveAttribute("data-complete");
    fireEvent.click(screen.getByRole("tab",{name:"Positionen"}));
    expect(screen.getByText("Teile")).toBeVisible();
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Positionen");
    expect(screen.queryByRole("heading",{name:"Teile fertig melden"})).not.toBeInTheDocument();
    expect(screen.getByText("Galvanik")).toBeInTheDocument();
    expect(screen.getByText(/Vorkasse · Rechnung noch nicht ausgestellt/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Muster GmbH/ }));
    expect(openCustomer).toHaveBeenCalledWith("customer-1");
  });

  it("hält bei bezahlter Vorkasse die Werkstattstation und den überfälligen Termin getrennt erkennbar", () => {
    if (card.payment.kind !== "available") throw new Error("Testauftrag braucht einen Zahlungsstand");
    const terminAnzeige = { risk: "red", statusText: "Kritisch / Überfällig", dueLabel: "Termin", dueValue: "Überfällig seit 2 Arbeitstagen" } as const;
    render(<OrderCardView state={{ kind: "data", card: { ...card, station: "galvanik", terminAnzeige,
      payment: { kind: "available", value: { ...card.payment.value, status: "bezahlt" } } } }}
      actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()}/>);
    expect(screen.getByText("Galvanik").closest("li")).toHaveAttribute("aria-current", "step");
    expect(screen.getByText("Teile fertig").closest("li")).not.toHaveAttribute("data-complete");
    expect(screen.getByText("Vorkasse", { selector: "li *" }).closest("li")).toHaveAttribute("data-complete");
    expect(screen.getByText(terminAnzeige.dueValue).closest("[data-ton]")).toHaveAttribute("data-ton", "sperre");
    expect(screen.getByText(/Liefertermin ·/)).toHaveAttribute("data-ton", "sperre");
  });

  it("keeps implementation details out of the visible empty card copy", () => {
    render(<OrderCardView actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{ kind: "data", card: { ...card, items: [], evidence: [] } }} />);
    expect(screen.getByText("Für diesen Auftrag sind noch keine Positionen erfasst.")).toBeInTheDocument();
    expect(screen.getByText("Noch keine Dokumente oder Fotos vorhanden.")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Auftragskarte A-2026-0042" })).not.toHaveTextContent(/Readback|kanonisch|tenantgebunden/i);
  });

  it("translates legacy evidence codes into workshop language", () => {
    render(<OrderCardView actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{
      kind: "data",
      card: {
        ...card,
        evidence: [{
          key: "legacy-scan-upload:c1a-legacy-scan",
          source: "LEGACY_SCAN_UPLOAD",
          state: "LEGACY_RECORDED",
          recordedAt: "2026-10-29T16:00:00.000Z",
          itemIds: [],
        }],
      },
    }} />);
    const orderCard = screen.getByRole("dialog", { name: "Auftragskarte A-2026-0042" });
    expect(orderCard).toHaveTextContent("Übernommener Scan · Original erfasst");
    expect(orderCard).not.toHaveTextContent("LEGACY_SCAN_UPLOAD");
    expect(orderCard).not.toHaveTextContent("LEGACY_RECORDED");
  });

  it("requires a reason and exposes the persisted due-date history", () => {
    const onChangeDueDate = vi.fn();
    render(<OrderCardView actions={{ ...actions, onChangeDueDate }} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{ kind: "data", card }} />);
    fireEvent.click(screen.getByRole("tab",{name:"Verlauf"}));
    expect(screen.getByText(/Kundenwunsch/)).toHaveTextContent("Rolf Kreile");
    fireEvent.click(screen.getByRole("button", { name: "Termin ändern" }));
    const reason = screen.getByLabelText("Grund der Änderung");
    expect(reason).toBeRequired();
    expect(reason).toHaveAttribute("minLength", "3");
    fireEvent.change(screen.getByLabelText("Neuer Liefertermin"), { target: { value: "2026-09-24" } });
    fireEvent.change(reason, { target: { value: "Material verspätet" } });
    fireEvent.submit(screen.getByRole("button", { name: "Termin mit Grund speichern" }).closest("form")!);
    expect(onChangeDueDate).toHaveBeenCalledWith("2026-09-24", "Material verspätet");
  });

  it("offers the persisted label reprint through the correct device action and history", () => {
    const onPrintLabel = vi.fn();
    render(<OrderCardView actions={{
      ...actions,
      label: { visible: true, enabled: true, reason: null },
      onPrintLabel,
    }} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{
      kind: "data",
      card: {
        ...card,
        labelPrints: [{ eventId: "label-event-1", occurredAt: "2026-09-18T09:30:00.000Z" }],
      },
    }} />);

    fireEvent.click(screen.getByRole("button", { name: "Laufzettel drucken" }));
    expect(onPrintLabel).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("tab",{name:"Verlauf"}));
    expect(screen.getByText("Laufzettel gedruckt")).toBeInTheDocument();
  });

  it("requires an explicit payment method before confirming money received", async () => {
    const onConfirmPayment = vi.fn().mockResolvedValue(true);
    render(<OrderCardView actions={{ ...actions, payment: { visible: true, enabled: true, reason: null }, onConfirmPayment }} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{ kind: "data", card }} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Zahlung" })[0]);
    expect(screen.getByRole("dialog", { name: "Zahlung bestätigen" })).toBeInTheDocument();
    expect(onConfirmPayment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Bar" }));
    fireEvent.click(screen.getByRole("button", { name: "Zahlung bestätigen" }));
    await waitFor(() => expect(onConfirmPayment).toHaveBeenCalledWith("bar"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Zahlung bestätigen" })).not.toBeInTheDocument());
  });

  it("keeps a failed payment in the dialog and shows an event-backed payment in history", async () => {
    const onConfirmPayment = vi.fn().mockResolvedValue(false);
    const paidCard = {
      ...card,
      payment: {
        kind: "available",
        value: {
          mode: "vorkasse",
          invoiceState: "issued",
          invoiceId: "invoice-1",
          invoiceNumber: "R-2026-0042",
          status: "bezahlt",
          openAmountCents: 0,
          goodsOutAllowed: true,
          paymentEvent: {
            eventId: "payment-event-1",
            actorId: "actor-1",
            occurredAt: "2026-09-18T09:30:00.000Z",
            method: "bar",
          },
          goodsOut: null,
        },
      },
    } satisfies OrderCardModel;
    const awaitingPayment: OrderCardModel = {
      ...paidCard,
      payment: { kind: "available", value: {
        ...paidCard.payment.value, status: "offen", openAmountCents: 10000,
        goodsOutAllowed: false, paymentEvent: null,
      } },
    };
    const view = render(<OrderCardView actions={{ ...actions, payment: { visible: true, enabled: true, reason: null }, feedback: { kind: "error", message: "Zahlung konnte nicht bestätigt werden." }, onConfirmPayment }} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{ kind: "data", card: awaitingPayment }} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Zahlung" })[0]);
    const dialog = screen.getByRole("dialog", { name: "Zahlung bestätigen" });
    expect(dialog).toHaveTextContent("Zahlung konnte nicht bestätigt werden.");
    fireEvent.click(screen.getByRole("button", { name: "Bar" }));
    fireEvent.click(screen.getByRole("button", { name: "Zahlung bestätigen" }));
    await waitFor(() => expect(onConfirmPayment).toHaveBeenCalledWith("bar"));
    expect(screen.getByRole("dialog", { name: "Zahlung bestätigen" })).toBeInTheDocument();

    view.rerender(<OrderCardView actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{ kind: "data", card: paidCard }} />);
    expect(screen.queryByRole("dialog", { name: "Zahlung bestätigen" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab",{name:"Verlauf"}));
    expect(screen.getByText("Zahlung bestätigt · Bar")).toBeVisible();
  });

  it("keeps a shipment bookable when payment and the existing goods-out contract allow it", async () => {
    const onRecordGoodsOut = vi.fn().mockResolvedValue(false);
    const shippingCard: OrderCardModel = {
      ...card,
      station: "fertig",
      handoverMode: "shipping",
      payment: {
        kind: "available",
        value: {
          mode: "vorkasse",
          invoiceState: "issued",
          status: "bezahlt",
          openAmountCents: 0,
          goodsOutAllowed: true,
          paymentEvent: null,
          goodsOut: null,
        },
      },
    };

    render(<OrderCardView actions={{
      ...actions,
      goodsOut: { visible: true, enabled: true, reason: null },
      onRecordGoodsOut,
    }} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{ kind: "data", card: shippingCard }} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Ware raus" }).at(-1)!);
    const ship = screen.getByRole("button", { name: "Versendet" });
    expect(ship).toBeEnabled();
    expect(screen.queryByText("Sendungsnummer fehlt")).toBeNull();
    fireEvent.click(ship);
    await waitFor(() => expect(onRecordGoodsOut).toHaveBeenCalledWith("versand", undefined));
  });

  it("nennt die nächsten Schritte bei fehlender Zahlung und fehlendem Übergabeweg", () => {
    const blocked: OrderCardModel = { ...card, station: "fertig", handoverMode: null };
    render(<OrderCardView actions={{ ...actions, goodsOut: { visible: true, enabled: true, reason: null } }}
      onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{ kind: "data", card: blocked }} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Ware raus" }).at(-1)!);
    const dialog = screen.getByRole("dialog", { name: "Warenausgang" });
    expect(dialog).toHaveTextContent("Buche zuerst die Zahlung am Auftrag, bevor du die Ware übergibst.");
    expect(dialog).toHaveTextContent("Zahlung fehlt");
    expect(dialog).toHaveTextContent("Wähle am Auftrag Abholung oder Versand, bevor du die Ware übergibst.");
  });

  it("shows the confirmed invoice receipt where the invoice was issued", () => {
    render(<OrderCardView actions={{
      ...actions,
      feedback: {
        kind: "success",
        message: "Rechnung R-2026-0042 wurde unveränderlich ausgestellt.",
        receipt: {
          kind: "invoice",
          actorId: "actor-1",
          occurredAt: "2026-09-18T09:30:00.000Z",
          eventId: "invoice-event-1",
          receiptId: "invoice://invoice-1/3",
        },
      },
    }} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{ kind: "data", card }} />);

    const confirmation = screen.getByRole("dialog", { name: "Rechnung ausgestellt" });
    expect(confirmation).toHaveTextContent("Rechnung R-2026-0042 wurde unveränderlich ausgestellt.");
    expect(confirmation).toHaveTextContent("Die Rechnung ist gespeichert und in der Auftragskarte nachgelesen.");
  });

  it("exposes the V1.1 action rail and persists note, item and part-state changes through ports", async () => {
    const onSaveContent = vi.fn();
    const onToggleItemFinished = vi.fn();
    const onOpenStatusMail = vi.fn();
    const onCallCustomer = vi.fn();
    const onOpenPhoto = vi.fn();
    render(<OrderCardView actions={{
      ...actions,
      content: { visible: true, enabled: true, reason: null },
      itemStatus: { visible: true, enabled: true, reason: null },
      contact: { visible: true, enabled: true, reason: null },
      photo: { visible: true, enabled: true, reason: null },
      onSaveContent, onToggleItemFinished, onOpenStatusMail, onCallCustomer, onOpenPhoto,
    }} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{ kind: "data", card: { ...card, customerPhone: "+49 711 123" } }} />);

    fireEvent.click(screen.getByRole("button", { name: "Status-Mail" }));
    fireEvent.click(screen.getByRole("button", { name: "Anrufen" }));
    fireEvent.click(screen.getByRole("button", { name: "Foto +" }));
    expect(onOpenStatusMail).toHaveBeenCalledOnce();
    expect(onCallCustomer).toHaveBeenCalledOnce();
    expect(onOpenPhoto).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("tab",{name:"Positionen"}));
    fireEvent.click(screen.getByRole("button", { name: "Teil bearbeiten" }));
    fireEvent.change(screen.getByLabelText("Menge"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Teil speichern" }));
    expect(onSaveContent).toHaveBeenCalledWith(expect.objectContaining({ items: [expect.objectContaining({ id: "item-1", quantity: 3 })] }));

    fireEvent.click(screen.getByRole("button", { name: "Notiz" }));
    fireEvent.change(screen.getByLabelText("Notiz"), { target: { value: "Neue Auftragsnotiz" } });
    fireEvent.click(screen.getByRole("button", { name: "Notiz speichern" }));
    expect(onSaveContent).toHaveBeenLastCalledWith(expect.objectContaining({ note: "Neue Auftragsnotiz" }));

    fireEvent.click(screen.getByRole("button", { name: "fertig" }));
    expect(onToggleItemFinished).toHaveBeenCalledWith("item-1", true);
  });

  it("öffnet den Fotoweg für die gewählte Position auf der breiten Auftragskarte", async () => {
    const onOpenPhoto = vi.fn();
    const onSelectPhotoPosition = vi.fn();
    const onSavePartPhoto = vi.fn();
    const second = { ...card.items[0], id: "item-2", position: 2, name: "TEST Ring" };
    render(<OrderCardView
      actions={{ ...actions, photo: { visible: true, enabled: true, reason: null }, onOpenPhoto }}
      state={{ kind: "data", card: { ...card, station: "galvanik", items: [...card.items, second] } }}
      onSelectPhotoPosition={onSelectPhotoPosition}
      onSavePartPhoto={onSavePartPhoto}
      onClose={vi.fn()}
      onOpenCustomer={vi.fn()}
    />);

    const positions = screen.getByRole("tab", { name: "Positionen" });
    fireEvent.click(positions);
    const positionPhotos = screen.getAllByRole("button", { name: /^Foto$/ });
    expect(positionPhotos).toHaveLength(2);
    await act(async () => { fireEvent.click(positionPhotos[1]!); });

    const camera = screen.getByRole("dialog", { name: card.orderNumber + " · Pos. 2" });
    expect(within(camera).getByRole("button", { name: "Foto aufnehmen" })).toBeVisible();
    expect(onSelectPhotoPosition).toHaveBeenCalledExactlyOnceWith(second.id);
    expect(onOpenPhoto).not.toHaveBeenCalled();
    const cameraBody = camera.querySelector<HTMLElement>("[data-overlay-body]")!;
    fireEvent.click(within(cameraBody).getByRole("button", { name: /^Zurück$/ }));
    expect(positions).toHaveAttribute("aria-selected", "true");
  });


  it("zeigt die Aufnahme vor der Quittung und sendet denselben Versuch beim Wiederholen", async () => {
    const alteMedien = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    const alteObjektUrl = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const stream = { getTracks: () => [] };
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => stream } });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:kreile-testfoto" });
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const zeichnen = vi.fn();
    const kontext = vi.spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ drawImage: zeichnen } as unknown as CanvasRenderingContext2D);
    const miniatur = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValue("data:image/jpeg;base64,VEVTVA==");
    let originalKodiert: BlobCallback = () => {};
    const kodieren = vi.spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation(callback => { originalKodiert = callback; });
    let quittieren: (result: { code: string }) => void = () => {};
    const speichern = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { quittieren = resolve; }))
      .mockResolvedValueOnce({ code: "OK" });
    try {
      render(<HandyTeilegalerie titel="TEST Position" bilder={[]} speichern={speichern}
        schliessen={vi.fn()} feststand={false} nurKamera/>);
      const ausloeser = screen.getByRole("button", { name: "Foto aufnehmen" });
      await waitFor(() => expect(ausloeser).toBeEnabled());
      const video = screen.getByLabelText("Kamera");
      Object.defineProperties(video, {
        readyState: { value: 2 }, videoWidth: { value: 1080 }, videoHeight: { value: 1920 },
      });
      fireEvent.click(ausloeser);
      expect(await screen.findByRole("button", { name: /Letzte Aufnahme ansehen.*Wird gespeichert/ })).toBeVisible();
      expect(screen.queryByText("1 Foto gespeichert")).toBeNull();
      const sucher = screen.getByRole("dialog", { name: "TEST Position" }).querySelector<HTMLElement>("[data-overlay-body]")!;
      expect(within(sucher).getByRole("button", { name: "Zurück" })).toBeEnabled();
      expect(zeichnen).toHaveBeenNthCalledWith(1, video, 0, 0, 900, 1600);
      expect(zeichnen).toHaveBeenNthCalledWith(2, expect.any(HTMLCanvasElement), 0, 0, 90, 160);
      expect(speichern).not.toHaveBeenCalled();
      await act(async () => originalKodiert(new Blob(["TEST"], { type: "image/jpeg" })));
      expect(speichern).toHaveBeenCalledTimes(1);
      expect(kodieren).toHaveBeenCalledExactlyOnceWith(expect.any(Function), "image/jpeg", 0.8);
      await act(async () => { quittieren({ code: "FAILED" }); });
      expect(screen.getByRole("button", { name: /Letzte Aufnahme ansehen.*Speichern fehlgeschlagen/ })).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Erneut speichern" }));
      expect(await screen.findByText("1 Foto gespeichert")).toBeVisible();
      expect(speichern).toHaveBeenCalledTimes(2);
      expect(speichern.mock.calls[1]).toEqual(speichern.mock.calls[0]);
    } finally {
      play.mockRestore();
      kontext.mockRestore();
      kodieren.mockRestore();
      miniatur.mockRestore();
      if (alteMedien) Object.defineProperty(navigator, "mediaDevices", alteMedien);
      else Reflect.deleteProperty(navigator, "mediaDevices");
      if (alteObjektUrl) Object.defineProperty(URL, "createObjectURL", alteObjektUrl);
      else Reflect.deleteProperty(URL, "createObjectURL");
    }
  });

  it("adds a free-text part with its own surface when no catalog service is selected", () => {
    const onSaveContent = vi.fn();
    render(<OrderCardView actions={{
      ...actions,
      content: { visible: true, enabled: true, reason: null },
      onSaveContent,
    }} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{ kind: "data", card: { ...card, catalog: [] } }} />);

    fireEvent.click(screen.getByRole("tab",{name:"Positionen"}));
    fireEvent.click(screen.getByRole("button", { name: "Teil hinzufügen" }));
    fireEvent.change(screen.getByLabelText("Teil / Bezeichnung"), { target: { value: "TEST Sonderteil" } });
    fireEvent.change(screen.getByLabelText("Oberfläche"), { target: { value: "Vernickeln" } });
    const buttons = screen.getAllByRole("button", { name: "Teil hinzufügen" });
    fireEvent.click(buttons[buttons.length - 1]!);

    expect(onSaveContent).toHaveBeenCalledWith(expect.objectContaining({
      items: expect.arrayContaining([expect.objectContaining({
        catalogServiceId: null,
        name: "TEST Sonderteil",
        surface: "Vernickeln",
        unitPriceCents: null,
      })]),
    }));
  });

  it.each(["denied", "error", "conflict"] as const)("keeps %s fail-closed", (kind) => {
    render(<OrderCardView actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()} state={{ kind, message: "Sicherer Zustand" }} />);
    expect(screen.getByRole(kind === "denied" ? "status" : "alert")).toHaveTextContent("Sicherer Zustand");
    expect(screen.queryByRole("dialog", { name: /Auftragskarte A-/ })).not.toBeInTheDocument();
  });
});

it.each([false, true])("bucht Versand auf Absprache nur ohne offenes Paket direkt (Paket: %s)", async (hasOpenParcel) => {
  const agreement: NonNullable<OrderCardModel["agreement"]> = {
    id: "11111111-1111-4111-8111-111111111111",
    customerId: card.customerId, orderId: card.id, position: 1,
    label: "Rechnung folgt", value: null, type: "ausgabe_ohne_zahlung",
    targetDays: null, money: true, notice: false, validUntil: null,
    reason: "TEST Absprache", version: 1, revokedAt: null, revokedBy: null,
    revokeReason: null, createdAt: card.intakeAt, createdBy: null,
  };
  const read: NonNullable<OrderCardActionPorts["manualShipping"]>["read"] = async () => ({
    code: "OK",
    data: {
      orderId: card.id, orderVersion: card.version,
      fields: {
        name: "TEST Kunde", street: null, houseNumber: null, zipCode: null, city: null,
        country: null, phone: null, email: null, reference: null,
      },
      copyText: "", missing: [], physicallyReady: true, service: null,
      numberHint: null, gaps: [], shipmentGroups: [],
      shipments: hasOpenParcel ? [{
        id: "TEST-P1", sendungId: null, carrier: null, status: "pending",
        updatedAt: card.intakeAt, trackingNumber: null, weightKg: null,
        labelUrl: null, trackingUrl: null,
      }] : [],
    },
  });
  const send = vi.fn();
  const record = vi.fn(async () => true);
  render(<OrderCardView
    state={{ kind: "data", card: { ...card, station: "fertig", status: "fertig", handoverMode: "shipping", agreement } }}
    actions={{ ...actions, goodsOut: { visible: true, enabled: true, reason: null }, onRecordGoodsOut: record, manualShipping: { read, send } }}
    onOpenCustomer={vi.fn()} onClose={vi.fn()}
  />);

  fireEvent.click(screen.getAllByRole("button", { name: "Ware raus" })[0]!);
  const dialog = await screen.findByRole("dialog", { name: "Warenausgang" });
  await within(dialog).findByLabelText("Sendungsnummer");
  const submit = within(dialog).getByRole("button", { name: "Versendet · Rechnung folgt" });
  if (hasOpenParcel) {
    expect(submit).toBeDisabled();
    expect(record).not.toHaveBeenCalled();
  } else {
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(record).toHaveBeenCalledExactlyOnceWith("versand", agreement));
  }
  expect(send).not.toHaveBeenCalled();
});

it("verlangt Sendung und Grund, bevor eine abweichende Nummer zum Versand gebucht wird", async () => {
  const send = vi.fn<NonNullable<OrderCardActionPorts["manualShipping"]>["send"]>()
    .mockResolvedValueOnce({ code: "FORMAT", message: "TEST Nummer weicht ab." })
    .mockResolvedValueOnce({ code: "OK", completed: true });
  const updatedAt = "2026-11-26T10:30:00.000001Z";
  const read: NonNullable<OrderCardActionPorts["manualShipping"]>["read"] = async () => ({
    code: "OK",
    data: {
      orderId: card.id,
      orderVersion: card.version,
      fields: {
        name: "TEST Kunde", street: "TEST Straße", houseNumber: "1", zipCode: "00000", city: "TEST Ort",
        country: "Deutschland", phone: null, email: null, reference: "TEST-K1",
      },
      copyText: "TEST Kunde · TEST-K1",
      missing: [],
      physicallyReady: true,
      service: "TEST Versanddienst",
      numberHint: "TEST Beispiel-12345",
      shipmentGroups: [],
      shipments: ["TEST-P1", "TEST-P2"].map((id) => ({
        id, sendungId: null, carrier: null, status: "pending", updatedAt,
        trackingNumber: null, weightKg: "2", labelUrl: null, trackingUrl: null,
      })),
      gaps: [],
    },
  });
  const order: OrderCardModel = {
    ...card,
    station: "fertig",
    status: "fertig",
    handoverMode: "shipping",
    payment: { kind: "available", value: {
      mode: "vorkasse", invoiceState: "issued", status: "bezahlt",
      openAmountCents: 0, goodsOutAllowed: true, paymentEvent: null, goodsOut: null,
    } },
  };
  const close = vi.fn();
  render(<OrderCardView state={{ kind: "data", card: order }}
    actions={{ ...actions, goodsOut: { visible: true, enabled: true, reason: null }, manualShipping: { read, send } }}
    onOpenCustomer={vi.fn()} onClose={close} />);

  fireEvent.click(screen.getAllByRole("button", { name: "Ware raus" })[0]!);
  const dialog = await screen.findByRole("dialog", { name: "Warenausgang" });
  const select = await within(dialog).findByLabelText("Sendung");
  const submit = within(dialog).getByRole("button", { name: "Versendet" });
  expect(submit).toBeDisabled();
  fireEvent.change(select, { target: { value: "TEST-P2" } });
  fireEvent.change(within(dialog).getByLabelText("Sendungsnummer"), { target: { value: "TEST-Abweichend" } });
  fireEvent.click(submit);

  const reason = await within(dialog).findByLabelText("Grund");
  expect(within(dialog).getByText("TEST Beispiel-12345")).toBeInTheDocument();
  expect(submit).toBeDisabled();
  expect(send).toHaveBeenCalledWith(expect.objectContaining({
    shipmentId: "TEST-P2", expectedUpdatedAt: updatedAt, trackingNumber: "TEST-Abweichend", allowFormatMismatch: false, reason: null,
  }), undefined);
  fireEvent.change(reason, { target: { value: "TEST Nummer vom Etikett" } });
  fireEvent.click(submit);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({
    shipmentId: "TEST-P2", allowFormatMismatch: true, reason: "TEST Nummer vom Etikett",
  }), undefined);
});

it.each([
  { entry: "Mehr", dialog: "Mehr zum Auftrag" },
  { entry: "Ware raus", dialog: "Warenausgang" },
])("öffnet den Lieferschein über $entry", async ({ entry, dialog }) => {
  const onPrintDeliveryNote = vi.fn(async () => {});
  const onRecordGoodsOut = vi.fn(async () => true);
  render(<OrderCardView
    state={{ kind: "data", card: { ...card, station: "fertig", handoverMode: "pickup" } }}
    actions={{
      ...actions,
      goodsOut: { visible: true, enabled: true, reason: null },
      onPrintDeliveryNote,
      onRecordGoodsOut,
    }}
    onOpenCustomer={vi.fn()}
    onClose={vi.fn()}
  />);

  fireEvent.click(screen.getAllByRole("button", { name: entry })[0]!);
  const sheet = await screen.findByRole("dialog", { name: dialog });
  fireEvent.click(within(sheet).getByRole("button", { name: "Lieferschein drucken" }));
  expect(onPrintDeliveryNote).toHaveBeenCalledOnce();
  expect(onRecordGoodsOut).not.toHaveBeenCalled();
});

it('opens complaint recording from the existing More menu for an eligible delivered order',async()=>{
 vi.stubGlobal('matchMedia',()=>({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
 try{
  const record=vi.fn();
  render(<OrderCardView state={{kind:'data',card:{...card,station:'abgeholt',status:'abgeholt'}}} actions={{...actions,onRecordComplaint:record}} onOpenCustomer={vi.fn()} onClose={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:'Mehr'}));
  fireEvent.click(await screen.findByRole('button',{name:'Reklamation'}));
  expect(record).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog',{name:'Mehr'})).not.toBeInTheDocument();
 }finally{vi.unstubAllGlobals();}
});

it('AK renders creator, latest actor and canonical assignee and keeps take errors next to the button',()=>{
 const take=vi.fn(async()=>{}),evidence={eventId:'TEST-event',userId:'TEST-a',name:'TEST Ada',at:'2026-11-08T12:00:00Z',action:'ORDER_INTAKE_CREATED_V1',mailSender:null};
 const actorCard={...card,actors:{currentLoginId:'TEST-b',createdBy:evidence,lastActor:{...evidence,userId:'TEST-b',name:'TEST Bea',action:'ORDER_TASK_ASSIGNED_V1'},responsible:{userId:'TEST-a',name:'TEST Ada',at:evidence.at,source:'assignment' as const},assignmentUnavailable:false}};
 render(<OrderCardView state={{kind:'data',card:actorCard}} actions={{...actions,takeResponsibility:{visible:true,enabled:true,reason:null},onTakeResponsibility:take,feedback:{kind:'error',message:'TEST Zuordnung noch nicht gespeichert',operation:'responsibility'}}} onClose={vi.fn()} onOpenCustomer={vi.fn()}/>);
 const panel=document.querySelector('[data-spec-id="auftrag.akteure"]') as HTMLElement;
 expect(panel).toHaveTextContent('Angelegt von TEST Ada');expect(panel).toHaveTextContent('Zuletzt: TEST Bea');expect(panel).toHaveTextContent('Zuständig: TEST Ada');expect(within(panel).getByRole('alert')).toHaveTextContent('TEST Zuordnung noch nicht gespeichert');
 expect(screen.getAllByText('TEST Zuordnung noch nicht gespeichert')).toHaveLength(1);
 fireEvent.click(within(panel).getByRole('button',{name:'Übernehmen'}));expect(take).toHaveBeenCalledTimes(1);
});

it('SA correction keeps the creator distinct from responsibility and offers taking an unassigned order to the creator',()=>{
 const take=vi.fn(async()=>{}),evidence={eventId:'TEST-created',userId:'TEST-a',name:'TEST Ada',at:'2026-11-08T12:00:00Z',action:'ORDER_INTAKE_CREATED_V1',mailSender:null};
 render(<OrderCardView state={{kind:'data',card:{...card,actors:{currentLoginId:'TEST-a',createdBy:evidence,lastActor:evidence,responsible:null,assignmentUnavailable:false}}}} actions={{...actions,takeResponsibility:{visible:true,enabled:true,reason:null},onTakeResponsibility:take}} onClose={vi.fn()} onOpenCustomer={vi.fn()}/>);const panel=document.querySelector('[data-spec-id="auftrag.akteure"]') as HTMLElement;expect(panel).toHaveTextContent('Angelegt von TEST Ada');expect(panel).toHaveTextContent('Noch niemand zuständig');fireEvent.click(within(panel).getByRole('button',{name:'Übernehmen'}));expect(take).toHaveBeenCalledOnce();
});

it('SA correction maps an unavailable assignment code through the catalog without rendering a server diagnostic',()=>{
 render(<OrderCardView state={{kind:'data',card:{...card,actors:{currentLoginId:'TEST-a',createdBy:null,lastActor:null,responsible:null,assignmentUnavailable:true,assignmentReadError:'UNAVAILABLE'}}}} actions={actions} onClose={vi.fn()} onOpenCustomer={vi.fn()}/>);
 expect(screen.getByText('Zuständigkeit gerade nicht lesbar - lade den Auftrag neu.')).toBeInTheDocument();expect(screen.queryByText('Noch niemand zuständig')).not.toBeInTheDocument();expect(screen.queryByText('UNAVAILABLE')).not.toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'Neu laden'}));expect(actions.onReload).toHaveBeenCalled();
});

it('SA review gives a validation rejection a reload exit beside the responsibility action',()=>{
 const reload=vi.fn();render(<OrderCardView state={{kind:'data',card:{...card,actors:{currentLoginId:'TEST-a',createdBy:null,lastActor:null,responsible:null,assignmentUnavailable:false}}}} actions={{...actions,onReload:reload,feedback:{kind:'error',operation:'responsibility',code:'VALIDATION_ERROR',message:'Der Auftrag hat sich inzwischen geändert. Lade ihn neu und übernimm ihn dann.'}}} onClose={vi.fn()} onOpenCustomer={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:'Neu laden'}));expect(reload).toHaveBeenCalledOnce();
});

it('shows the approved pending completion without a success receipt or blocking unrelated actions',()=>{
 const message='Teil Haltewinkel fertig – wird übertragen, sobald Netz da ist';
 render(<OrderCardView state={{kind:'data',card}} actions={{...actions,feedback:{kind:'pending',message}}} onOpenCustomer={vi.fn()} onClose={vi.fn()}/>);
 expect(screen.getByText(message)).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Termin ändern'})).not.toBeDisabled();
 expect(screen.queryByText('Teil ist fertig.')).not.toBeInTheDocument();
});

it('loads the actual record only after opening the record sheet',async()=>{
 const readRecord=vi.fn(async()=>({code:'OK' as const,data:{heading:'Vorgangsakte',subtitle:'TEST Kunde · TEST Teil',number:'TEST-A-42',summary:'TEST aktueller Grund',references:[{id:'TEST-ref',kind:'kv',title:'TEST Unterlage',detail:'TEST-KV-1',target:{type:'kv',id:'TEST-ref'}}],history:[{id:'TEST-event',at:'2026-12-03T08:00:00Z',actor:'TEST Ada',text:'TEST Ereignis',reason:null}],missingSources:['TEST Fotos sind gerade nicht lesbar']}}));
 render(<OrderCardView state={{kind:'data',card}} actions={actions} onOpenCustomer={vi.fn()} onClose={vi.fn()} readRecord={readRecord}
   templateTools={{identity:{customerName:card.customerName,orderNumber:card.orderNumber,title:card.title},imageCount:0,workTime:null,extraWork:{totalCents:0,hourlyRateCents:null,stepMinutes:null,maxMinutes:null,marginCents:null,stopCents:null,items:[],catalog:[]},quote:null}}/>);
 expect(readRecord).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Vorgangsakte'}));
 expect(await screen.findByText('TEST Unterlage')).toBeInTheDocument();
 expect(screen.getByText(/TEST Ereignis/)).toBeInTheDocument();
 expect(screen.getByText('TEST Fotos sind gerade nicht lesbar')).toBeInTheDocument();
 expect(readRecord).toHaveBeenCalledOnce();
});

it('books work time with the actual station quick choices',async()=>{
 const book=vi.fn(async()=>({ok:true as const}));
 render(<OrderCardView state={{kind:'data',card}} actions={actions} onOpenCustomer={vi.fn()} onClose={vi.fn()} onBookWorkTime={book}
   templateTools={{identity:{customerName:card.customerName,orderNumber:card.orderNumber,title:card.title},imageCount:0,
     workTime:{todayMinutes:15,totalMinutes:75,plannedMinutes:120,stepMinutes:15,quickMinutes:[30,60,120],maxMinutes:480},
     extraWork:{totalCents:0,hourlyRateCents:null,stepMinutes:null,maxMinutes:null,marginCents:null,stopCents:null,items:[],catalog:[]},quote:null}}/>);
 fireEvent.click(screen.getByRole('button',{name:/Arbeitszeit heute/}));
 expect(screen.getByRole('dialog',{name:'Arbeitszeit für heute eintragen'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'2 Std.'}));
 fireEvent.click(screen.getByRole('button',{name:'Arbeitszeit sofort buchen'}));
 await waitFor(()=>expect(book).toHaveBeenCalledExactlyOnceWith(120));
 await waitFor(()=>expect(screen.queryByRole('dialog',{name:'Arbeitszeit für heute eintragen'})).not.toBeInTheDocument());
});

it('books extra work from the actual part and activity catalog',async()=>{
 const save=vi.fn(async()=>({ok:true as const}));
 render(<OrderCardView state={{kind:'data',card}} actions={actions} onOpenCustomer={vi.fn()} onClose={vi.fn()} onSaveExtraWork={save}
   templateTools={{identity:{customerName:card.customerName,orderNumber:card.orderNumber,title:card.title},imageCount:0,workTime:null,
     extraWork:{totalCents:0,hourlyRateCents:7500,stepMinutes:15,maxMinutes:240,marginCents:2400,stopCents:7200,
       items:[{id:'item-1',name:'Haltewinkel',lines:[]}],catalog:[{id:'TEST-polieren',name:'TEST Polieren',standardMinutes:30}]},quote:null}}/>);
 fireEvent.click(screen.getByRole('button',{name:/Mehrarbeit/}));
 expect(screen.getByRole('dialog',{name:'Mehrarbeit'})).toBeInTheDocument();
 expect(screen.getByRole('button',{name:/TEST Polieren/})).toHaveAttribute('aria-pressed','true');
 fireEvent.click(screen.getByRole('button',{name:'Mehrarbeit buchen'}));
 await waitFor(()=>expect(save).toHaveBeenCalledExactlyOnceWith({itemId:'item-1',catalogPositionId:'TEST-polieren',minutes:30}));
});

it('öffnet Material am gespeicherten Mehrarbeitsbeleg und kehrt einmal zur gewählten Tätigkeit zurück',async()=>{
 const open=vi.fn((receiptId?:string)=><p>{receiptId}</p>);
 render(<OrderCardView state={{kind:'data',card}} actions={actions} onOpenCustomer={vi.fn()} onClose={vi.fn()}
   onOpenMaterial materialBookingPanel={open} templateTools={{identity:{customerName:card.customerName,orderNumber:card.orderNumber,title:card.title},imageCount:0,workTime:null,
   extraWork:{totalCents:2500,hourlyRateCents:7500,stepMinutes:15,maxMinutes:240,marginCents:null,stopCents:null,
     items:[{id:'item-1',name:'TEST Teil',lines:[{lineId:'TEST-Zeile',receiptId:'TEST-Beleg',catalogPositionId:'TEST-A',minutes:30,lineVersion:1,amountCents:2500}]}],
     catalog:[{id:'TEST-A',name:'TEST Tätigkeit',standardMinutes:15}]},quote:null}}/>);
 fireEvent.click(screen.getByRole('button',{name:/Mehrarbeit/}));
 const extra=within(screen.getByRole('dialog',{name:'Mehrarbeit'}));
 const duration=extra.getByRole('spinbutton');
 fireEvent.change(duration,{target:{value:'45'}});
 fireEvent.click(extra.getByRole('button',{name:'Zusatzmaterial buchen'}));
 const modal=within(await screen.findByRole('dialog',{name:'Material'}));
 expect(modal.getByText('TEST-Beleg')).toBeVisible();
 expect(open).toHaveBeenCalledWith('TEST-Beleg');
 const back=modal.getAllByRole('button',{name:'Zurück zur Mehrarbeit'});
 expect(back).toHaveLength(1);
 fireEvent.click(back[0]);
 expect(within(await screen.findByRole('dialog',{name:'Mehrarbeit'})).getByRole('spinbutton')).toHaveValue(45);
});

it('offers the existing customer request path when actual extra work exceeds the actual quote margin',()=>{
 const request=vi.fn();
 render(<OrderCardView state={{kind:'data',card}} actions={{...actions,onOpenStatusMail:request}} onOpenCustomer={vi.fn()} onClose={vi.fn()}
   templateTools={{identity:{customerName:card.customerName,orderNumber:card.orderNumber,title:card.title},imageCount:0,workTime:null,
     extraWork:{totalCents:8100,hourlyRateCents:7500,stepMinutes:15,maxMinutes:240,marginCents:6000,stopCents:18000,
       items:[{id:'item-1',name:'Haltewinkel',lines:[]}],catalog:[{id:'TEST-polieren',name:'TEST Polieren',standardMinutes:30}]},quote:null}}/>);
 fireEvent.click(screen.getByRole('button',{name:/Mehrarbeit/}));
 fireEvent.click(screen.getByRole('button',{name:/Mehrarbeit über 81.*Muster GmbH anfragen/}));
 expect(request).toHaveBeenCalledOnce();
 expect(screen.queryByRole('dialog',{name:'Mehrarbeit'})).not.toBeInTheDocument();
});

it("belegt eine telefonische Kundenantwort mit der gewählten Position und derselben Kennung beim Retry", async () => {
  const record = vi.fn()
    .mockResolvedValueOnce({ ok: false, message: "TEST: Bestätigung fehlt" })
    .mockResolvedValueOnce({ ok: true });
  const item = card.items[0];
  const line = { lineId: "test-mehrarbeit", catalogPositionId: "test-polieren", minutes: 45, lineVersion: 3, amountCents: 5625 };
  render(<OrderCardView state={{ kind: "data", card }} actions={actions} onOpenCustomer={vi.fn()} onClose={vi.fn()}
    initialTool="extra-work-approval" onRecordExtraWorkReply={record}
    templateTools={{ identity: { customerName: card.customerName, orderNumber: card.orderNumber, title: card.title },
      imageCount: 0, workTime: null, quote: null, extraWork: {
        totalCents: 5625, hourlyRateCents: 7500, stepMinutes: 15, maxMinutes: 240, marginCents: 2000, stopCents: 5000,
        items: [{ id: item.id, name: item.name, lines: [line] }],
        catalog: [{ id: line.catalogPositionId, name: "TEST Polieren", standardMinutes: 30 }],
      },
    }} />);
  const dialog = within(await screen.findByRole("dialog", { name: "Telefonische Kundenantwort" }));
  const save = dialog.getByRole("button", { name: "Antwort speichern" });
  expect(save).toBeDisabled();
  fireEvent.click(dialog.getByRole("checkbox", { name: /Haltewinkel.*TEST Polieren/ }));
  fireEvent.change(dialog.getByRole("spinbutton", { name: /Freigegebener Nettobetrag/ }), { target: { value: "12.50" } });
  fireEvent.change(dialog.getByRole("textbox", { name: "Antwort festhalten" }), { target: { value: "TEST telefonische Teilfreigabe" } });
  expect(save).toBeEnabled();
  const form = (save as HTMLButtonElement).form!;
  fireEvent.submit(form);
  expect(await dialog.findByRole("alert")).toHaveTextContent("TEST: Bestätigung fehlt");
  expect(record).toHaveBeenCalledExactlyOnceWith({ positions: [{ lineId: line.lineId, lineVersion: 3 }],
    approvedNetAmountCents: 1250, confirmationText: "TEST telefonische Teilfreigabe", clientEventId: expect.any(String) });
  fireEvent.submit(form);
  expect(await dialog.findByRole("status")).toHaveTextContent("Antwort gespeichert.");
  expect(record).toHaveBeenCalledTimes(2);
  expect(record.mock.calls[1]).toEqual(record.mock.calls[0]);
});

it("öffnet die Korrektur im Handyverlauf nur für die ausgewählte Position mit Recht", async () => {
  const ruecknahme = vi.fn().mockResolvedValue(true);
  const teilA = { ...card.items[0], finished: false };
  const teilB = { ...teilA, id: "item-2", position: 2, name: "TEST zweites Teil" };
  const stand: OrderCardModel = {
    ...card, station: "galvanik", status: "galvanik", items: [teilA, teilB],
    teilmeldungsstaende: [{
      itemId: teilA.id, gesamt: 2, offen: 1, gut: 1, rueckgabe: 0,
      meldungen: [{ eventId: "test-teilmeldung", erfasstAm: "2026-12-06T08:00:00Z",
        gut: 1, nacharbeit: 0, ausschuss: 0, rueckgabe: 0 }],
    }],
  };
  const karte = (erlaubt: boolean) => <KrApp geraet="handy"><OrderCardView state={{ kind: "data", card: stand }}
    onClose={vi.fn()} onOpenCustomer={vi.fn()} onSelectItem={vi.fn()}
    actions={{ ...actions, itemStatus: { visible: erlaubt, enabled: erlaubt, reason: null },
      onReversePositionReport: ruecknahme }}/></KrApp>;
  const view = render(karte(false));
  const verlauf = screen.getByText("Verlauf", { selector: "summary" });
  verlauf.parentElement!.setAttribute("open", "");
  fireEvent(verlauf.parentElement!, new Event("toggle"));
  expect(screen.queryByRole("button", { name: "Stand korrigieren" })).not.toBeInTheDocument();

  view.rerender(karte(true));
  fireEvent.click(screen.getByRole("button", { name: "Stand korrigieren" }));
  const dialog = within(screen.getByRole("dialog", { name: "Welche Teilmeldung willst du zurücknehmen?" }));
  const speichern = dialog.getByRole("button", { name: "Teilmeldung zurücknehmen" }) as HTMLButtonElement;
  expect(speichern).toBeDisabled();
  fireEvent.change(dialog.getByRole("textbox", { name: "Grund" }), { target: { value: "TEST Korrektur" } });
  fireEvent.submit(speichern.form!);
  await waitFor(() => expect(ruecknahme).toHaveBeenCalledExactlyOnceWith(
    teilA.id, { meldungId: "test-teilmeldung", grund: "TEST Korrektur" },
  ));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Welche Teilmeldung willst du zurücknehmen?" })).not.toBeInTheDocument());

  fireEvent.click(screen.getByRole("button", { name: "Position auswählen" }));
  fireEvent.click(screen.getByRole("button", { name: /TEST zweites Teil/ }));
  const andererVerlauf = screen.getByText("Verlauf", { selector: "summary" });
  andererVerlauf.parentElement!.setAttribute("open", "");
  fireEvent(andererVerlauf.parentElement!, new Event("toggle"));
  expect(screen.queryByRole("button", { name: "Stand korrigieren" })).not.toBeInTheDocument();
});
