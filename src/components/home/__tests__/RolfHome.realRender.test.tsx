import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrdersHomeProjection } from "@/modules/orders/public";

const ports = vi.hoisted(() => ({
  openOrder: vi.fn(),
  openQuote: vi.fn(),
  openCustomer: vi.fn(),
  openInvoice: vi.fn(),
  readNote: vi.fn().mockResolvedValue({code:'SOURCE_INCOMPLETE'}),
  saveNote: vi.fn().mockResolvedValue({code:'UNAVAILABLE'}),
  requestCreate: vi.fn(),
  listInbox: vi.fn(),
  confirmHandover:vi.fn(),
  readWeekOrders:vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  permissions: { loading: false, canCreateOrder: true, canWorkOrders: true },
}));
vi.mock("@/lib/overlayStore", () => ({ useOverlayStore: (selector: (state: typeof ports) => unknown) => selector(ports) }));
vi.mock('@/app/actions/today.actions',()=>({readTodayOwnNoteAction:ports.readNote,saveTodayOwnNotesAction:ports.saveNote}));
vi.mock("@/components/layout/GlobalCreateFlow", () => ({ requestGlobalCreate: ports.requestCreate }));
vi.mock('@/components/communication/CommunicationPanel',()=>({CommunicationPanel:({targetId,invoiceOriginal}:{targetId:string;invoiceOriginal?:{documentId:string}})=><div data-testid="TEST-canonical-composer" data-customer={targetId} data-original={invoiceOriginal?.documentId}/> }));
vi.mock("@/app/actions/communications.actions", () => ({ listOutlookInboxAction: ports.listInbox,confirmInvoiceHandoverAction:ports.confirmHandover }));
vi.mock("@/lib/offline/ordersListClient", () => ({ fetchOrdersBaseList: () => ports.readWeekOrders() }));
vi.mock("@/app/actions/orders.actions", () => ({
  getOrdersDb: () => ports.readWeekOrders(),
}));
vi.mock("@/app/actions/eingang.actions",()=>({getIntakeDraftsAction:vi.fn(async()=>({code:"OK",drafts:[]})),discardIntakeDraftAction:vi.fn(async()=>({code:"OK",drafts:[]}))}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: ports.push, refresh: ports.refresh }) }));
vi.mock("@/lib/auth/PermissionsContext", () => ({
  usePermissions: () => ({
    loading: ports.permissions.loading,
    hasPermission: () => false,
    hasArea: (area: string) => (area === "eingang" && ports.permissions.canCreateOrder) || (area === "auftraege" && ports.permissions.canWorkOrders),
  }),
}));

import { dayLineParts, OfficeHomeClient as RolfHomeClient } from "../OfficeHomeClient";
import {SHIPPING_FEE_COPY,SITUATION_COPY,PAGE_READ_COPY,TODAY_PLAN_COPY} from '@/ui/situationCatalog';
import {OfficeWeekControl} from '../OfficeWeekControl';
import {OfficeOwnNotes} from '../OfficeOwnNotes';
import type {TodayDashboard} from '@/lib/server/todayDashboard';
import {completeU2Read} from '@/lib/domain/u2ReadContract';

const actionPorts = {
  savePreferences: vi.fn().mockResolvedValue({ code: "OK" }),
  saveReminder: vi.fn().mockResolvedValue({ code: "OK" }),
  discardDraft: vi.fn().mockResolvedValue({ code: "OK" }),
  assignOrder: vi.fn().mockResolvedValue({ code: "OK", receipt: { aggregateVersion: 2 } }),
  handBackOrder: vi.fn().mockResolvedValue({ code: "OK", receipt: { aggregateVersion: 3 } }),
};

it('OW-9a lädt verschobene Aufträge nach dem sichtbaren Tag ohne alten ETag',async()=>{
 const read=vi.fn(async()=>{throw Error('TEST Nachladen nicht verfügbar');});
 vi.stubGlobal('fetch',read);
 const loginScope='TEST-ow-9a-login';
 const home=render(<RolfHomeClient ports={actionPorts} model={{
  kind:'data',role:'meister',canCreateOrder:false,canWorkOrders:true,canDelegate:false,
  projection,dashboard:{...dashboard,visibleFields:[...dashboard.visibleFields]},cacheLoginScope:loginScope,
  modelRead:{source:'modell',pending:true,incomplete:true,pollMs:60_000,rebuild:false,revision:'a'.repeat(64),deferredReads:true,preparedAt:'2026-11-29T13:05:00.000Z'},
 }}/>);
 try{
  expect(screen.getByTestId('rolf-v11-home')).toBeVisible();
  await waitFor(()=>expect(read).toHaveBeenCalledWith('/api/heute/modell?nur=veraltet',
   expect.objectContaining({headers:{'X-Kreile-Login-Scope':loginScope}})));
  expect(await screen.findByText('Heute zu tun lädt gerade nicht – tippe zum Neuladen')).toBeVisible();
  expect(screen.getByText('Stand 14:05')).toBeVisible();
  expect(screen.getAllByText(/lädt gerade nicht/)).toHaveLength(1);
  expect(screen.getByTestId('rolf-v11-home')).toBeVisible();
 }finally{
  home.unmount();
  vi.unstubAllGlobals();
 }
});

it('B-20 Rechnungsblatt uses the existing invoice action and only visible confirmed amounts',()=>{
 const invoice={id:'test-invoice',number:'TEST-R-26',customerName:'TEST Nord',amountCents:48000,dueDate:'2026-11-16',
  overdue:true,paymentMode:'rechnung' as const,openOriginal:true,customerId:'test-customer',order:{id:'test-order',number:'TEST-A-26'}};
 const calendar={readStartedAt:'2026-11-25T15:00:00.000Z',today:'2026-11-25',throughDate:'2026-12-02'};
 const base={kind:'data',role:'meister',canCreateOrder:false,canWorkOrders:true,canDelegate:false,projection} as const;
 const money:NonNullable<TodayDashboard['invoiceMoney']>={code:'OK',openCount:1,openCents:48000,overdueCount:1,overdueCents:48000,
  today:1,upcoming:0,sources:[{id:invoice.id,version:1,dueDate:invoice.dueDate,amountCents:invoice.amountCents}]};
 const renderModel=(visible:boolean)=><RolfHomeClient model={{...base,dashboard:{...dashboard,visibleFields:[...dashboard.visibleFields],calendar,
  ...(visible?{invoiceMoney:money,invoiceSheet:{rows:[invoice],incomplete:true}}:{})}}} ports={actionPorts}/>;
 const {rerender}=render(renderModel(true));
 fireEvent.click(screen.getByRole('button',{name:'Offene Rechnungen'}));
 const dialog=screen.getByRole('dialog',{name:'Offene Rechnungen'});
 expect(within(dialog).getByText('Gesamt offen')).toBeVisible();
 expect(within(dialog).getByText(PAGE_READ_COPY.sourceIncomplete)).toBeVisible();
 fireEvent.click(within(dialog).getByRole('button',{name:/Rechnung TEST-R-26 öffnen/}));
 expect(ports.openInvoice).toHaveBeenCalledWith(invoice.id);
 fireEvent.click(within(dialog).getByText('Weitere Wege'));
 fireEvent.click(within(dialog).getByRole('button',{name:'Zahlung klären'}));
 expect(ports.openOrder).toHaveBeenCalledWith(invoice.order.id);
 rerender(renderModel(false));
 expect(screen.queryByRole('button',{name:'Offene Rechnungen'})).not.toBeInTheDocument();
 expect(screen.queryByRole('dialog',{name:'Offene Rechnungen'})).not.toBeInTheDocument();
});

