// @vitest-environment jsdom
// The logout transport is held open to observe the shell before it replies.
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { captureIdleClock } from '@/lib/offline/pendingStore';
import { useSessionInactivity } from '../useSessionInactivity';

const ports = vi.hoisted(() => ({
  logout: vi.fn<(reason: string, scope: string | undefined, wait: {
    signal: AbortSignal; readOfflineTime?: () => Promise<number | null>;
  }) => Promise<unknown>>(() => new Promise(() => {})),
  authorization: vi.fn(),
  readDeadline: vi.fn(),
  rememberDeadline: vi.fn(async () => {}),
}));
vi.mock('@/lib/offline/logoutWithReadCleanup', () => ({ logoutWithReadCleanup: ports.logout }));
vi.mock('@/app/actions/auth.actions', () => ({
  getAuthorizationSnapshotAction: ports.authorization, recordAppSessionActivity: vi.fn(),
}));
vi.mock('@/lib/offline/pendingStore', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/offline/pendingStore')>(),
  readPendingShellMetadata: ports.readDeadline,
  rememberPendingShellDeadline: ports.rememberDeadline,
}));

afterEach(() => {
  vi.clearAllMocks();
  ports.authorization.mockReset();
  ports.readDeadline.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  const root = document.documentElement;
  root.removeAttribute('data-offline-24h');
  delete root.dataset.offlineScope;
  delete root.dataset.offlineLoginScope;
  document.cookie = 'kreile_offline_cache_scope=; Max-Age=0; Path=/';
});

const sessionScope = 'a'.repeat(64);
const offlineScope = 'test-device';

function enableOfflineView() {
  document.documentElement.setAttribute('data-offline-24h', 'enabled');
  document.documentElement.dataset.offlineScope = offlineScope;
  document.documentElement.dataset.offlineLoginScope = sessionScope;
  document.cookie = `kreile_offline_cache_scope=${sessionScope}; Path=/`;
}

function observeNavigation() {
  const browser = window;
  const replace = vi.fn();
  vi.stubGlobal('window', {
    location: { replace },
    setTimeout: browser.setTimeout.bind(browser), clearTimeout: browser.clearTimeout.bind(browser),
    addEventListener: browser.addEventListener.bind(browser), removeEventListener: browser.removeEventListener.bind(browser),
  });
  return replace;
}

it('keeps a mobile session open when its deadline exceeds one browser timer', async () => {
  vi.useFakeTimers();
  const timeout = vi.spyOn(window, 'setTimeout');
  const now = Date.now();
  const minutes = 30 * 24 * 60;
  const initial = { minutes, lastSeen: now, expiresAt: now + minutes * 60_000, serverAt: now, sessionScope };
  const { result } = renderHook(() => useSessionInactivity(initial));
  expect(timeout).toHaveBeenCalledWith(expect.any(Function), 2 ** 31 - 1);
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(result.current).toBe(false);
  expect(ports.logout).not.toHaveBeenCalled();
});

it('keeps an old tab closed when another login replaces its marker during authorization', async () => {
  enableOfflineView();
  let authorize: (value: unknown) => void = () => {};
  ports.authorization.mockReturnValueOnce(new Promise(resolve => { authorize = resolve; }));
  const now = Date.now();
  const initial = { minutes: 60, lastSeen: now, expiresAt: now + 3_600_000, serverAt: now, sessionScope };
  const { result } = renderHook(() => useSessionInactivity(initial));
  expect(result.current).toBe(true);
  document.cookie = `kreile_offline_cache_scope=${'b'.repeat(64)}; Path=/`;
  await act(async () => {
    authorize({ ok: true, data: { offlineScope, offline24h: true, inactivity: initial } });
  });
  expect(result.current).toBe(true);
  expect(ports.rememberDeadline).not.toHaveBeenCalled();
});

it('opens an online view with the newly confirmed shorter deadline', async () => {
  vi.useFakeTimers();
  enableOfflineView();
  const now = Date.now();
  const initial = { minutes: 60, lastSeen: now, expiresAt: now + 3_600_000, serverAt: now, sessionScope };
  ports.readDeadline.mockResolvedValueOnce({code:'OK', metadata:{scope:sessionScope, idleDeadline:{
    localAt:now, monotonicAt:Math.round(performance.timeOrigin+performance.now()), serverAt:now, expiresAt:initial.expiresAt,
  }}});
  ports.authorization.mockResolvedValueOnce({ ok: true, data: {
    offlineScope, offline24h: true, inactivity: { ...initial, minutes: 1, expiresAt: now + 60_000 },
  } });
  const { result } = renderHook(() => useSessionInactivity(initial));
  await act(async () => { await vi.advanceTimersByTimeAsync(59_000); });
  expect(result.current).toBe(false);
  expect(ports.readDeadline).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
  expect(result.current).toBe(true);
  expect(ports.logout).toHaveBeenCalledExactlyOnceWith('inactivity', sessionScope, expect.objectContaining({ signal: expect.any(AbortSignal) }));
});

