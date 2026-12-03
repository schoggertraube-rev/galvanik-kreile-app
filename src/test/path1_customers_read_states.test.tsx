import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Customer } from "@/lib/types/customer";
import { CustomersAppAdapter } from "@/app/customers/CustomersAppAdapter";
import { CustomerCardAppAdapter } from "@/app/customers/CustomerCardAppAdapter";
import { installServerReachability } from "@/lib/offline/serverReachability";

const ports = vi.hoisted(() => ({
  getCustomersDb: vi.fn(),
  getCustomerSummary: vi.fn(),
  listOpenQuotes:vi.fn(),
  openCustomer: vi.fn(),
  openQuote: vi.fn(),
  requestGlobalCreate: vi.fn(),
  hasArea: vi.fn(),
  canAction: vi.fn(),offline24h:false,offlineScope:null as string|null,readDevice:vi.fn(),retainDevice:vi.fn(),
}));

vi.mock("@/lib/offline/customersListClient", () => ({ fetchCustomersList: ports.getCustomersDb }));
vi.mock("@/app/actions/customers.actions", () => ({
  getCustomerSummaryAction: ports.getCustomerSummary,
  readCustomerAddressAction: vi.fn(), saveCustomerAgreementAction: vi.fn(),
  revokeCustomerAgreementAction: vi.fn(), updateCustomerAction: vi.fn(),
}));
vi.mock('@/app/actions/quotes.actions',()=>({listOpenQuotesAction:ports.listOpenQuotes}));
vi.mock("next/navigation", () => ({useRouter: () => ({replace: vi.fn()})}));
vi.mock("@/components/attachments/DomainAttachmentPanel", () => ({DomainAttachmentPanel: () => null}));
vi.mock("@/components/communication/CommunicationPanel", () => ({CommunicationPanel: () => null}));
vi.mock("@/app/actions/complaints.actions", () => ({
  getComplaints: vi.fn().mockResolvedValue({code:"OK",complaints:[]}),
}));
vi.mock("@/lib/offline/cacheScopeMarker", () => ({readCacheScopeMarker: () => "b".repeat(64)}));
vi.mock("@/components/layout/GlobalCreateFlow", () => ({ requestGlobalCreate: ports.requestGlobalCreate }));
vi.mock("@/lib/auth/PermissionsContext", () => ({
  usePermissions: () => ({ canAction: ports.canAction, hasArea:ports.hasArea, loading: false,offline24h:ports.offline24h,offlineScope:ports.offlineScope }),
}));
vi.mock('@/lib/offline/devicePortRead',()=>({captureDeviceReadFence:vi.fn().mockResolvedValue(null),readDevicePortResponse:ports.readDevice,retainDevicePortResponse:ports.retainDevice}));
vi.mock("@/lib/overlayStore", () => ({
  useOverlayStore: (selector: (state: { openCustomer: typeof ports.openCustomer;openQuote:typeof ports.openQuote }) => unknown) =>
    selector({ openCustomer: ports.openCustomer,openQuote:ports.openQuote }),
}));

const customer = (overrides: Partial<Customer> = {}): Customer => ({
  id: "2c3f0d18-7903-4b27-8175-348f7e91b7cb",
  customerNumber: "K-2026-0018",
  name: "Kreile Fahrzeugtechnik",
  type: "business",
  city: "Esslingen",
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  ports.listOpenQuotes.mockResolvedValue({code:'OK',quotes:[]});
  ports.canAction.mockReturnValue(false);ports.offline24h=false;ports.offlineScope=null;ports.readDevice.mockResolvedValue({code:'EMPTY'});
  ports.hasArea.mockImplementation(area=>area==="kunden");
});

afterEach(() => {cleanup();vi.restoreAllMocks();});