it('B-20 Tagesnotiz keeps the typed text visible and only confirms the matching saved version',async()=>{
 const empty={day:'2026-11-26',version:0,text:'',completed:false};
 let acknowledge!:(result:{code:'OK';note:typeof empty})=>void;
 ports.readNote.mockResolvedValueOnce({code:'OK',note:empty});
 ports.saveNote.mockImplementationOnce(()=>new Promise(done=>{acknowledge=done;}));
 render(<OfficeOwnNotes/>);
 const input=screen.getByRole('textbox',{name:'Eigene Notizen'});
 await waitFor(()=>expect(input).toBeEnabled());
 const text='TEST Text bleibt sichtbar';
 fireEvent.change(input,{target:{value:text}});fireEvent.blur(input);
 await waitFor(()=>expect(ports.saveNote).toHaveBeenCalledWith({day:empty.day,version:0,text}));
 expect(input).toHaveValue(text);
 expect(screen.queryByText('Automatisch gespeichert')).not.toBeInTheDocument();
 acknowledge({code:'OK',note:{...empty,version:1,text}});
 expect(await screen.findByText('Automatisch gespeichert')).toBeVisible();
});

it('B-20 Tagesnotiz retains the newest edit across navigation while the previous save is in flight',async()=>{
 const empty={day:'2026-11-26',version:0,text:'',completed:false};
 const first={...empty,version:1,text:'TEST erster Entwurf'};
 const newest={...empty,version:2,text:'TEST neuerer Entwurf'};
 let acknowledgeFirst!:(result:{code:'OK';note:typeof empty})=>void;
 let acknowledgeNewest!:(result:{code:'OK';note:typeof empty})=>void;
 ports.readNote.mockResolvedValueOnce({code:'OK',note:empty}).mockResolvedValueOnce({code:'OK',note:first});
 ports.saveNote.mockImplementationOnce(()=>new Promise(done=>{acknowledgeFirst=done;}))
  .mockImplementationOnce(()=>new Promise(done=>{acknowledgeNewest=done;}));
 const opened=render(<OfficeOwnNotes loginScope="TEST-note-navigation-login"/>);
 const before=screen.getByRole('textbox',{name:'Eigene Notizen'});
 await waitFor(()=>expect(before).toBeEnabled());
 fireEvent.change(before,{target:{value:first.text}});fireEvent.blur(before);
 await waitFor(()=>expect(ports.saveNote).toHaveBeenCalledWith({day:empty.day,version:0,text:first.text}));
 fireEvent.change(before,{target:{value:newest.text}});
 opened.unmount();
 const returned=render(<OfficeOwnNotes loginScope="TEST-note-navigation-login"/>);
 const after=screen.getByRole('textbox',{name:'Eigene Notizen'});
 expect(after).toHaveValue(newest.text);
 expect(screen.queryByText('Automatisch gespeichert')).not.toBeInTheDocument();
 acknowledgeFirst({code:'OK',note:first});
 await waitFor(()=>expect(ports.saveNote).toHaveBeenCalledWith({day:empty.day,version:1,text:newest.text}));
 expect(after).toHaveValue(newest.text);
 expect(screen.queryByText('Automatisch gespeichert')).not.toBeInTheDocument();
 acknowledgeNewest({code:'OK',note:newest});
 expect(await screen.findByText('Automatisch gespeichert')).toBeVisible();
 returned.unmount();
 ports.readNote.mockResolvedValueOnce({code:'OK',note:empty});
 render(<OfficeOwnNotes loginScope="TEST-note-other-login"/>);
 const other=screen.getByRole('textbox',{name:'Eigene Notizen'});
 await waitFor(()=>expect(other).toBeEnabled());
 expect(other).toHaveValue('');
});

it.each([' ', '\u2009'])('rendert dieselbe Datumsbeschreibung für beide ICU-Ausgaben (%j)',(space)=>{
 const formatRange=vi.spyOn(Intl.DateTimeFormat.prototype,'formatRange')
  .mockReturnValue(`30. November${space}–${space}1. Dezember 2026`);
 try {
  const week={weekStart:'2026-11-30',weekEndExclusive:'2026-12-07',netCents:0,currentlyUnpricedItemCount:0};
  const read=vi.fn(async()=>({code:'OK' as const,data:week}));
  render(<OfficeWeekControl initial={{code:'OK',data:week}} read={read} today="2026-12-01"/>);
  fireEvent.click(screen.getByRole('button',{name:'Diese Woche fertig – Liste öffnen'}));
  const sheet=screen.getByRole('dialog',{name:'Diese Woche fertig'});
  expect(document.getElementById(sheet.getAttribute('aria-describedby')??'')?.textContent)
   .toBe('30. November – 1. Dezember 2026 · Werkstatt');
 } finally { formatRange.mockRestore(); }
});

it('zeigt die freigegebene Wochensumme und schließt zum Auslöser zurück',()=>{
 // Synthetic display boundary; the server role split is covered with real logins.
 const week={weekStart:'2026-11-16',weekEndExclusive:'2026-11-23',netCents:386000,currentlyUnpricedItemCount:0};
 const withDays={...week,days:[{date:'2026-11-16',netCents:142000},{date:'2026-11-17',netCents:168000},{date:'2026-11-18',netCents:76000}]};
 const read=vi.fn(async()=>({code:'OK' as const,data:week}));
 const ui=(data:typeof week)=> <OfficeWeekControl initial={{code:'OK',data}} read={read} today="2026-11-18"/>;
 const view=render(ui(withDays));
 const opener=screen.getByRole('button',{name:'Diese Woche fertig – Liste öffnen'});
 expect(opener).toHaveTextContent('3.860,00');
 fireEvent.click(opener);
 const sheet=screen.getByRole('dialog',{name:'Diese Woche fertig'});
 expect(within(sheet).getByRole('table')).toBeVisible();
 expect(within(sheet).getByRole('rowheader',{name:/Mittwoch/})).toHaveTextContent('bis jetzt');
 expect(within(sheet).getByRole('row',{name:/Mittwoch/})).toHaveTextContent('3.860,00');
 fireEvent.click(within(sheet).getByRole('button',{name:'Schließen'}));
 expect(opener).toHaveFocus();
 view.rerender(ui(week));
 fireEvent.click(opener);
 const limited=screen.getByRole('dialog',{name:'Diese Woche fertig'});
 expect(within(limited).getByText(/3\.860,00/)).toBeVisible();
 expect(within(limited).queryByRole('table')).not.toBeInTheDocument();
 expect(within(limited).queryByRole('img')).not.toBeInTheDocument();
 expect(read).not.toHaveBeenCalled();
});

