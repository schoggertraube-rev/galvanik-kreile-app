import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TodayDashboard } from '@/lib/server/todayDashboard';
import type { AccessArea } from '@/lib/auth/authorizationContract';
import { OfficeHomeClient, type OfficeHomeModel } from '../OfficeHomeClient';
import { TodayDeviceFirst } from '../TodayDeviceFirst';
import { Suspense, use } from 'react';

const stubs = vi.hoisted(() => ({
  read: vi.fn(), report: vi.fn(), openOrder: vi.fn(), openInvoice: vi.fn(), listInbox: vi.fn(),
  readNote: vi.fn(async () => ({ code: 'OK', note: {day:'2026-11-30',text:'',version:0,completed:false} })), canReadPayments: true,
}));
vi.mock('@/lib/auth/PermissionsContext', () => ({ usePermissions: () => ({
  offlineScope: 'TEST-device', offline24h: true, role: 'meister', loading: false,
  hasArea: (area: AccessArea) => area !== 'zahlungen' || stubs.canReadPayments,
}) }));
vi.mock('@/lib/offline/cacheScopeMarker', () => ({ readCacheScopeMarker: () => 'TEST-login' }));
vi.mock('@/lib/offline/devicePortRead', () => ({ readDevicePortResponse: stubs.read }));
vi.mock('@/modules/logging/public', () => ({ reportProtocolClientError: stubs.report }));
vi.mock('@/lib/overlayStore', () => ({ useOverlayStore: (selector: (state: typeof stubs) => unknown) => selector(stubs) }));
vi.mock('@/components/layout/GlobalCreateFlow', () => ({ requestGlobalCreate: vi.fn() }));
vi.mock('@/modules/eingang/public', () => ({ IntakeDraftList: () => null }));
vi.mock('@/app/actions/eingang.actions', () => ({ discardIntakeDraftAction: vi.fn() }));
vi.mock('@/app/actions/today.actions', () => ({ readTodayOwnNoteAction: stubs.readNote, saveTodayOwnNotesAction: vi.fn() }));
vi.mock('@/app/actions/communications.actions', () => ({ listOutlookInboxAction: stubs.listInbox, confirmInvoiceHandoverAction: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const ports = { savePreferences: vi.fn(), saveReminder: vi.fn(), assignOrder: vi.fn(), handBackOrder: vi.fn() };
const dashboard: TodayDashboard = {
  items: [
    { key: 'TEST-mail', field: 'action', kind: 'mail', urgency: 'decision', title: 'TEST Nachricht', meta: '', graphMessageId: 'TEST-mail' },
    { key: 'TEST-order', field: 'action', kind: 'order', urgency: 'decision', title: 'TEST Auftrag', meta: '', orderId: 'TEST-order' },
    { key: 'source-order:TEST-assignment', field: 'action', kind: 'order', urgency: 'warning', title: 'TEST Oberfläche', meta: '',
      orderId: 'TEST-assignment', primaryActionLabel: 'Oberfläche zuordnen',
      surfaceAssignments: [{ itemId: 'TEST-item', rawValue: 'TEST Oberfläche', proposals: [] }] },
    { key: 'TEST-invoice', field: 'action', kind: 'invoice', urgency: 'decision', title: 'TEST Rechnung', meta: '', invoiceId: 'TEST-invoice' },
  ],
  layout: [{ field: 'action', column: 'left', order: 0 }],
  defaultLayout: [], allowedFields: [], visibleFields: [], outlookMessage: null, delegationTargets: [],
};
const serverModel: OfficeHomeModel = { kind: 'partial', projection: null, role: 'meister', canCreateOrder: true,
  canWorkOrders: true, canDelegate: true, dashboard };

function Primary({ source }: { source: Promise<OfficeHomeModel> }) {
  return <OfficeHomeClient model={use(source)} ports={ports}/>;
}

const placeholder = <TodayDeviceFirst ports={ports}><div data-testid="today-primary-loading"/></TodayDeviceFirst>;

async function renderDay(source: Promise<OfficeHomeModel>) {
  await act(async () => {
    render(<Suspense fallback={placeholder}><Primary source={source}/></Suspense>);
  });
}

afterEach(() => { cleanup(); vi.clearAllMocks(); stubs.canReadPayments = true; });

it('zeigt den Gerätestand während des Server-Streams mit gesperrten Befehlen und aktiven Originalen', async () => {
  stubs.read.mockResolvedValue({ code: 'OK', value: { port: 'today.u3', portVersion: 1, response: dashboard,
    sourceLoginScope: 'TEST-login', serverReadAt: '2026-11-30T13:05:00Z' } });
  const stream = new Promise<OfficeHomeModel>(resolve => setTimeout(() => resolve(serverModel), 3000));
  await renderDay(stream);
  expect(await screen.findByTestId('rolf-v11-home', {}, { timeout: 300 })).toHaveAttribute('aria-busy', 'true');
  expect(screen.getByText('Stand 14:05 · holt den neuen Stand')).toBeVisible();
  const mail = screen.getByRole('button', { name: 'Mail ansehen' });
  expect(mail).toBeDisabled();
  expect(mail).toHaveAttribute('aria-busy', 'true');
  expect(screen.getByRole('button', { name: 'Oberfläche zuordnen' })).toBeDisabled();
  fireEvent.click(mail);
  expect(stubs.listInbox).not.toHaveBeenCalled();
  expect(stubs.readNote).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Auftrag öffnen' }));
  fireEvent.click(screen.getByRole('button', { name: 'Geld einfordern' }));
  expect(stubs.openOrder).toHaveBeenCalledWith('TEST-order');
  expect(stubs.openInvoice).toHaveBeenCalledWith('TEST-invoice');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Mail ansehen' })).toBeEnabled(), { timeout: 4000 });
  expect(screen.getByRole('button', { name: 'Oberfläche zuordnen' })).toBeEnabled();
  expect(screen.queryByText('Stand 14:05 · holt den neuen Stand')).toBeNull();
  expect(stubs.read).toHaveBeenCalledWith('TEST-device', true, { port: 'today.u3', objectId: 'today' });
});

it('blendet den gespeicherten Tagesstand bei entzogenen Zahlungsrechten im selben Login aus', async () => {
  const stored: TodayDashboard = { ...dashboard,
    calendar: { readStartedAt: '2026-11-30T13:05:00Z', today: '2026-11-30', throughDate: '2026-12-07' },
    invoiceMoney: { code: 'OK', openCount: 1, openCents: 48000, overdueCount: 0, overdueCents: 0,
      today: 0, upcoming: 0, sources: [] },
    invoiceSheet: { rows: [], incomplete: false },
  };
  stubs.read.mockResolvedValue({ code: 'OK', value: { port: 'today.u3', response: stored,
    sourceLoginScope: 'TEST-login', serverReadAt: '2026-11-30T13:05:00Z' } });
  const view = render(placeholder);
  expect(await screen.findByRole('button', { name: 'Offene Rechnungen' })).toBeVisible();

  stubs.canReadPayments = false;
  view.rerender(<TodayDeviceFirst ports={ports}><div data-testid="today-primary-loading"/></TodayDeviceFirst>);
  expect(screen.getByTestId('today-primary-loading')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Offene Rechnungen' })).not.toBeInTheDocument();
  expect(stubs.read).toHaveBeenCalledTimes(1);
});

it.each(['EMPTY', 'STALE', 'DISABLED'])('zeigt bei %s den bisherigen Ladezustand', async code => {
  stubs.read.mockResolvedValue({ code });
  render(placeholder);
  await vi.waitFor(() => expect(stubs.read).toHaveBeenCalled());
  expect(screen.getByTestId('today-primary-loading')).toBeVisible();
  expect(stubs.report).not.toHaveBeenCalled();
});

it('meldet eine unbekannte Port-Version und behält den Ladezustand', async () => {
  stubs.read.mockResolvedValue({ code: 'SOURCE_INCOMPLETE', reason: 'PORT_VERSION' });
  render(placeholder);
  await vi.waitFor(() => expect(stubs.report).toHaveBeenCalledWith('TODAY_DEVICE_FIRST_FORMAT'));
  expect(screen.getByTestId('today-primary-loading')).toBeVisible();
});