describe("CustomerCardAppAdapter",()=>{
  const cardData=(name:string)=>({
    ...customer({name}), customerType:"business", companyName:name, city:null, zipCode:null,
    createdAt:"2026-11-30T13:00:00Z", updatedAt:"2026-11-30T13:00:00Z",
    orders:[], tags:[], orderCount:0, wareImHausCount:0, country:null,
  });
  it.each([false,true])("shows only the retained card allowed by the active login (%s)",async(restricted)=>{
    ports.offline24h=true;
    ports.offlineScope="a".repeat(64);
    vi.spyOn(navigator,"onLine","get").mockReturnValue(true);
    const cached=cardData("TEST Kundengerätestand");
    ports.readDevice.mockResolvedValue({code:"OK",value:{
      port:"customer.u2",data:{...cached,...(restricted?{invoiceOpenCents:2500}:{})},
      serverReadAt:"2026-11-30T13:00:00Z",sourceLoginScope:"b".repeat(64),
    }});
    let finishRead: (()=>void)|undefined;
    ports.getCustomerSummary.mockReturnValue(new Promise(resolve=>{
      finishRead=()=>resolve({code:"OK",data:cardData("TEST Kundenserverstand")});
    }));
    render(<CustomerCardAppAdapter customerId={cached.id} />);
    if(restricted){
      await screen.findByText("Kundenkarte wird geladen.");
      expect(screen.queryByText(cached.name)).not.toBeInTheDocument();
    }else{
      expect(await screen.findByText(cached.name)).toBeInTheDocument();
      expect(screen.getByRole("button",{name:"Bearbeiten"})).toBeDisabled();
    }
    finishRead?.();
    expect(await screen.findByText("TEST Kundenserverstand")).toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Bearbeiten"})).toBeEnabled();
  });

  it("holt nach der bestätigten Serververbindung dieselbe Kundenkarte und gibt Bearbeiten erst danach frei",async()=>{
    ports.offline24h=true;
    ports.offlineScope="a".repeat(64);
    const browserOnline=vi.spyOn(navigator,"onLine","get").mockReturnValue(false);
    let confirmHeartbeat: (()=>void)|undefined;
    vi.stubGlobal("fetch",vi.fn(()=>new Promise<Response>(resolve=>{
      confirmHeartbeat=()=>resolve(new Response(null,{status:204}));
    })));
    const stopReachability=installServerReachability();
    const cached=cardData("TEST Kundenkarte vom Gerät");
    ports.readDevice.mockResolvedValue({code:"OK",value:{
      port:"customer.u2",data:cached,serverReadAt:"2026-11-30T13:00:00Z",sourceLoginScope:"b".repeat(64),
    }});
    let finishRead: (()=>void)|undefined;
    ports.getCustomerSummary.mockReturnValue(new Promise(resolve=>{
      finishRead=()=>resolve({code:"OK",data:cardData("TEST Kundenkarte vom Server")});
    }));
    try{
      render(<CustomerCardAppAdapter customerId={cached.id} />);
      expect(await screen.findByText(cached.name)).toBeInTheDocument();
      expect(screen.getByRole("button",{name:"Bearbeiten"})).toBeDisabled();
      expect(ports.getCustomerSummary).not.toHaveBeenCalled();

      browserOnline.mockReturnValue(true);
      fireEvent(window,new Event("online"));
      expect(ports.getCustomerSummary).not.toHaveBeenCalled();
      await act(async()=>{confirmHeartbeat?.();});
      await waitFor(()=>expect(ports.getCustomerSummary).toHaveBeenCalledExactlyOnceWith({customerId:cached.id}));
      fireEvent(window,new Event("online"));
      await act(async()=>{confirmHeartbeat?.();});
      expect(ports.getCustomerSummary).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button",{name:"Bearbeiten"})).toBeDisabled();

      await act(async()=>{finishRead?.();});
      expect(await screen.findByText("TEST Kundenkarte vom Server")).toBeInTheDocument();
      expect(screen.getByRole("button",{name:"Bearbeiten"})).toBeEnabled();
    }finally{
      cleanup();
      stopReachability();
      vi.unstubAllGlobals();
    }
  });
});