it('öffnet Tages- und Wochenpositionen erst auf Anforderung und kehrt zur Auswahl zurück',async()=>{
 // Synthetic display data. The signed values and the role checks are covered by the real reader case.
 const monday='2026-11-16',tuesday='2026-11-17';
 const week={weekStart:monday,weekEndExclusive:'2026-11-23',netCents:7500,currentlyUnpricedItemCount:0,canReadPositions:true as const,
  days:[{date:monday,netCents:10000},{date:tuesday,netCents:-2500}]};
 const read=vi.fn(async()=>({code:'OK' as const,data:{...week,positions:{complete:true,rows:[
  {date:monday,orderId:'TEST-order-a',orderNumber:'TEST-A',customerName:'TEST Kunde',itemId:'TEST-item-a',name:'TEST Teil A',netCents:10000},
  {date:tuesday,orderId:'TEST-order-b',orderNumber:'TEST-B',customerName:'TEST Kunde',itemId:'TEST-item-b',name:'TEST Teil B',netCents:-2500},
 ]}}}));
 render(<OfficeWeekControl initial={{code:'OK',data:week}} read={read} today={tuesday}/>);
 fireEvent.click(screen.getByRole('button',{name:'Diese Woche fertig – Liste öffnen'}));
 expect(read).not.toHaveBeenCalled();
 const sheet=screen.getByRole('dialog',{name:'Diese Woche fertig'});
 const trigger=within(sheet).getByRole('button',{name:'Fertigmeldungen · Dienstag'});
 fireEvent.click(trigger);
 const detail=screen.getByRole('dialog',{name:'Fertigmeldungen · Dienstag'});
 expect(await within(detail).findByText(/TEST Teil B/)).toHaveTextContent('-25,00');
 expect(within(detail).queryByText(/TEST Teil A/)).not.toBeInTheDocument();
 expect(read).toHaveBeenLastCalledWith({onDate:monday,includePositions:true});
 fireEvent.click(within(detail).getByRole('button',{name:/TEST-B/}));
 expect(ports.openOrder).toHaveBeenLastCalledWith('TEST-order-b',undefined,'TEST-item-b');
 fireEvent.click(within(detail).getByRole('button',{name:'Schließen'}));
 expect(trigger).toHaveFocus();
 fireEvent.click(within(sheet).getByRole('button',{name:'Fertigmeldungen bis Dienstag'}));
 const through=screen.getByRole('dialog',{name:'Fertigmeldungen bis Dienstag'});
 expect(await within(through).findByText(/TEST Teil A/)).toBeVisible();
 expect(within(through).getByText(/TEST Teil B/)).toBeVisible();
});

it('öffnet belegte Termine und kehrt aus dem Kalenderblatt zum gewählten Tagesplan zurück',async({onTestFinished})=>{
 const now=vi.spyOn(Date,'now').mockReturnValue(new Date('2026-11-25T15:00:00Z').getTime());
 onTestFinished(()=>now.mockRestore());
 // Synthetic display boundary. The list uses matching versions from the order reader.
 const read=(number:string)=>completeU2Read({code:'OK',erstblick:[{key:'auftrag.lage',werte:{nummer:number}}]});
 const calendar={readStartedAt:'2026-11-25T15:00:00.000Z',today:'2026-11-25',throughDate:'2026-12-02'};
 ports.readWeekOrders.mockResolvedValue({ok:true,serverReadAt:calendar.readStartedAt,data:[
  {id:'TEST-week-order',orderNumber:'TEST-WOCHE-1',customerId:'TEST-customer',customerName:'TEST Kalender',
   title:'TEST Wochenauftrag',dueDate:calendar.today,station:'angenommen',status:'angenommen',risk:'green',parts:[]},
 ]});
 render(<RolfHomeClient model={{kind:'data',role:'meister',canCreateOrder:false,canWorkOrders:true,canDelegate:false,projection,
  dashboard:{...dashboard,visibleFields:[...dashboard.visibleFields],calendar,
   orderSchedule:{code:'SOURCE_INCOMPLETE',knownCounts:{today:1,upcoming:1},missing:['TEST_INCOMPLETE_SOURCE'],sources:[
    {id:'plan-today',version:2,dueDate:calendar.today,appointmentEventId:'TEST-pickup',freezeId:'TEST-freeze'},
    {id:'plan-next',version:3,dueDate:'2026-11-26'},
   ]},
   orderActions:{code:'SOURCE_INCOMPLETE',missingOrderIds:[],rows:[
    {orderId:'plan-today',version:2,read:read('A-2026-3031')},{orderId:'plan-next',version:3,read:read('A-2026-3032')},
   ]},
  }}} ports={actionPorts}/>);
  expect(screen.getByRole('heading',{name:'Tagesplan'})).toBeVisible();
  expect(screen.getByLabelText('Zeit am Band ansehen')).toHaveTextContent('Jetzt 16:00');
  expect(screen.getByRole('group',{name:'Nächster Termin und Zahlungsrisiko'})).toBeInTheDocument();
 expect(screen.getByText(TODAY_PLAN_COPY.partial)).toBeVisible();
 expect(screen.getByText('Jetzt 16:00')).toBeVisible();
 const pickupWithoutTime=screen.getByRole('button',{name:/Heute · Uhrzeit offen A-2026-3031/});
 expect(pickupWithoutTime).not.toHaveTextContent(/\d\d:\d\d/);
 fireEvent.click(pickupWithoutTime);
 expect(ports.openOrder).toHaveBeenLastCalledWith('plan-today');
 fireEvent.click(screen.getByRole('button',{name:'7 Tage'}));
 expect(screen.queryByRole('button',{name:/A-2026-3031/})).not.toBeInTheDocument();
 fireEvent.click(screen.getAllByRole('button',{name:/26\. Nov\. A-2026-3032/})[0]);
 expect(ports.openOrder).toHaveBeenLastCalledWith('plan-next');
 const opener=screen.getByRole('button',{name:'Bearbeiten'});
 const locationBefore=window.location.href;
 fireEvent.click(opener);
 let sheet=screen.getByRole('dialog',{name:'Kalender bearbeiten'});
 expect(await within(sheet).findByRole('button',{name:/TEST-WOCHE-1/})).toBeVisible();
 fireEvent.click(within(sheet).getByRole('button',{name:'Kalender schließen'}));
 await waitFor(()=>expect(opener).toHaveFocus());
 expect(ports.refresh).not.toHaveBeenCalled();
 expect(ports.push).not.toHaveBeenCalled();
 fireEvent.click(opener);
 sheet=screen.getByRole('dialog',{name:'Kalender bearbeiten'});
 // Synthetic boundary for the confirmed change signal from the existing order sheet.
 fireEvent(window,new Event('kreile-sync-orders'));
 expect(ports.refresh).not.toHaveBeenCalled();
 fireEvent.click(within(sheet).getByRole('button',{name:'Kalender schließen'}));
 await waitFor(()=>expect(opener).toHaveFocus());
 expect(screen.queryByRole('dialog',{name:'Kalender bearbeiten'})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'7 Tage'})).toHaveAttribute('aria-pressed','true');
 expect(screen.getAllByRole('button',{name:/26\. Nov\. A-2026-3032/})[0]).toBeVisible();
 expect(window.location.href).toBe(locationBefore);
 expect(ports.refresh).toHaveBeenCalledTimes(1);
});

