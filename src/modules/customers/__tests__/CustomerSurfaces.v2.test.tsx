import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CustomerCardView,CustomerAgreementDialog,KundeFormular,EMPTY_CUSTOMER_FORM,type CustomerCardModel } from "../public";

const card: CustomerCardModel = {
  id: "customer-1", customerNumber: "K-1042", name: "Erika Muster", companyName: "Muster GmbH", type: "business",
  contactPerson: "Erika Muster", email: "erika@example.invalid", phone: "+49 000", address: "Testweg",houseNumber:"1",firstName:"Erika",lastName:"Muster", zipCode: "70173",
  city: "Stuttgart", country: "DE", invoiceTermsEnabled: false, classification: null, notes: "Rückruf vormittags", tags: [],
  createdAt: "2026-09-15T08:00:00.000Z", updatedAt: "2026-09-16T08:00:00.000Z", orderCount: 1, wareImHausCount: 1,
  invoiceRevenueCents: 17850, invoiceOpenCents: 8925,
  orders: [{ id: "order-1", orderNumber: "A-2026-0042", title: "Geländer", station: "galvanik", status: "angenommen", dueAt: "2026-09-20", version: 1 }],
};

describe("Customer card V2", () => {
  it("sendet nur das geänderte Telefon und wiederholt denselben Inhalt mit derselben Kennung", async () => {
    const save = vi.fn().mockResolvedValue({ok:false,code:"UNAVAILABLE",message:"TEST Verbindungsabbruch"});
    const {container}=render(<CustomerCardView state={{kind:"data",card}} initialEdit onClose={vi.fn()} onOpenOrder={vi.fn()} onSaveCustomer={save}/>);
    const phone=container.querySelector('[data-spec-id="kundebearbeiten.telefon"]')!;
    async function submit(times:number,name="Speichern"){
      fireEvent.click(screen.getByRole("button",{name}));
      const partial=screen.queryByRole("button",{name:"Trotzdem speichern"});
      if(partial)fireEvent.click(partial);
      await waitFor(()=>expect(save).toHaveBeenCalledTimes(times));
      const failure = await screen.findByText(/Ich weiß nicht sicher, ob gespeichert wurde/);
      expect(failure).toHaveTextContent("Nicht gespeichert · Eingaben sind noch da");
    }
    fireEvent.change(phone,{target:{value:"+49 711 5550189"}});
    await submit(1);
    const request={clientEventId:expect.any(String),customerId:card.id,customerType:"business",phone:"+49 711 5550189",expected:{phone:card.phone}};
    expect(save).toHaveBeenNthCalledWith(1,request);
    expect(phone).toHaveValue("+49 711 5550189");
    await submit(2,"Erneut speichern");
    expect(save.mock.calls[1][0]).toEqual(save.mock.calls[0][0]);
    expect(phone).toHaveValue("+49 711 5550189");
    fireEvent.change(phone,{target:{value:"+49 711 5550199"}});
    await submit(3);
    expect(save.mock.calls[2][0].clientEventId).not.toBe(save.mock.calls[1][0].clientEventId);
  });

  it.each([
    {ortBearbeitet:false,konflikttext:/Straße wurde inzwischen geändert/},
    {ortBearbeitet:true,konflikttext:/Straße, Ort wurde inzwischen geändert/},
  ])("behält konfliktfreie Eingaben und kennzeichnet Konflikte beim Nachladen (Ort bearbeitet: $ortBearbeitet)", async ({ortBearbeitet,konflikttext}) => {
    const current={...card,address:"TEST Weg 2",city:"TEST Ort"};
    const response={ok:false as const,message:"TEST alter Stand",conflict:{fields:["street" as const],current}};
    let finish!:(result:typeof response)=>void;
    const save=vi.fn(()=>new Promise<typeof response>(resolve=>{finish=resolve}));
    const {container}=render(<CustomerCardView state={{kind:"data",card}} initialEdit onClose={vi.fn()} onOpenOrder={vi.fn()} onSaveCustomer={save}/>);
    const phone=container.querySelector('[data-spec-id="kundebearbeiten.telefon"]')!;
    const street=container.querySelector('[data-spec-id="kundebearbeiten.strasse"]')!;
    const city=container.querySelector('[data-spec-id="kundebearbeiten.ort"]')!;
    fireEvent.change(phone,{target:{value:"+49 711 5550189"}});
    fireEvent.change(street,{target:{value:"TEST Weg 3"}});
    fireEvent.click(screen.getByRole("button",{name:"Speichern"}));
    const partial=screen.queryByRole("button",{name:"Trotzdem speichern"});
    if(partial)fireEvent.click(partial);
    await waitFor(()=>expect(save).toHaveBeenCalledTimes(1));
    fireEvent.change(phone,{target:{value:"+49 711 5550199"}});
    if(ortBearbeitet)fireEvent.change(city,{target:{value:"TEST Eigener Ort"}});
    await act(async()=>finish(response));
    expect(await screen.findByText(konflikttext)).toBeInTheDocument();
    expect(street).toHaveValue(current.address);
    expect(phone).toHaveValue("+49 711 5550199");
    expect(city).toHaveValue(current.city);
  });

  it.each([false,true])("behält eine während des Speicherns hinzugefügte Absprache (Serverliste geändert: %s)", async (serverChanged) => {
    const current:CustomerCardModel={...card,address:"TEST Weg 2",agreements:serverChanged?[{
      id:"test-agreement-1",customerId:card.id,orderId:null,position:0,label:"TEST Abholung",
      value:"TEST vorher anrufen",type:null,targetDays:null,money:false,notice:false,validUntil:null,
      reason:null,version:1,revokedAt:null,revokedBy:null,revokeReason:null,createdAt:card.createdAt,createdBy:null,
    }]:[]};
    const response={ok:false as const,message:"TEST alter Stand",conflict:{fields:["street" as const],current}};
    let finish!:(result:typeof response)=>void;
    const save=vi.fn().mockImplementationOnce(()=>new Promise<typeof response>(resolve=>{finish=resolve})).mockResolvedValue({ok:true});
    const reload=vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({
      ...current,agreements:current.agreements?.map(agreement=>({...agreement,value:"TEST nachmittags anrufen"})),
    });
    const {container}=render(<CustomerCardView state={{kind:"data",card}} initialEdit onClose={vi.fn()} onOpenOrder={vi.fn()} onSaveCustomer={save} onReloadCustomer={reload}/>);
    const street=container.querySelector('[data-spec-id="kundebearbeiten.strasse"]')!;
    const phone=container.querySelector('[data-spec-id="kundebearbeiten.telefon"]')!;
    fireEvent.change(street,{target:{value:"TEST Weg 3"}});
    fireEvent.change(phone,{target:{value:"+49 711 5550189"}});
    fireEvent.click(screen.getByRole("button",{name:"Speichern"}));
    const partial=screen.queryByRole("button",{name:"Trotzdem speichern"});
    if(partial)fireEvent.click(partial);
    await waitFor(()=>expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0]).not.toHaveProperty("agreements");

    fireEvent.click(screen.getByRole("button",{name:"Absprache hinzufügen"}));
    fireEvent.change(container.querySelector('[data-spec-id="kundebearbeiten.absprache.bezeichnung"]')!,{target:{value:"TEST Verpackung"}});
    fireEvent.change(container.querySelector('[data-spec-id="kundebearbeiten.absprache.wert"]')!,{target:{value:"TEST gepolstert verpacken"}});
    await act(async()=>finish(response));

    expect(street).toHaveValue(current.address);
    expect(screen.getByDisplayValue("TEST gepolstert verpacken")).toBeInTheDocument();
    if(serverChanged){
      expect(screen.getByText(/Wenn du den aktuellen Stand lädst/)).toBeInTheDocument();
      expect(screen.getByRole("button",{name:"Speichern"})).toBeDisabled();
      fireEvent.submit(street.closest("form")!);
      expect(save).toHaveBeenCalledOnce();
      const reloadButton=screen.getByRole("button",{name:"Aktuellen Stand laden"});
      fireEvent.click(reloadButton);
      await screen.findByText("Der aktuelle Stand konnte nicht geladen werden.");
      expect(screen.getByDisplayValue("TEST gepolstert verpacken")).toBeInTheDocument();
      expect(screen.getByRole("button",{name:"Speichern"})).toBeDisabled();
      fireEvent.click(reloadButton);
      await screen.findByDisplayValue("TEST nachmittags anrufen");
      expect(screen.queryByDisplayValue("TEST gepolstert verpacken")).not.toBeInTheDocument();
      expect(phone).toHaveValue("+49 711 5550189");
      fireEvent.click(screen.getByRole("button",{name:"Erneut speichern"}));
      await waitFor(()=>expect(save).toHaveBeenCalledTimes(2));
      expect(save.mock.calls[1][0]).toMatchObject({phone:"+49 711 5550189",expected:{phone:card.phone}});
      expect(save.mock.calls[1][0]).not.toHaveProperty("agreements");
      return;
    }
    fireEvent.click(screen.getByRole("button",{name:"Erneut speichern"}));
    await waitFor(()=>expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][0].agreements).toEqual([expect.objectContaining({bezeichnung:"TEST Verpackung",wert:"TEST gepolstert verpacken"})]);
  });

  it('C15 opens the existing customer editor at the reported original field without replacing any current value',async()=>{
    const save=vi.fn(),current={...card,companyName:'TEST business',address:'TEST Weg \u{1D11E}'};
    const {container}=render(<CustomerCardView state={{kind:'data',card:current}} initialEdit takeover={{invoiceCorrection:{field:'street',codePoint:0x1D11E}}} onClose={vi.fn()} onOpenOrder={vi.fn()} onSaveCustomer={save}/>);
    const street=container.querySelector('[data-spec-id="kundebearbeiten.strasse"]');
    await waitFor(()=>expect(street).toHaveFocus());
    expect(street).toHaveValue(current.address);
    expect(container.querySelector('[data-spec-id="kundebearbeiten.name"]')).toHaveValue(current.companyName);
    expect(save).not.toHaveBeenCalled();
  });
  it('K1 keeps a forbidden agreement draft and names the payment area',async()=>{
    // JSDOM has no scrolling engine; only this browser API is doubled.
    const originalScroll=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'scrollIntoView');
    Object.defineProperty(HTMLElement.prototype,'scrollIntoView',{value:vi.fn(),configurable:true});
    try{
    const save=vi.fn().mockResolvedValue({code:'FORBIDDEN',message:'TEST denied payment command'}),close=vi.fn();
    const {container}=render(<CustomerAgreementDialog target={{customerId:card.id,customerNumber:card.customerNumber??null,customerName:card.name}} onSave={save} onRevoke={vi.fn()} onClose={close}/>);
    fireEvent.change(container.querySelector('[data-spec-id="absprache.typ"]')!,{target:{value:'zahlungsziel'}});
    fireEvent.change(container.querySelector('[data-spec-id="absprache.tage"]')!,{target:{value:'14'}});
    fireEvent.change(container.querySelector('[data-spec-id="absprache.grund"]')!,{target:{value:'TEST Zahlungsabsprache'}});
    fireEvent.click(container.querySelector('[data-spec-id="absprache.speichern"]')!);
    await waitFor(()=>expect(save).toHaveBeenCalledOnce());
    expect(await screen.findByText('Recht Zahlungen & Mahnungen fehlt.')).toBeInTheDocument();
    expect(screen.queryByText('Recht Preise & Rechnungen fehlt.')).not.toBeInTheDocument();
    expect(container.querySelector('[data-spec-id="absprache.tage"]')).toHaveValue(14);
    expect(close).not.toHaveBeenCalled();
    }finally{if(originalScroll)Object.defineProperty(HTMLElement.prototype,'scrollIntoView',originalScroll);else delete (HTMLElement.prototype as {scrollIntoView?:unknown}).scrollIntoView;}
  });
  it.each([false,true])('K2 supplier payment term field follows only payments (%s)',allowed=>{
    const change=vi.fn();
    const {container}=render(<KundeFormular prefix="kundeneu" mode="create" value={{...EMPTY_CUSTOMER_FORM,customerType:'lieferant'}} onChange={change} canManageMoney={allowed} canManageSupplierBank/>);
    const field=container.querySelector('[data-spec-id="kundeneu.zahlungsziel_tage"]');
    expect(Boolean(field)).toBe(allowed);
    if(field){fireEvent.change(field,{target:{value:'14'}});expect(change).toHaveBeenCalledWith(expect.objectContaining({paymentTermDays:'14'}));}
  });
  it.each([false,true])('supplier IBAN follows the real bank capability (%s), without customer payment controls',bank=>{
    const {container}=render(<KundeFormular prefix="kundeneu" mode="create" value={{...EMPTY_CUSTOMER_FORM,customerType:'lieferant'}} onChange={vi.fn()} canManageMoney={false} canManageSupplierBank={bank}/>);
    expect(Boolean(container.querySelector('[data-spec-id="kundeneu.iban"]'))).toBe(bank);
    expect(container.querySelector('[data-spec-id="kundeneu.zahlungsbedingung"]')).toBeNull();
    expect(container.querySelector('[data-spec-id="kundeneu.zahlungsziel_tage"]')).toBeNull();
  });

  it('does not discard an allowed supplier IBAN while payment terms remain omitted',async()=>{
    const save=vi.fn().mockResolvedValue({ok:true});
    const {container}=render(<CustomerCardView state={{kind:'data',card:{...card,type:'lieferant',iban:null}}} onClose={vi.fn()} onOpenOrder={vi.fn()} onSaveCustomer={save} initialEdit canManageMoney={false} canManageSupplierBank/>);
    const input=container.querySelector('[data-spec-id="kundebearbeiten.iban"]');
    expect(input).not.toBeNull();
    fireEvent.change(input!,{target:{value:'DE02120300000000202051'}});
    fireEvent.click(container.querySelector('[data-spec-id="kundebearbeiten.speichern"]')!);
    const partial=screen.queryByRole('button',{name:'Trotzdem speichern'});if(partial)fireEvent.click(partial);
    await waitFor(()=>expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0]).toMatchObject({iban:'DE02120300000000202051',customerType:'lieferant'});
    expect(save.mock.calls[0][0]).not.toHaveProperty('paymentPreference');
    expect(save.mock.calls[0][0]).not.toHaveProperty('paymentTermDays');
  });

  it("renders V2 contact context and opens its real active order", () => {
    const openOrder = vi.fn();
    render(<CustomerCardView state={{ kind: "data", card }} onClose={vi.fn()} onOpenOrder={openOrder} canManageMoney={true} />);
    expect(screen.getByRole("dialog", { name: "Kundenkarte Muster GmbH" })).toHaveTextContent("Muster GmbH");
    fireEvent.click(screen.getByRole("button", { name: "Verlauf" }));
    expect(screen.getByText("Rückruf vormittags")).toBeInTheDocument();
    expect(screen.getByText("178,50 €")).toBeInTheDocument();
    expect(screen.getByText("89,25 €")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /A-2026-0042/ }));
    expect(openOrder).toHaveBeenCalledWith("order-1");
  });

  it("binds the template behavior and payment labels to real customer facts", () => {
    render(<CustomerCardView state={{ kind: "data", card: {
      ...card,
      handoverPreference: "pickup",
      paymentPreference: "vorkasse",
      hints: [{ kind: "agreement", text: "TEST Vor Abholung anrufen", urgent: false }],
      orders: card.orders.map(order => ({ ...order, status: "angenommen" })),
    } }} onClose={vi.fn()} onOpenOrder={vi.fn()} canManageMoney />);
    expect(screen.getByText("Verhaltenshinweis")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Antwortentwurf öffnen" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zahlung & Rechnungen" }));
    expect(screen.getByText("Nur gegen Vorkasse")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Verlauf" }));
    expect(screen.getByText("Auftrag angenommen: Abholung, Vorkasse per Überweisung.")).toBeInTheDocument();
  });

  it("describes an empty customer card without implementation jargon", () => {
    render(
      <CustomerCardView
        state={{
          kind: "data",
          card: { ...card, orders: [], orderCount: 0, wareImHausCount: 0 },
        }}
        onClose={vi.fn()}
        onOpenOrder={vi.fn()}
      />,
    );
    expect(screen.getByText("Keine aktiven Aufträge.")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Kundenkarte Muster GmbH" })).not.toHaveTextContent(/Readback|zurückgelesen|tenantgebunden/i);
  });

  it("shows the two customer actions once in the design-system action grid", () => {
    const newOrder = vi.fn();
    render(<CustomerCardView state={{kind:"data",card:{...card,orders:[],orderCount:0,wareImHausCount:0}}}
      onClose={vi.fn()} onOpenOrder={vi.fn()} onNewOrder={newOrder} onSaveCustomer={vi.fn()} />);
    const order = screen.getByRole("button", {name:"Warenauftrag für Muster GmbH anlegen"});
    const edit = screen.getByRole("button", {name:"Bearbeiten"});
    expect(order).toHaveAttribute("data-spec-id", "kunde.neuer-auftrag");
    expect(edit).toHaveAttribute("data-spec-id", "kunde.bearbeiten");
    expect(order.parentElement).toHaveClass("kr-qa-raster");
    expect(edit.parentElement).toBe(order.parentElement);
    expect(Array.from(order.parentElement!.querySelectorAll("button")).slice(0,2)).toEqual([order,edit]);
    fireEvent.click(order);
    expect(newOrder).toHaveBeenCalledTimes(1);
    fireEvent.click(edit);
    expect(screen.getByRole("combobox", {name:"Land"})).toBeInTheDocument();
  });

  it("keeps navigation available while customer commands await the server read", () => {
    const onClose = vi.fn();
    const onNewOrder = vi.fn();
    const props = {onClose, onOpenOrder:vi.fn(), onNewOrder, onSaveCustomer:vi.fn()};
    const state = {kind:"data" as const, card};
    const {rerender} = render(<CustomerCardView {...props} state={state} standVom="2026-11-30T14:00:00Z" />);
    expect(screen.getByText("Stand 15:00 · holt den neuen Stand")).toHaveAttribute("role", "status");
    const newOrder = screen.getByRole("button", {name:"Warenauftrag für Muster GmbH anlegen"});
    expect(newOrder).toBeDisabled();
    expect(newOrder).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", {name:"Bearbeiten"})).toBeDisabled();
    fireEvent.click(newOrder);
    fireEvent.click(screen.getAllByRole("button", {name:"Schließen"}).at(-1)!);
    expect(onNewOrder).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();

    rerender(<CustomerCardView {...props} state={state} />);
    expect(screen.queryByText("Stand 15:00 · holt den neuen Stand")).not.toBeInTheDocument();
    expect(screen.getByRole("button", {name:"Bearbeiten"})).toBeEnabled();
    fireEvent.click(screen.getByRole("button", {name:"Warenauftrag für Muster GmbH anlegen"}));
    expect(onNewOrder).toHaveBeenCalledOnce();
  });

  it("starts without country or payment defaults and hides invoice terms without approval", () => {
    render(
      <CustomerCardView
        state={{ kind: "data", card: { ...card, country: null, paymentPreference: null, invoiceTermsEnabled: false } }}
        onClose={vi.fn()}
        onOpenOrder={vi.fn()}
        onSaveCustomer={vi.fn()} canManageMoney={true}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Bearbeiten" })[0]);
    expect(screen.getByRole("combobox", { name: "Land" })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Zahlungsbedingung" })).toHaveValue("");
    expect(screen.queryByRole("option", { name: "Rechnung auf Ziel · 14 Tage" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Rechnung 30 Tage" })).not.toBeInTheDocument();
  });

  it("E26 shows an unapproved legacy invoice preference as missing without selecting a replacement", () => {
    const save=vi.fn();
    render(<CustomerCardView state={{kind:"data",card:{...card,paymentPreference:"rechnung",invoiceTermsEnabled:false}}}
      onClose={vi.fn()} onOpenOrder={vi.fn()} onSaveCustomer={save} canManageMoney={true}/>);
    fireEvent.click(screen.getAllByRole("button",{name:"Bearbeiten"})[0]);
    expect(screen.getByRole("combobox",{name:"Zahlungsbedingung"})).toHaveValue("");
    expect(screen.queryByRole("option",{name:/Rechnung auf Ziel/})).not.toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it("offers invoice terms only when the customer is approved for them", () => {
    render(
      <CustomerCardView
        state={{ kind: "data", card: { ...card, paymentPreference: "rechnung", invoiceTermsEnabled: true,invoiceTermDays:14 } }}
        onClose={vi.fn()}
        onOpenOrder={vi.fn()}
        onSaveCustomer={vi.fn()} canManageMoney={true}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Bearbeiten" })[0]);
    expect(screen.getByRole("combobox", { name: "Zahlungsbedingung" })).toHaveValue("rechnung");
    expect(screen.getByRole("option", { name: "Rechnung auf Ziel · 14 Tage" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Rechnung auf Ziel · 30 Tage" })).not.toBeInTheDocument();
  });

  it("edits free-text agreements through the one existing customer save path", async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const { container } = render(
      <CustomerCardView
        state={{ kind: "data", card: {
          ...card,
          paymentPreference: "bar",
          agreements: [{
            id: "agreement-1", customerId: card.id, orderId: null, position: 1,
            label: "Verpackung", value: "Bitte stoßfest verpacken", type: null, targetDays: null,
            money: false, notice: true, validUntil: null, reason: null, version: 1,
            revokedAt: null, revokedBy: null, revokeReason: null, createdAt: "2026-09-16T08:00:00.000Z", createdBy: "Rolf",
          }],
        } }}
        onClose={vi.fn()} onOpenOrder={vi.fn()} onSaveCustomer={save} canManageMoney={true}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Absprachen & Stammdaten" }));
    expect(screen.getByText("Verpackung: Bitte stoßfest verpacken")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Bearbeiten" })[0]);
    expect(screen.getAllByRole("heading", { name: "Absprachen & Eigenheiten" })).toHaveLength(2);
    expect(container.querySelector('[data-spec-id="kundebearbeiten.absprache.wert"]')).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue("Bitte stoßfest verpacken"), { target: { value: "Bitte gepolstert verpacken" } });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    const forceSave = screen.queryByRole("button", { name: "Trotzdem speichern" });
    if (forceSave) fireEvent.click(forceSave);
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      agreements: [expect.objectContaining({ id: "agreement-1", wert: "Bitte gepolstert verpacken", geld: false, hinweis: true })],
    })));
  });

  it("keeps hidden money agreements counted without exposing them", () => {
    render(
      <CustomerCardView
        state={{ kind: "data", card: { ...card, agreements: [], agreementSlotsAvailable: 0 } }}
        onClose={vi.fn()} onOpenOrder={vi.fn()} onSaveCustomer={vi.fn()} canManageMoney={false}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Bearbeiten" })[0]);
    expect(screen.queryByText("Geld (Preis, Zahlung)")).not.toBeInTheDocument();
    expect(screen.getByText("Höchstens 20 Absprachen möglich.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Absprache hinzufügen" })).toBeDisabled();
  });

  it.each(["denied", "not-found", "error", "conflict"] as const)("keeps %s fail-closed", (kind) => {
    render(<CustomerCardView state={{ kind, message: "Sicherer Zustand" }} onClose={vi.fn()} onOpenOrder={vi.fn()} />);
    expect(screen.getByText("Sicherer Zustand")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Kundenkarte Muster GmbH" })).not.toBeInTheDocument();
  });
});
