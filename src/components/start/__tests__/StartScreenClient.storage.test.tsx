// Isolated rendering of the actual login consumer; the real PIN Action/Auth/DB
// and native browser failures are covered by offline_login_storage.browser.
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {StartScreenClient} from '../StartScreenClient';
import {OFFLINE_DEVICE_STATUS_COPY} from '@/ui/situationCatalog';
const ports=vi.hoisted(()=>({pin:vi.fn(()=>new Promise(()=>{}))}));
vi.mock('@/hooks/usePageView',()=>({usePageView:()=>{}}));
vi.mock('@/hooks/useHydrated',()=>({useHydrated:()=>true}));
vi.mock('next/navigation',()=>({useSearchParams:()=>new URLSearchParams()}));
vi.mock('next/image',()=>({default:()=>null}));
vi.mock('@/app/actions/auth.actions',()=>({loginWithPin:ports.pin}));
vi.mock('@/app/actions/auth',()=>({login:vi.fn()}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();ports.pin.mockClear();});
it('shows the canonical storage warning while the PIN request still starts exactly once',async()=>{
 vi.stubGlobal('indexedDB',undefined);
 render(<StartScreenClient users={[{loginHandle:'TEST-synthetic-handle',fullName:'TEST storage',designation:'TEST',role:'meister',emailLoginAvailable:false}]}/>);
 for(const digit of ['7','6','5','4'])fireEvent.keyDown(window,{key:digit});
 await waitFor(()=>expect(ports.pin).toHaveBeenCalledExactlyOnceWith('TEST-synthetic-handle','7654'));
 expect(screen.getByRole('alert')).toHaveTextContent(OFFLINE_DEVICE_STATUS_COPY.unavailable);
 fireEvent.keyDown(window,{key:'4'});expect(ports.pin).toHaveBeenCalledTimes(1);
});

it('cancels the rejected PIN animation timer when the sign-in screen is closed', async () => {
  vi.stubGlobal('indexedDB', undefined);
  ports.pin.mockResolvedValueOnce({ ok: false, message: 'TEST PIN abgelehnt' });
  const setTimeout = vi.spyOn(window, 'setTimeout');
  const clearTimeout = vi.spyOn(window, 'clearTimeout');
  const { unmount } = render(<StartScreenClient users={[{
    loginHandle: 'TEST-closed-sign-in', fullName: 'TEST Anmeldung',
    designation: 'TEST', role: 'meister', emailLoginAvailable: false,
  }]} />);

  for (const digit of '7654') fireEvent.keyDown(window, { key: digit });
  await screen.findByText('TEST PIN abgelehnt');
  const timerIndex = await waitFor(() => {
    const index = setTimeout.mock.calls.findIndex(([, delay]) => delay === 420);
    expect(index).toBeGreaterThanOrEqual(0);
    return index;
  });
  const animationTimer = setTimeout.mock.results[timerIndex]?.value;

  unmount();
  expect(clearTimeout).toHaveBeenCalledWith(animationTimer);
});

it.each(['G', 'G-1', 'G_1', 'G1000000'])('ignores the stored short code %s when selecting a person', async (shortCode) => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('indexedDB', undefined);
  const legacyUser = {
    loginHandle: 'TEST-mobile-handle', fullName: 'Mobil TEST', shortCode,
    designation: 'TEST', role: 'werkstatt' as const, emailLoginAvailable: false,
  };
  render(<StartScreenClient users={[legacyUser]} />);

  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Wer bist du? Person wählen' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mobil' }));
  for (const digit of '7654') fireEvent.click(screen.getByRole('button', { name: digit }));

  await waitFor(() => expect(ports.pin).toHaveBeenCalledExactlyOnceWith('TEST-mobile-handle', '7654'));
});

it('distinguishes people with the same first name in the picker and on the PIN screen', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('indexedDB', undefined);
  const users = ['Peter Müller', 'Peter Schmidt', 'Anna Braun'].map((fullName, index) => ({
    fullName, loginHandle: `TEST-person-${index}`, designation: 'TEST',
    role: 'werkstatt' as const, emailLoginAvailable: false,
  }));
  render(<StartScreenClient users={users} />);

  fireEvent.click(screen.getByRole('button', { name: 'Wer bist du? Person wählen' }));
  const picker = within(screen.getByRole('dialog'));
  expect(picker.getByRole('button', { name: 'Peter Müller' })).toBeVisible();
  expect(picker.getByRole('button', { name: 'Anna' })).toBeVisible();
  fireEvent.click(picker.getByRole('button', { name: 'Peter Schmidt' }));
  expect(screen.getByRole('heading', { name: /Peter Schmidt$/ })).toBeVisible();
  for (const digit of '7654') fireEvent.click(screen.getByRole('button', { name: digit }));

  await waitFor(() => expect(ports.pin).toHaveBeenCalledExactlyOnceWith('TEST-person-1', '7654'));
});