it('shows a concrete source notice and opens the same real order path instead of hiding the missing proposal',()=>{
 const title=SHIPPING_FEE_COPY.proposalMissing('A-2026-0001',false,'freigabe');
 const item={key:'source-shipping:order-1',field:'action' as const,kind:'order' as const,orderId:'order-1',orderVersion:1,title,meta:'',urgency:'warning' as const,primaryActionLabel:SITUATION_COPY.quote.openOrder};
 render(<RolfHomeClient model={{kind:'data',role:'meister',canCreateOrder:false,canWorkOrders:true,canDelegate:false,projection,dashboard:{...dashboard,visibleFields:[...dashboard.visibleFields],items:[item]}}} ports={actionPorts}/>);
 expect(screen.getAllByText(title)[0]).toBeVisible();
 for(const button of screen.getAllByRole('button',{name:'Auftrag öffnen'}))fireEvent.click(button);
 expect(ports.openOrder).toHaveBeenCalledWith('order-1');
 expect(title.length).toBeLessThanOrEqual(90);
});

it('retains a known task when the order list is unknown and offers a fresh read without claiming an empty day',()=>{
 render(<RolfHomeClient model={{kind:'partial',projection:null,role:'meister',canCreateOrder:false,canWorkOrders:true,canDelegate:false,dashboard:{...dashboard,visibleFields:[...dashboard.visibleFields]}}} ports={actionPorts}/>);
 expect(screen.getByText(PAGE_READ_COPY.partial)).toBeVisible();
 expect(screen.getAllByText('A-2026-0001 · Muster GmbH')[0]).toBeVisible();
 expect(screen.queryByText('Nichts offen')).toBeNull();
 expect(screen.queryByText('Noch keine Aufträge erfasst.')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:PAGE_READ_COPY.reload}));
 expect(ports.refresh).toHaveBeenCalledTimes(1);
});

beforeEach(() => {
  vi.clearAllMocks();
  // JSDOM can deliver history.back() after an open sheet has been unmounted.
  // Keep that browser boundary isolated between display cases.
  vi.spyOn(window.history,"back").mockImplementation(()=>{});
  ports.permissions.loading = false;
  ports.permissions.canCreateOrder = true;
  ports.permissions.canWorkOrders = true;
  ports.listInbox.mockResolvedValue({ code: "OK", data: [] });
});

afterEach(async()=>{
  cleanup();
  await Promise.resolve();
  vi.mocked(window.history.back).mockRestore();
});

const projection: OrdersHomeProjection = {
  source: "Auftragsbestand",
  loadedAt: "2026-09-16T08:15:00.000Z",
  orders: [{ id: "order-1", orderNumber: "A-2026-0001", customerName: "Muster GmbH", title: "Auftrag", detail: "Bauteil", station: "galvanik", status: "angenommen", statusText: "In Arbeit", risk: "red", dueDate: "2026-09-18", dueLabel: "Fällig", dueValue: "18.09.2026", createdAt: "2026-09-16T07:00:00.000Z" }],
  priority: [{ id: "order-1", orderNumber: "A-2026-0001", customerName: "Muster GmbH", title: "Auftrag", detail: "Bauteil", station: "galvanik", status: "angenommen", statusText: "In Arbeit", risk: "red", dueDate: "2026-09-18", dueLabel: "Fällig", dueValue: "18.09.2026", createdAt: "2026-09-16T07:00:00.000Z" }],
  recent: [{ id: "order-1", orderNumber: "A-2026-0001", customerName: "Muster GmbH", title: "Auftrag", detail: "Bauteil", station: "galvanik", status: "angenommen", statusText: "In Arbeit", risk: "red", dueDate: "2026-09-18", dueLabel: "Fällig", dueValue: "18.09.2026", createdAt: "2026-09-16T07:00:00.000Z" }],
  recentSince: "2026-09-15T08:15:00.000Z",
  recentCoverage: "complete",
  dominant: { orderId: "order-1", reason: "Dieser Auftrag ist kritisch." },
};