it('uses the remaining confirmed time when the device has Wi-Fi but cannot contact the app', async () => {
  vi.useFakeTimers();
  enableOfflineView();
  const clock = captureIdleClock();
  if (!clock) throw Error('TEST_READING_CLOCK_REQUIRED');
  const now = Date.now();
  const initial = { minutes: 1, lastSeen: now - 30_000, expiresAt: now + 30_000, serverAt: now - 30_000, sessionScope };
  ports.authorization.mockRejectedValueOnce(new TypeError('TEST network unavailable'));
  ports.readDeadline.mockResolvedValueOnce({ code: 'OK', metadata: { scope: sessionScope, idleDeadline: {
    serverAt: now - 30_000, localAt: clock.localAt - 30_000, monotonicAt: clock.monotonicAt - 30_000,
    expiresAt: now + 30_000,
  } } });
  const { result } = renderHook(() => useSessionInactivity(initial));
  await act(async () => { await vi.advanceTimersByTimeAsync(29_000); });
  expect(result.current).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
  expect(result.current).toBe(true);
});

it('hides the expired shell and opens Start after eight seconds without a logout confirmation', async () => {
  vi.useFakeTimers();
  const replace = observeNavigation();
  let complete: (value: unknown) => void = () => {};
  ports.logout.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
  const now = Date.now();
  const initial = {
    minutes: 1, lastSeen: now, expiresAt: now + 60_000, serverAt: now, sessionScope,
  };
  const { result } = renderHook(() => useSessionInactivity(initial));
  expect(result.current).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(result.current).toBe(true);
  expect(ports.logout).toHaveBeenCalledExactlyOnceWith('inactivity', sessionScope, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  await act(async () => { await vi.advanceTimersByTimeAsync(7_999); });
  expect(replace).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(replace).toHaveBeenCalledExactlyOnceWith('/start');
  expect(ports.logout.mock.calls[0][2].signal.aborted).toBe(true);
  await act(async () => { complete({ ok: true }); });
  expect(replace).toHaveBeenCalledTimes(1);
});

it('keeps a valid offline view of the same login after a gateway failure', async () => {
  vi.useFakeTimers();
  const replace = observeNavigation();
  enableOfflineView();
  const now = Date.now();
  const clock = captureIdleClock();
  if (!clock) throw Error('TEST_READING_CLOCK_REQUIRED');
  const initial = { minutes: 1, lastSeen: now, expiresAt: now + 60_000, serverAt: now, sessionScope };
  ports.authorization.mockResolvedValueOnce({ ok: true, data: { offlineScope, offline24h: true, inactivity: initial } });
  ports.readDeadline.mockResolvedValueOnce({ code: 'OK', metadata: { scope: sessionScope, idleDeadline: {
    serverAt: now + 50_000, localAt: clock.localAt + 50_000, monotonicAt: clock.monotonicAt + 50_000,
    expiresAt: now + 110_000,
  } } });
  ports.logout.mockImplementationOnce(async (_reason, _scope, wait) => ({
    ok: false, code: 'OFFLINE_ACTIVE', remainingMs: await wait.readOfflineTime?.(),
  }));
  const { result } = renderHook(() => useSessionInactivity(initial));
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(ports.readDeadline).toHaveBeenCalledExactlyOnceWith(offlineScope, sessionScope);
  expect(result.current).toBe(false);
  expect(replace).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(49_999); });
  expect(ports.logout).toHaveBeenCalledOnce();
});

it('opens Start without claiming logout when a gateway response has no valid offline reading', async () => {
  vi.useFakeTimers();
  const replace = observeNavigation();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const now = Date.now();
  const initial = { minutes: 1, lastSeen: now, expiresAt: now + 60_000, serverAt: now, sessionScope };
  ports.logout.mockRejectedValueOnce(Error('TEST gateway 503'));
  renderHook(() => useSessionInactivity(initial));
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(replace).toHaveBeenCalledExactlyOnceWith('/start');
});

it('only reopens the view after the server confirms its own renewed deadline', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  let reply: (value: unknown) => void = () => {};
  ports.logout.mockReturnValueOnce(new Promise(resolve => { reply = resolve; }));
  const initial = {
    minutes: 1, lastSeen: now, expiresAt: now + 60_000, serverAt: now, sessionScope,
  };
  const { result } = renderHook(() => useSessionInactivity(initial));
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(result.current).toBe(true);
  await act(async () => { reply({ ok: false, code: 'ACTIVE', inactivity: {
    minutes: 1, lastSeen: now + 45_000, expiresAt: now + 105_000, serverAt: now + 60_000, sessionScope,
  } }); });
  expect(result.current).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(44_000); });
  expect(ports.logout).toHaveBeenCalledOnce();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(result.current).toBe(true);
  expect(ports.logout).toHaveBeenCalledTimes(2);
});

it('does not restart the deadline when retained HTML is opened with an older server timestamp', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const initial = {
    minutes: 1, lastSeen: now - 65_000, expiresAt: now - 5_000, serverAt: now - 60_000, sessionScope,
  };
  const { result } = renderHook(() => useSessionInactivity(initial));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(result.current).toBe(true);
  expect(ports.logout).toHaveBeenCalledExactlyOnceWith('inactivity', sessionScope, expect.objectContaining({ signal: expect.any(AbortSignal) }));
});
