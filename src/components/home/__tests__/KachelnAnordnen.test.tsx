import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OfficeHomeClient, type OfficeHomePorts } from '../OfficeHomeClient';
import type { TodayDashboard } from '@/lib/server/todayDashboard';
import { setzeZeigerZurueck, simuliereZeiger } from '@/ui/kr/__tests__/zeigerTesthilfe';

const stubs = vi.hoisted(() => ({ openOrder: vi.fn(), refresh: vi.fn(), stack: [] }));
vi.mock('@/lib/overlayStore', () => ({ useOverlayStore: (select: (state: typeof stubs) => unknown) => select(stubs) }));
vi.mock('@/lib/auth/PermissionsContext', () => ({ usePermissions: () => ({ loading: false, hasArea: () => true }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: stubs.refresh }) }));
vi.mock('@/modules/eingang/public', () => ({ IntakeDraftList: () => null }));
vi.mock('@/app/actions/eingang.actions', () => ({ discardIntakeDraftAction: vi.fn() }));
vi.mock('@/app/actions/communications.actions', () => ({ listOutlookInboxAction: vi.fn(), confirmInvoiceHandoverAction: vi.fn() }));
vi.mock('@/components/layout/GlobalCreateFlow', () => ({ requestGlobalCreate: vi.fn() }));
vi.mock('../OfficeOwnNotes', () => ({ OfficeOwnNotes: () => null }));

const felder = ['action', 'today', 'money', 'assign'] as const;
const layout: TodayDashboard['layout'] = felder.map((field, order) => ({ field, order, column: order < 2 ? 'left' : 'right' }));
const savePreferences = vi.fn<OfficeHomePorts['savePreferences']>();
const ports = { savePreferences, saveReminder: vi.fn(), assignOrder: vi.fn(), handBackOrder: vi.fn() };
function zeige(anordnenErlaubt = true) {
  render(<OfficeHomeClient ports={ports} model={{ kind: 'partial', projection: null, role: 'meister', canCreateOrder: false, canWorkOrders: true, canDelegate: false,
    dashboard: { layout, anordnenErlaubt, defaultLayout: layout, allowedFields: [], visibleFields: [], delegationTargets: [], outlookMessage: null,
      items: felder.map(field => ({ key: `TEST-${field}`, field, title: `TEST ${field}`, kind: 'order', urgency: 'decision', meta: '', orderId: 'TEST-auftrag' })) } }} />);
}
const kachel = (name: string) => screen.getByRole('group', { name });
const knopf = (name = 'Kacheln anordnen') => screen.getByRole('button', { name });
const halten = (element: HTMLElement) => fireEvent.pointerDown(element, { pointerId: 1, button: 0, isPrimary: true, clientX: 2 });
const zeit = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const ordnen = () => { fireEvent.keyDown(kachel('Zuordnen'), { key: 'F10', shiftKey: true }); fireEvent.click(knopf()); };
beforeEach(() => {
  savePreferences.mockResolvedValue({ code: 'OK' });
  simuliereZeiger('mouse');
});
afterEach(() => { cleanup(); setzeZeigerZurueck(); vi.clearAllMocks(); });

it('zeigt den Knopf erst nach Langdruck, fokussiert ihn und unterdrückt den folgenden Klick', () => {
  zeige(); const titel = screen.getByRole('heading', { name: 'Zuordnen' });
  expect(screen.queryByText('Kacheln anordnen')).toBeNull();
  halten(titel); zeit(500); expect(knopf()).toHaveFocus();
  fireEvent.click(within(kachel('Zuordnen')).getByRole('button', { name: 'Auftrag öffnen' }), { detail: 1 });
  expect(stubs.openOrder).not.toHaveBeenCalled();
  zeit(8000); expect(screen.queryByText('Kacheln anordnen')).toBeNull();
});

it('bricht bei Bewegung ab und reagiert bei ausgeschaltetem Paket weder auf Halt noch Kontextmenü', () => {
  zeige(); const tile = kachel('Zuordnen'); halten(tile); zeit(100);
  fireEvent.pointerMove(tile, { pointerId: 1, clientX: 32 }); zeit(500);
  expect(screen.queryByText('Kacheln anordnen')).toBeNull();
  cleanup(); zeige(false); const heading = screen.getByRole('heading', { name: 'Zuordnen' });
  halten(heading); zeit(500); fireEvent.contextMenu(heading);
  expect(screen.queryByText('Kacheln anordnen')).toBeNull();
});

it('tauscht Platz und Spalte, speichert bei Doppelklick einmal und lädt nach', async () => {
  zeige(); const auftrag = within(kachel('Zuordnen')).getByRole('button', { name: 'Auftrag öffnen' });
  ordnen(); expect(screen.getByText(/Zieh eine Kachel/)).toBeVisible(); fireEvent.click(auftrag); expect(stubs.openOrder).not.toHaveBeenCalled();
  fireEvent.keyDown(kachel('Geld einfordern'), { key: 'ArrowLeft' });
  expect(kachel('Geld einfordern')).toHaveFocus();
  const behalten = knopf('Diese Anordnung behalten');
  await act(async () => { fireEvent.click(behalten); fireEvent.click(behalten); });
  expect(savePreferences).toHaveBeenCalledExactlyOnceWith([
    layout[0], { field: 'money', order: 1, column: 'left' }, { field: 'today', order: 2, column: 'right' }, layout[3],
  ]);
  expect(stubs.refresh).toHaveBeenCalledTimes(1); expect(kachel('Geld einfordern')).toHaveFocus();
  expect(screen.getByText('Deine Anordnung ist gespeichert.')).toBeVisible();
});

it('behält den Entwurf bei Netzfehler, stellt ihn mit Esc zurück und fokussiert die Startkachel', async () => {
  savePreferences.mockResolvedValue({ code: 'UNAVAILABLE' }); zeige(); ordnen();
  fireEvent.keyDown(kachel('Geld einfordern'), { key: 'ArrowLeft' });
  await act(async () => { fireEvent.click(knopf('Diese Anordnung behalten')); });
  expect(screen.getByText(/Deine Anordnung braucht Netz/)).toBeVisible();
  expect(screen.getAllByRole('group').filter(kachel => kachel.hasAttribute('data-anordnen-feld')).map(kachel => kachel.dataset.anordnenFeld)).toEqual(['action', 'money', 'today', 'assign']);
  fireEvent.keyDown(kachel('Geld einfordern'), { key: 'Escape' });
  expect(kachel('Zuordnen')).toHaveFocus(); expect(savePreferences).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Diese Anordnung behalten')).toBeNull();
});
it('bricht mit Esc vor dem Speichern ab und stellt die ursprüngliche Reihenfolge wieder her', () => {
  zeige(); ordnen(); const geld = kachel('Geld einfordern');
  fireEvent.keyDown(geld, { key: 'ArrowLeft' }); fireEvent.keyDown(kachel('Geld einfordern'), { key: 'Escape' });
  expect(savePreferences).not.toHaveBeenCalled(); expect(kachel('Zuordnen')).toHaveFocus();
  expect(screen.getAllByRole('group').filter(kachel => kachel.hasAttribute('data-anordnen-feld')).map(kachel => kachel.dataset.anordnenFeld)).toEqual(felder);
});