const dashboard = {
  items: [{ key: "order:order-1", field: "today" as const, kind: "order" as const, title: "A-2026-0001 · Muster GmbH", meta: "Bauteil · heute", urgency: "conflict" as const, orderId: "order-1", orderVersion: 1, dueDate: "2026-09-18" }],
  visibleFields: ["today", "assign", "money", "bundle"] as const,
  layout: [
    { field: "action" as const, column: "left" as const, order: 0 },
    { field: "assign" as const, column: "left" as const, order: 1 },
    { field: "today" as const, column: "right" as const, order: 2 },
    { field: "money" as const, column: "right" as const, order: 3 },
  ],
  defaultLayout: [
    { field: "action" as const, column: "left" as const, order: 0 },
    { field: "assign" as const, column: "left" as const, order: 1 },
    { field: "today" as const, column: "right" as const, order: 2 },
    { field: "money" as const, column: "right" as const, order: 3 },
  ],
  allowedFields: ["today", "assign", "money", "bundle"] as const,
  delegationTargets: [
    { userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", displayName: "Phillip" },
    { userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", displayName: "Werkstatt Zwei" },
  ],
  outlookMessage: null,
};

describe("Rolf 'Der Tag' in V1.1 mit echter Projektion", () => {
  it("öffnet den belegten KV und die ursprüngliche Nachricht auch ohne Eintrag in der verkürzten Tagesliste",()=>{
    const quoteRead=completeU2Read({code:'OK',erstblick:[{key:'kv.lage',werte:{nummer:'TEST-KV-8'}}]});
    const base={...dashboard,items:[],visibleFields:[...dashboard.visibleFields],
      calendar:{today:'2026-12-02',throughDate:'2026-12-09',readStartedAt:'2026-12-02T09:00:00Z'},
      quoteActions:{code:'OK' as const,missingQuoteIds:[],rows:[{quoteId:'TEST-kv',version:3,read:quoteRead,facts:{},validUntil:null,followupAt:null}]},
      messageActions:{code:'OK' as const,missingMessageIds:[],rows:[{messageId:'TEST-original',version:4,read:completeU2Read({code:'OK'}),subject:'TEST Drehteile'}]},
      assignmentMetric:{code:'OK' as const,count:1,sources:[{id:'TEST-original',version:4}]}};
    const view=(key:string,id:string,version:number)=><RolfHomeClient ports={actionPorts} model={{kind:'data',role:'meister',canCreateOrder:false,canWorkOrders:true,canDelegate:false,projection,
      dashboard:{...base,hauptaktionsQuelle:{key,id,version}}}}/>;
    const home=render(view('quote:TEST-kv','TEST-kv',3));
    fireEvent.click(screen.getByRole('button',{name:'TEST-KV-8'}));
    expect(ports.openQuote).toHaveBeenCalledWith('TEST-kv');
    const receiver=vi.fn((event:Event)=>event.preventDefault());
    window.addEventListener('kreile:oeffne',receiver);
    try{
      home.rerender(view('message:TEST-original','TEST-original',4));
      expect(screen.getByRole('heading',{name:'TEST Drehteile'})).toBeVisible();
      fireEvent.click(screen.getByRole('button',{name:'Nachricht ansehen'}));
      expect(receiver.mock.calls[0][0]).toMatchObject({detail:{ziel:'mailein',arg:'TEST-original'}});
      home.rerender(view('message:TEST-original','TEST-original',5));
      expect(screen.queryByRole('button',{name:'Nachricht ansehen'})).toBeNull();
      fireEvent.click(screen.getByRole('button',{name:/Kunden und Anliegen/}));
      const inquiries=within(screen.getByRole('dialog',{name:'Kunden und Anliegen'}));
      fireEvent.click(inquiries.getByRole('button',{name:'TEST Drehteile'}));
      expect(receiver).toHaveBeenCalledTimes(2);
    }finally{window.removeEventListener('kreile:oeffne',receiver);}
  });
  it("öffnet den priorisierten Auftrag und trennt die Tages-, Wochen- und Aufgabenlisten", async () => {
    const item = dashboard.items[0];
    const calendar = {today:"2026-09-18",throughDate:"2026-09-25",readStartedAt:"2026-09-18T09:15:00Z"};
    render(<RolfHomeClient ports={actionPorts} model={{kind:"data",role:"meister",canCreateOrder:true,
      canWorkOrders:true,canDelegate:true,projection,dashboard:{...dashboard,calendar,ordersWithoutWorkTime:1,
        visibleFields:[...dashboard.visibleFields],
        hauptaktionsQuelle:{key:item.key,id:item.orderId,version:item.orderVersion},
        orderSchedule:{code:"OK",today:1,upcoming:1,sources:[{id:item.orderId,version:item.orderVersion,dueDate:calendar.today},
          {id:'TEST-next',version:2,dueDate:calendar.throughDate}]},
        orderActions:{code:"OK",missingOrderIds:[],rows:[{orderId:item.orderId,version:item.orderVersion,
          read:completeU2Read({code:"OK",erstblick:[{key:"auftrag.lage",werte:{nummer:projection.orders[0].orderNumber}}]})},
          {orderId:'TEST-next',version:2,read:completeU2Read({code:"OK",erstblick:[{key:"auftrag.lage",werte:{nummer:'TEST-Woche'}}]})}]},
        assignmentMetric:{code:"OK",count:0,sources:[]}
      }}}/>);
    const card = screen.getByRole("article",{name:"Jetzt wichtig"});
    expect(within(card).getByText("Jetzt wichtig")).toBeVisible();
    expect(within(card).getByRole("heading",{name:"Muster GmbH · Auftrag"})).toBeVisible();
    expect(screen.getByRole('group',{name:'Deine Lage'})).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button',{name:'In der Werkstatt ansehen'}));
    expect(ports.openOrder).toHaveBeenLastCalledWith(item.orderId);
    fireEvent.click(within(card).getByRole('button',{name:'Akte'}));
    expect(ports.openOrder).toHaveBeenLastCalledWith(item.orderId,'photos');
    fireEvent.click(within(card).getByRole("button",{name:"Ware raus"}));
    expect(ports.openOrder).toHaveBeenCalledWith(item.orderId);
    const due=within(screen.getByRole('article',{name:'Heute fällig'}));
    expect(due.getByText('1 ohne Arbeitszeit')).toBeVisible();
    fireEvent.click(due.getByRole('button',{name:/Heute fällig/}));
    const today=within(screen.getByRole('dialog',{name:'Heute fällig'}));
    expect(today.getByText(/A-2026-0001/)).toBeVisible();
    expect(today.queryByText(/TEST-Woche/)).toBeNull();
    fireEvent.click(today.getByRole('button',{name:'Schließen'}));
    await waitFor(()=>expect(due.getByRole('button',{name:/Heute fällig/})).toHaveFocus());
    fireEvent.click(due.getByRole('button',{name:'1 Termin in den nächsten 7 Tagen'}));
    const week=within(screen.getByRole('dialog',{name:'7 Tage'}));
    expect(week.queryByText(/A-2026-0001/)).toBeNull();
    fireEvent.click(week.getByRole('button',{name:/TEST-Woche/}));
    expect(ports.openOrder).toHaveBeenLastCalledWith('TEST-next');
    fireEvent.click(screen.getByRole("button",{name:"Alle nächsten Schritte"}));
    expect(within(screen.getByRole("dialog",{name:"Alle nächsten Schritte"})).getByRole("button",{name:"Später"})).toBeVisible();
  });
  it('TEST PL09:37 surface assignment opens the existing order overlay in position-edit focus',()=>{
    const item={key:'source-order:order-1',field:'action' as const,kind:'order' as const,title:'Oberfläche „TEST chrom Spezial“ in Auftrag A-2026-0001 zuordnen',meta:'',urgency:'warning' as const,orderId:'order-1',orderVersion:1,primaryActionLabel:'Oberfläche zuordnen' as const,
      surfaceAssignments:[{itemId:'TEST-item',rawValue:'TEST chrom Spezial',proposals:[{key:'verchromen',label:'Als Verchromen zuordnen'}]}]};
    render(<RolfHomeClient ports={actionPorts} model={{kind:'data',role:'meister',canCreateOrder:false,canWorkOrders:true,canDelegate:false,projection,dashboard:{...dashboard,visibleFields:[...dashboard.visibleFields],items:[item]}}}/>);
    expect(screen.getAllByText(item.title).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button',{name:'Oberfläche zuordnen'}));
    expect(ports.openOrder).toHaveBeenCalledExactlyOnceWith('order-1','surface');
  });
  it("zeigt den V1.1-Aufbau und öffnet Ware raus für den heute fälligen Auftrag", () => {
    render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: { ...dashboard, visibleFields: [...dashboard.visibleFields] }, projection }} />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByTestId("rolf-v11-home")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Dein Tag" })).toHaveClass("kr-seite-titel");
    expect(screen.getByRole("region", { name: "Lage" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Lage" })).queryByText("blockiert")).not.toBeInTheDocument();
    expect(screen.getByText("Heute fällig")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Später" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Weitere Aktionen" })).toBeInTheDocument();
    const open = screen.getByRole("button", { name: "Ware raus" });
    expect(open.closest(".kr-hb-eintrag")).toHaveClass("kr-hb-eintrag--konflikt", "kr-fokus");
    fireEvent.click(open);
    expect(ports.openOrder).toHaveBeenCalledWith("order-1");
  });

  it("zeigt nur die aktuell zulässigen Später-Zeiten", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-28T08:00:00.000Z"));
    const futureDashboard = { ...dashboard, items: [{ ...dashboard.items[0], dueDate: "2026-10-30" }], visibleFields: [...dashboard.visibleFields] };
    render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: futureDashboard, projection }} />);
    fireEvent.click(screen.getByRole("button", { name: "Später" }));
    expect(screen.getByRole("heading", { name: "Später erinnern" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "heute Nachmittag" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "morgen früh" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "nach dem Termin" })).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("hides reminder choices that would cross today's due date", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-28T08:00:00.000Z"));
    const dueDashboard = { ...dashboard, items: [{ ...dashboard.items[0], dueDate: "2026-10-28" }], visibleFields: [...dashboard.visibleFields] };
    render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: dueDashboard, projection }} />);
    fireEvent.click(screen.getByRole("button", { name: "Später" }));
    expect(screen.getByRole("button", { name: "heute Nachmittag" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "morgen früh" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "nach dem Termin" })).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it("keeps a snoozed entry visible, dimmed, and at the end", () => {
    const active = { ...dashboard.items[0], key: "order:active", title: "A-2026-0002 · Aktiv" };
    const snoozed = { ...dashboard.items[0], key: "order:snoozed", snoozedUntil: "2026-10-29T06:00:00.000Z" };
    const { container } = render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: { ...dashboard, items: [snoozed, active], visibleFields: [...dashboard.visibleFields] }, projection }} />);
    const rows = [...container.querySelectorAll(".kr-hb-eintrag")];
    expect(rows[0]).toHaveTextContent("A-2026-0002");
    expect(rows[1]).toHaveClass("kr-hb-eintrag--gedimmt");
    expect(rows[1]).toHaveTextContent("Aufgeschoben bis");
    expect(rows[1]).toHaveTextContent("zählt weiter mit");
  });

  it("öffnet über Mail ansehen genau die ausgewählte eingehende Mail statt Neu erfassen", async () => {
    const mail = { key: "mail:graph-message-42", field: "assign" as const, kind: "mail" as const, title: "TEST Anfrage", meta: "TEST Absender", urgency: "decision" as const, graphMessageId: "graph-message-42" };
    ports.listInbox.mockResolvedValue({ code: "OK", data: [{ id: "graph-message-42", subject: "TEST Anfrage", senderName: "TEST Absender", senderAddress: "test@example.invalid", receivedAt: "2026-11-01T10:00:00.000Z", preview: "Vorschau", body: "Mailtext", hasAttachments: false }] });
    render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: { ...dashboard, items: [mail], visibleFields: [...dashboard.visibleFields] }, projection }} />);

    fireEvent.click(screen.getByRole("button", { name: "Mail ansehen" }));

    await waitFor(() => expect(screen.getByRole("dialog", { name: "Mail" })).toHaveTextContent("Mailtext"));
    expect(ports.listInbox).toHaveBeenCalledTimes(1);
    expect(ports.requestCreate).not.toHaveBeenCalled();
  });

  it("benennt mehrere blockierte Aufgaben mit ihrer Anzahl", () => {
    const firstConflict = { ...dashboard.items[0], field: "action" as const };
    const secondConflict = { ...dashboard.items[0], field: "action" as const, key: "order:order-2", orderId: "order-2", title: "A-2026-0002 · Muster GmbH" };
    render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: { ...dashboard, items: [firstConflict, secondConflict], visibleFields: [...dashboard.visibleFields] }, projection }} />);
    expect(within(screen.getByRole("region", { name: "Lage" })).getByText("blockiert")).toBeInTheDocument();
  });

  it("zählt in der Lage nur Einträge aus dem Handlungsbedarf", () => {
    const items = [
      { ...dashboard.items[0], key: "action", field: "action" as const, urgency: "warning" as const },
      { ...dashboard.items[0], key: "today", field: "today" as const, urgency: "conflict" as const },
      { ...dashboard.items[0], key: "money", field: "money" as const, urgency: "decision" as const },
    ];
    render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: { ...dashboard, items, visibleFields: [...dashboard.visibleFields] }, projection }} />);
    const lage = within(screen.getByRole("region", { name: "Lage" }));
    expect(lage.getByText("wird knapp")).toBeInTheDocument();
    expect(lage.queryByText("blockiert")).not.toBeInTheDocument();
    expect(lage.queryByText("wartet auf dich")).not.toBeInTheDocument();
  });

  it("zeigt nach der Weitergabe Status, Frist und Rückgängig", async () => {
    const actionDashboard = { ...dashboard, items: [{ ...dashboard.items[0], field: "action" as const, dueDate: "2026-10-30" }], visibleFields: [...dashboard.visibleFields] };
    const { container } = render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: actionDashboard, projection }} />);

    fireEvent.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    expect(screen.getByRole("button", { name: "an Werkstatt Zwei geben" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "an Phillip geben" }));

    expect(await screen.findByText("bei Phillip · Frist 30.10.26")).toBeInTheDocument();
    expect(container.querySelector(".kr-hb-eintrag")).toHaveClass("kr-hb-eintrag--gedimmt");
    expect(within(screen.getByRole("region", { name: "Lage" })).queryByText("blockiert")).not.toBeInTheDocument();
    expect(actionPorts.assignOrder).toHaveBeenCalledWith(expect.objectContaining({ orderId: "order-1", assigneeUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", expectedVersion: 1 }));

    fireEvent.click(screen.getByRole("button", { name: "Rückgängig" }));

    expect(actionPorts.handBackOrder).toHaveBeenCalledWith(expect.objectContaining({ orderId: "order-1", expectedVersion: 2 }));
    expect(await screen.findByText("Zurückgeholt")).toBeInTheDocument();
    expect(container.querySelector(".kr-hb-eintrag")).not.toHaveClass("kr-hb-eintrag--gedimmt");
  });

  it("steuert den Handlungsbedarf am Desktop mit j, k, Enter und s", () => {
    const actionDashboard = { ...dashboard, items: [{ ...dashboard.items[0], field: "action" as const, dueDate: "2026-10-30" }], visibleFields: [...dashboard.visibleFields] };
    const { container } = render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: actionDashboard, projection }} />);
    fireEvent.keyDown(window, { key: "j" });
    expect(container.querySelector(".kr-hb-eintrag")).toHaveClass("kr-hb-eintrag--gewaehlt");
    fireEvent.keyDown(window, { key: "Enter" });
    expect(ports.openOrder).toHaveBeenCalledWith("order-1");
    fireEvent.keyDown(window, { key: "s" });
    expect(screen.getByRole("heading", { name: "Später erinnern" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("dialog").querySelector('[data-spec-id="spaeter.schliessen"]')!);
    fireEvent.keyDown(window, { key: "k" });
    expect(container.querySelector(".kr-hb-eintrag")).toHaveClass("kr-hb-eintrag--gewaehlt");
  });

  it("sortiert Konflikt vor Warnung vor Entscheidung und darin nach Termin", () => {
    const items = [
      { ...dashboard.items[0], key: "decision", title: "A-2026-0004 · Entscheidung", urgency: "decision" as const, dueDate: "2026-10-27", field: "action" as const },
      { ...dashboard.items[0], key: "warning-late", title: "A-2026-0003 · Warnung spät", urgency: "warning" as const, dueDate: "2026-10-30", field: "action" as const },
      { ...dashboard.items[0], key: "conflict", title: "A-2026-0001 · Konflikt", urgency: "conflict" as const, dueDate: "2026-10-31", field: "action" as const },
      { ...dashboard.items[0], key: "warning-early", title: "A-2026-0002 · Warnung früh", urgency: "warning" as const, dueDate: "2026-10-29", field: "action" as const },
    ];
    const { container } = render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: { ...dashboard, items, visibleFields: [...dashboard.visibleFields] }, projection }} />);
    const titles = [...container.querySelectorAll(".kr-hb-titel")].map((node) => node.textContent);
    expect(titles).toEqual(expect.arrayContaining([expect.stringContaining("Konflikt"), expect.stringContaining("Warnung früh"), expect.stringContaining("Warnung spät"), expect.stringContaining("Entscheidung")]));
    expect(container.querySelector(".kr-hb-titel .kr-id")).toHaveTextContent("A-2026-0001");
    expect(titles.map(title => title?.replace(/^A-\d{4}-\d{4}(?: · )?/, ""))).toEqual(["Konflikt", "Warnung früh", "Warnung spät", "Entscheidung"]);
    const filters = [...within(screen.getByRole("region", { name: "Lage" })).getAllByRole("button")].map((button) => button.textContent);
    expect(filters).toEqual(["1blockiert", "2werden knapp", "1wartet auf dich"]);
  });

  it("uses the concrete money action for overdue invoices and open prepayment", () => {
    const money = [
      { key: "invoice:invoice-1", field: "money" as const, kind: "invoice" as const, title: "R-2026-0001 · Muster GmbH", meta: "100,00 € · fällig 27.10.2026", urgency: "conflict" as const, invoiceId: "invoice-1", primaryActionLabel: "Erinnern" as const },
      { key: "prepayment:order-1", field: "money" as const, kind: "order" as const, title: "A-2026-0001 · Vorkasse offen", meta: "Muster GmbH · 100,00 € · Versand gesperrt", urgency: "warning" as const, orderId: "order-1", primaryActionLabel: "Zahlung bestätigen" as const },
    ];
    render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: { ...dashboard, items: money, visibleFields: [...dashboard.visibleFields] }, projection }} />);

    fireEvent.click(screen.getByRole("button", { name: "Erinnern" }));
    fireEvent.click(screen.getByRole("button", { name: "Zahlung bestätigen" }));

    expect(ports.openInvoice).toHaveBeenCalledWith("invoice-1");
    expect(ports.openOrder).toHaveBeenCalledWith("order-1");
  });

  it("opens the existing bundle path with the selected surface", () => {
    const bundle = { key: "bundle:Zink & Nickel", field: "bundle" as const, kind: "bundle" as const, title: "2 Aufträge bündeln", meta: "Zink & Nickel", urgency: "decision" as const, bundleSurface: "Zink & Nickel", primaryActionLabel: "Bündel öffnen" as const };
    render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: { ...dashboard, items: [bundle], visibleFields: [...dashboard.visibleFields], layout: [{ field: "action", column: "left", order: 0 }, { field: "bundle", column: "left", order: 1 }] }, projection }} />);

    fireEvent.click(screen.getByRole("button", { name: "Bündel öffnen" }));

    expect(ports.push).toHaveBeenCalledWith("/warendurchlauf?bundle=1&surface=Zink%20%26%20Nickel");
  });

  it("keeps the complete field layout code hidden behind the planned stage-2 connection", async () => {
    render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: { ...dashboard, visibleFields: [...dashboard.visibleFields], layout: [...dashboard.layout], defaultLayout: [...dashboard.defaultLayout], allowedFields: [...dashboard.allowedFields] }, projection }} />);

    expect(screen.queryByRole("button", { name: "Anpassen · geplant" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Bündeln · geplant" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Felder zuordnen" })).not.toBeInTheDocument();
    expect(actionPorts.savePreferences).not.toHaveBeenCalled();
  });

  it("führt readonly ohne Warenausgang-Aktion", () => {
    render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "readonly", canCreateOrder: false, canWorkOrders: false, canDelegate: false, dashboard: { ...dashboard, visibleFields: [...dashboard.visibleFields] }, projection }} />);
    expect(screen.queryByRole("button", { name: /Ware raus öffnen/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Weitere Aktionen" })).not.toBeInTheDocument();
  });

  it.each([
    { risks: ["red", "red", "yellow"], expected: { salutation: "Guten Morgen, Rolf.", urgent: 2, other: 1 } },
    { risks: ["yellow", "orange"], expected: { salutation: "Guten Morgen, Rolf.", urgent: 0, other: 2 } },
    { risks: ["red"], expected: { salutation: "Guten Morgen, Rolf.", urgent: 1, other: 0 } },
    { risks: [], expected: { salutation: "Guten Morgen, Rolf.", urgent: 0, other: 0 } },
  ] as const)("leitet die Tageslage weiterhin ehrlich ab (%#)", ({ risks, expected }) => {
    const orders = risks.map((risk, index) => ({ ...projection.orders[0], id: `order-${index + 1}`, orderNumber: `A-2026-00${index + 1}`, risk }));
    expect(dayLineParts(orders, "Rolf Meister", new Date("2026-09-24T07:00:00.000Z"))).toEqual(expected);
  });

  it("zeigt ehrliche Leer-, Verweigert- und Fehlerzustände", () => {
    const empty = { ...projection, orders: [], priority: [], recent: [], dominant: null } satisfies OrdersHomeProjection;
    const emptyDashboard = { ...dashboard, items: [], visibleFields: [...dashboard.visibleFields] };
    const { rerender } = render(<RolfHomeClient ports={actionPorts} model={{ kind: "empty", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: emptyDashboard, projection: empty }} />);
    expect(screen.getByText("Noch keine Aufträge erfasst.").closest('[role="status"]')).toBeVisible();
    expect(screen.getByRole("button", { name: "Neu erfassen" })).toBeInTheDocument();
    rerender(<RolfHomeClient ports={actionPorts} model={{ kind: "denied", message: "Nicht freigegeben." }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Tagesbestand nicht öffnen");
    rerender(<RolfHomeClient ports={actionPorts} model={{ kind: "error", message: "Lesefehler." }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Aufträge konnten nicht geladen werden");
    fireEvent.click(screen.getByRole("button", { name: "Erneut laden" }));
    expect(ports.refresh).toHaveBeenCalled();
    rerender(<RolfHomeClient ports={actionPorts} model={{ kind: "no_areas" }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Noch keine Bereiche freigegeben");
  });

  it("unterscheidet vorhandene Aufträge ohne heutige Handlung vom leeren Auftragsbestand", () => {
    render(<RolfHomeClient ports={actionPorts} model={{ kind: "data", role: "werkstatt", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: { ...dashboard, items: [], visibleFields: [...dashboard.visibleFields] }, projection }} />);
    expect(screen.getByText("Nichts offen").closest('[role="status"]')).toBeVisible();
    expect(screen.queryByText("Noch keine Aufträge erfasst.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Neu erfassen" })).not.toBeInTheDocument();
  });

  it("zeigt den Teilzustand für nicht erreichbare Mails mit erneutem Laden", () => {
    render(<RolfHomeClient ports={actionPorts} model={{ kind: "empty", role: "meister", canCreateOrder: true, canWorkOrders: true, canDelegate: true, dashboard: { ...dashboard, items: [], visibleFields: [...dashboard.visibleFields], outlookMessage: "technischer Providertext" }, projection: { ...projection, orders: [], priority: [], recent: [], dominant: null } }} />);
    expect(screen.getByText("Mails nicht erreichbar · Zuordnen ohne Mails")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Erneut laden" }));
    expect(ports.refresh).toHaveBeenCalled();
  });
});


it('opens a persisted KV follow-up through the existing task receiver instead of an unrelated order',()=>{
 const opened=vi.fn((event:Event)=>event.preventDefault());window.addEventListener('kreile:oeffne',opened);
 try{
  render(<RolfHomeClient ports={actionPorts} model={{kind:'data',role:'meister',canCreateOrder:true,canWorkOrders:true,canDelegate:false,projection,dashboard:{...dashboard,visibleFields:[...dashboard.visibleFields],items:[{key:'task:TEST-followup',kind:'task',field:'action',title:'Bei TEST Kunde wegen KV TEST nachfragen',meta:'TEST KV',urgency:'warning',target:{screen:'aufgabe',arg:'TEST-followup'},primaryActionLabel:'Öffnen'}]}}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Öffnen'}));
  expect(opened).toHaveBeenCalledTimes(1);expect((opened.mock.calls[0][0] as CustomEvent).detail).toEqual({ziel:'aufgabe',arg:'TEST-followup'});expect(ports.openOrder).not.toHaveBeenCalled();
 }finally{window.removeEventListener('kreile:oeffne',opened);}
});

it.each([1,2])('H2 opens the existing composer from each of %i separate original rows',async count=>{
 const items=Array.from({length:count},(_,index)=>{
  const id='TEST-replacement-'+index,number='R-2026-'+index;
  const original={customerId:'TEST-customer',customerName:'TEST customer',documentId:id,number,expectedInvoiceIds:[id],count:1,singleInvoice:true as const};
  return {key:'invoice-mail:'+id,field:'action' as const,kind:'invoice' as const,invoiceId:id,title:number,meta:'TEST customer',urgency:'warning' as const,primaryActionLabel:`Rechnung ${number} an TEST customer senden`,invoiceMail:original};
 });
 const model={kind:'data' as const,projection,role:'meister' as const,canCreateOrder:false,canWorkOrders:false,canDelegate:false,dashboard:{...dashboard,visibleFields:[...dashboard.visibleFields],items}};
 render(<RolfHomeClient model={model} ports={actionPorts}/>);
 for(const item of items)expect(screen.getByRole('button',{name:item.primaryActionLabel})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:items[0].primaryActionLabel}));
 const composer=await screen.findByTestId('TEST-canonical-composer');
 expect(composer).toHaveAttribute('data-customer',items[0].invoiceMail.customerId);expect(composer).toHaveAttribute('data-original',items[0].invoiceMail.documentId);
 expect(ports.openInvoice).not.toHaveBeenCalled();
});


it('H4 offers the real handover command beside each original and preserves its request after an unconfirmed reply',async()=>{
 const original={customerId:'TEST-handover-customer',customerName:'TEST H4 Kunde',documentId:'TEST-paper-original',number:'TEST-R-H4',expectedInvoiceIds:['TEST-paper-original'],count:1,singleInvoice:true as const};
 const item={key:'invoice-mail:'+original.documentId,field:'action' as const,kind:'invoice' as const,invoiceId:original.documentId,title:original.number,meta:original.customerName,urgency:'warning' as const,primaryActionLabel:'Rechnung TEST-R-H4 an TEST H4 Kunde senden',invoiceMail:original};
 ports.confirmHandover.mockResolvedValueOnce({code:'UNAVAILABLE',message:'TEST H4 noch nicht bestätigt'}).mockResolvedValueOnce({code:'OK',message:'TEST H4 Beleg gespeichert'});
 render(<RolfHomeClient ports={actionPorts} model={{kind:'data',projection,role:'meister',canCreateOrder:false,canWorkOrders:false,canDelegate:false,dashboard:{...dashboard,visibleFields:[...dashboard.visibleFields],items:[item]}}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Weitere Aktionen'}));
 const button=screen.getByRole('button',{name:'Schon übergeben'});
 fireEvent.click(button);fireEvent.click(button);
 await screen.findByText('TEST H4 noch nicht bestätigt');
 expect(ports.confirmHandover).toHaveBeenCalledTimes(1);expect(ports.refresh).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Weitere Aktionen'}));
 fireEvent.click(screen.getByRole('button',{name:'Schon übergeben'}));await screen.findByText('TEST H4 Beleg gespeichert');
 expect(ports.confirmHandover).toHaveBeenCalledTimes(2);
 expect(ports.confirmHandover.mock.calls[0][0]).toEqual(ports.confirmHandover.mock.calls[1][0]);
 expect(ports.confirmHandover.mock.calls[0][0]).toMatchObject({invoiceId:original.documentId});
 expect(ports.refresh).toHaveBeenCalledTimes(1);expect(ports.openInvoice).not.toHaveBeenCalled();
});