describe("CustomersAppAdapter", () => {
  it('bildet Register, Beschriftungen und echten KV-Wechsel der Vorlage ab',async()=>{
    ports.getCustomersDb.mockResolvedValue({ok:true,data:[{...customer(),activeOrderCount:2,activeQuoteCount:1,paymentPreference:'vorkasse'}]});
    ports.listOpenQuotes.mockResolvedValue({code:'OK',quotes:[
      {quoteId:'quote-1',quoteNumber:'K-TEST-1',customerDisplayName:'TEST Kunde',positions:[{id:'p-1',position:1,quantity:2,name:'TEST Teile',surfaceRequested:'TEST Oberfläche',lineTotalCents:1000}],totalNetCents:1000,validUntil:'2026-12-20',termStatus:null,lifecycle:{stage:'versendet'}},
      {quoteId:'quote-2',quoteNumber:'K-TEST-2',customerDisplayName:'TEST Annahme',positions:[{id:'p-2',position:1,quantity:1,name:'TEST Halter',surfaceRequested:'TEST Glanz',lineTotalCents:2000}],totalNetCents:2000,validUntil:null,termStatus:null,lifecycle:{stage:'zugesagt'}},
      {quoteId:'quote-3',quoteNumber:'K-TEST-3',customerDisplayName:'TEST Zusage',positions:[{id:'p-3',position:1,quantity:3,name:'TEST Ringe',surfaceRequested:'TEST Matt',lineTotalCents:3000}],totalNetCents:3000,validUntil:null,termStatus:'bestaetigt',lifecycle:{stage:'entwurf'}},
    ]});
    render(<CustomersAppAdapter/>);
    expect(await screen.findByRole('heading',{name:'Aufträge und Kunden'})).toBeInTheDocument();
    expect(screen.getByRole('group',{name:'Register'})).toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Aufträge · 2'})).toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Kunden · 1'})).toHaveAttribute('aria-pressed','true');
    expect(screen.getByText('Vorkasse per Überweisung')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'KVs · 3'}));
    expect(await screen.findByText('TEST Kunde · 2 TEST Teile')).toBeInTheDocument();
    expect(screen.getByRole('group',{name:'KV-Zustand'})).toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Versendet · 1'})).toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Angenommen · 1'})).toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Zugesagt · 1'})).toBeInTheDocument();
    expect(screen.getByText('Wartet auf Antwort · gültig bis 20.12.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Angenommen · 1'}));
    fireEvent.click(screen.getByRole('button',{name:'K-TEST-2'}));
    expect(ports.openQuote).toHaveBeenCalledWith('quote-2');
  });
  it('finds the same customer online by folded name and marks only the spelling alternative',async()=>{
    ports.getCustomersDb.mockResolvedValue({ok:true,data:[{...customer({name:'TEST Müller'}),activeOrderCount:1}]});
    render(<CustomersAppAdapter/>);
    await screen.findByText('TEST Müller');
    const input=screen.getByPlaceholderText('Name, Teil oder Nummer suchen');
    fireEvent.change(input,{target:{value:'Mueller'}});
    expect(screen.getByText('TEST Müller')).toBeInTheDocument();
    expect(screen.queryByText(/Klingt gleich/)).not.toBeInTheDocument();
    fireEvent.change(input,{target:{value:'Muller'}});
    expect(screen.getByText('TEST Müller')).toBeInTheDocument();
    expect(screen.getByText(/Klingt gleich/)).toBeInTheDocument();
    fireEvent.change(input,{target:{value:'Xyzq'}});
    expect(screen.queryByText('TEST Müller')).not.toBeInTheDocument();
  });
  it('shows retained customers first and replaces them with the server list', async () => {
    ports.offline24h = true;
    ports.offlineScope = 'a'.repeat(64);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    let finishRead: (() => void) | undefined;
    ports.getCustomersDb.mockReturnValue(new Promise(resolve => {
      finishRead = () => resolve({ ok: true, data: [customer({ name: 'TEST Serverstand' })] });
    }));
    ports.readDevice.mockResolvedValue({ code: 'OK', value: { port: 'customers.list',
      response: { result: { ok: true, data: [customer({ name: 'TEST Gerätestand' })] }, datenluecken: [] },
    } });
    render(<CustomersAppAdapter />);
    await screen.findByText('TEST Gerätestand');
    finishRead?.();
    await screen.findByText('TEST Serverstand');
    expect(screen.queryByText('TEST Gerätestand')).not.toBeInTheDocument();
  });
  // Explicit synthetic component boundaries; native Auth/DB/IDB proof remains separate.
  it('reads the retained list offline and uses the canonical name alternative',async()=>{
    ports.offline24h=true;ports.offlineScope='a'.repeat(64);vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
    ports.readDevice.mockResolvedValue({code:'OK',value:{port:'customers.list',response:{result:{ok:true,data:[{...customer({name:'TEST Müller'}),activeOrderCount:1}]},datenluecken:[]}}});
    render(<CustomersAppAdapter/>);await screen.findByText('TEST Müller');
    fireEvent.change(screen.getByPlaceholderText('Name, Teil oder Nummer suchen'),{target:{value:'Müler'}});
    expect(screen.getByText('TEST Müller')).toBeInTheDocument();expect(screen.getByText(/Klingt gleich/)).toBeInTheDocument();expect(ports.getCustomersDb).not.toHaveBeenCalled();
  });
  it('keeps a retained canonical denial distinct from an empty or old list',async()=>{
    ports.offline24h=true;ports.offlineScope='a'.repeat(64);vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
    ports.readDevice.mockResolvedValue({code:'OK',value:{port:'customers.list',response:{result:{ok:false,error:'FORBIDDEN',message:'TEST canonical denial'},datenluecken:[]}}});
    render(<CustomersAppAdapter/>);expect(await screen.findByText('Kundenstamm ist für diese Sitzung nicht freigegeben.')).toBeInTheDocument();expect(screen.queryByText('Noch keine Kunden.')).not.toBeInTheDocument();expect(ports.getCustomersDb).not.toHaveBeenCalled();
  });
  it('does not turn a missing device source into a successful empty list',async()=>{
    ports.offline24h=true;ports.offlineScope='a'.repeat(64);vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
    render(<CustomersAppAdapter/>);expect(await screen.findByRole('alert')).toHaveTextContent('Kundenstamm konnte nicht sicher geladen werden.');expect(screen.queryByText('Noch keine Kunden.')).not.toBeInTheDocument();
  });
  it("shows loading until the customer read has settled", () => {
    ports.getCustomersDb.mockReturnValue(new Promise(() => undefined));
    const { unmount } = render(<CustomersAppAdapter />);

    expect(screen.getByRole("status")).toHaveTextContent("Kunden werden geladen.");
    expect(screen.queryByText("Keine Kunden.")).not.toBeInTheDocument();
    const signal = ports.getCustomersDb.mock.calls[0][0] as AbortSignal;
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
  });

  it("shows an empty list only after a successful empty read", async () => {
    ports.getCustomersDb.mockResolvedValue({ ok: true, data: [] });
    render(<CustomersAppAdapter />);

    expect(await screen.findByText("Noch keine Kunden.")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("keeps a failed read distinct from an empty list", async () => {
    ports.getCustomersDb.mockResolvedValue({ ok: false, error: "DB_ERROR", message: "neutral" });
    render(<CustomersAppAdapter />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Kundenstamm konnte nicht sicher geladen werden.");
    expect(screen.queryByText("Noch keine Kunden.")).not.toBeInTheDocument();
  });

  it("renders the real customer label without internal identifiers or raw types", async () => {
    ports.getCustomersDb.mockResolvedValue({
      ok: true,
      data: [{ ...customer(), activeOrderCount: 2 }, { ...customer({ id: "a1b2c3d4-5678-4abc-9def-0123456789ab", customerNumber: "a1b2c3d4", name: "Privatkundenwerkstatt", type: "private" }), activeOrderCount: 0 }],
    });
    render(<CustomersAppAdapter />);

    const row = (await screen.findByText("Kreile Fahrzeugtechnik")).closest(".kr-zeile");
    if (!(row instanceof HTMLElement)) throw new Error("Kundenzeile fehlt");
    expect(row).toHaveTextContent("Esslingen");
    expect(row).toHaveTextContent("2 im Haus");
    expect(screen.queryByText("business")).not.toBeInTheDocument();
    expect(screen.queryByText("a1b2c3d4")).not.toBeInTheDocument();
  });

  it("opens the selected customer card with its real ID", async () => {
    const selected = customer();
    ports.getCustomersDb.mockResolvedValue({ ok: true, data: [{ ...selected, activeOrderCount: 1 }] });
    render(<CustomersAppAdapter />);

    fireEvent.click(await screen.findByRole("button", { name: "Kreile Fahrzeugtechnik" }));

    expect(ports.openCustomer).toHaveBeenCalledWith(selected.id);
  });

  it("keeps customer creation available with existing customers and after filtering", async () => {
    ports.canAction.mockReturnValue(true);
    ports.getCustomersDb.mockResolvedValue({ ok: true, data: [{ ...customer(), activeOrderCount: 1 }] });
    render(<CustomersAppAdapter />);

    await screen.findByText("Kreile Fahrzeugtechnik");
    fireEvent.click(screen.getByRole("button", { name: "Kunde anlegen" }));
    expect(ports.requestGlobalCreate).toHaveBeenCalledWith("CUSTOMER");

    fireEvent.change(screen.getByPlaceholderText("Name, Teil oder Nummer suchen"), { target: { value: "nicht vorhanden" } });
    expect(screen.getAllByRole("button", { name: "Kunde anlegen" })).toHaveLength(1);
  });
});
