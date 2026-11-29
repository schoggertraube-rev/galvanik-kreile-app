'use client';

import { useEffect, useState } from 'react';
import { getAuthorizationSnapshotAction, recordAppSessionActivity } from '@/app/actions/auth.actions';
import { hasCacheScopeMarker, readCacheScopeMarker } from '@/lib/offline/cacheScopeMarker';
import { logoutWithReadCleanup } from '@/lib/offline/logoutWithReadCleanup';
import { captureIdleClock, makeConfirmedIdleClock, readPendingShellMetadata, rememberPendingShellDeadline, remainingIdleClock } from '@/lib/offline/pendingStore';
import { INACTIVITY_COPY } from '@/ui/inaktivitaetTexte';
import { LOGOUT_RESPONSE_TIMEOUT_MS, type SessionInactivity } from './sessionInactivity';

const maxTimerDelayMs = 2 ** 31 - 1;

export function useSessionInactivity(initial: SessionInactivity | undefined): boolean {
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    if (!initial) return;
    let windowState = initial;
    let clockOffset = Math.max(windowState.serverAt ?? 0, Date.now()) - performance.now();
    let timer: number | undefined;
    let logoutWait: AbortController | undefined;
    let disposed = false;
    let expiring = false;
    let recording = false;
    const root = document.documentElement;
    const scope = root.dataset.offlineScope;
    const loginScope = initial.sessionScope;
    const offlineEnabled = root.getAttribute('data-offline-24h') === 'enabled';
    let checkingCache = offlineEnabled;
    const sameLogin = () => Boolean(loginScope && root.dataset.offlineLoginScope === loginScope
      && readCacheScopeMarker() === loginScope);
    const replacedLogin = () => loginScope && (hasCacheScopeMarker() && !hasCacheScopeMarker(loginScope)
      || root.dataset.offlineLoginScope && root.dataset.offlineLoginScope !== loginScope);

    const readOfflineTime = async () => {
      if (!scope || !loginScope) return null;
      try {
        const state = await readPendingShellMetadata(scope, loginScope);
        if (state.code !== 'OK' || state.metadata.scope !== loginScope) return null;
        const deadline = state.metadata.idleDeadline;
        if (!deadline || !('serverAt' in deadline)) return null;
        // More recent server data may shorten the lease without restarting its clock.
        const expiresAt = windowState.serverAt !== undefined && windowState.serverAt >= deadline.serverAt
          ? Math.min(deadline.expiresAt, deadline.localAt + windowState.expiresAt - deadline.serverAt)
          : deadline.expiresAt;
        return remainingIdleClock({ ...deadline, expiresAt });
      } catch {
        console.error('[OFFLINE_SHELL_DEADLINE_READ_FAILED]');
        return null;
      }
    };

    const applyServerTime = (current: SessionInactivity, started: ReturnType<typeof captureIdleClock>) => {
      windowState = current;
      clockOffset = (current.serverAt ?? Date.now()) - performance.now();
      if (!scope || !loginScope || current.sessionScope !== loginScope || root.dataset.offlineLoginScope !== loginScope
        || !offlineEnabled || current.serverAt === undefined) return;
      const deadline = makeConfirmedIdleClock(current.serverAt, current.expiresAt, started);
      const remaining = remainingIdleClock(deadline);
      if (!deadline || remaining === null) return;
      clockOffset = current.expiresAt - remaining - performance.now();
      void rememberPendingShellDeadline(scope, loginScope, deadline)
        .catch(() => console.error('[OFFLINE_SHELL_DEADLINE_WRITE_FAILED]'));
    };
    const serverNow = () => performance.now() + clockOffset;

    const expire = async () => {
      if (disposed || expiring || replacedLogin()) return;
      expiring = true;
      setExpired(true);
      const controller = new AbortController();
      logoutWait = controller;
      const interrupted = new Promise<null>(resolve => {
        controller.signal.addEventListener('abort', () => resolve(null), { once: true });
      });
      const deadline = window.setTimeout(() => controller.abort(), LOGOUT_RESPONSE_TIMEOUT_MS);
      try {
        const started = captureIdleClock();
        const result = await Promise.race([
          logoutWithReadCleanup('inactivity', loginScope, {
            signal: controller.signal,
            readOfflineTime: offlineEnabled && sameLogin() ? readOfflineTime : undefined,
          }),
          interrupted,
        ]);
        if (disposed || replacedLogin()) return;
        if (result?.ok) {
          const query = new URLSearchParams({ message: INACTIVITY_COPY.signedOut(windowState.minutes) });
          window.location.replace(`/start?${query}`);
        } else if (result?.code === 'ACTIVE' && (!offlineEnabled
          || (result.inactivity.sessionScope === loginScope && sameLogin()))) {
          applyServerTime(result.inactivity, started);
          resume();
        } else if (result?.code === 'OFFLINE_ACTIVE' && sameLogin()) {
          clockOffset = windowState.expiresAt - result.remainingMs - performance.now();
          resume();
        } else {
          window.location.replace('/start');
        }
      } catch {
        console.error('[APP_SESSION_INACTIVITY_LOGOUT_FAILED]');
        if (!disposed && !replacedLogin()) window.location.replace('/start');
      } finally {
        window.clearTimeout(deadline);
        logoutWait = undefined;
      }
    };

    function resume() {
      checkingCache = false;
      expiring = false;
      setExpired(false);
      schedule();
    }

    function schedule() {
      window.clearTimeout(timer);
      const remaining = windowState.expiresAt - serverNow();
      const delay = Math.max(0, Math.min(remaining, maxTimerDelayMs));
      timer = window.setTimeout(remaining > maxTimerDelayMs ? schedule : () => void expire(), delay);
    }

    const interact = async (event: Event) => {
      if (!event.isTrusted || disposed || expiring || recording || checkingCache || !navigator.onLine
        || !loginScope || !sameLogin() || !navigator.locks) return;
      const now = serverNow();
      if (now >= windowState.expiresAt) return void expire();
      if (now - windowState.lastSeen < Math.min(30_000, windowState.minutes * 10_000)) return;
      recording = true;
      try {
        await navigator.locks.request('kreile-app-activity:' + loginScope, { ifAvailable: true }, async lock => {
          if (!lock || disposed || expiring || !sameLogin()) return;
          const started = captureIdleClock();
          const result = await recordAppSessionActivity(loginScope);
          if (disposed || !sameLogin()) return;
          if (result.code === 'OK' && result.inactivity.sessionScope === loginScope) {
            applyServerTime(result.inactivity, started);
            schedule();
          } else if (result.code === 'EXPIRED') {
            void expire();
          }
        });
      } catch {
        console.error('[APP_SESSION_ACTIVITY_FAILED]');
      } finally {
        recording = false;
      }
    };

    const openScopedView = async () => {
      setExpired(true);
      const open = (remaining: number) => {
        if (disposed || !sameLogin()) return;
        clockOffset = windowState.expiresAt - remaining - performance.now();
        resume();
      };
      const openCache = async () => {
        const remaining = await readOfflineTime();
        if (remaining !== null) open(remaining);
      };
      try {
        if (!scope || !loginScope || !sameLogin()) return;
        if (!navigator.onLine) {
          await openCache();
          return;
        }
        // An available server may have shortened the deadline since the last offline snapshot.
        const started = captureIdleClock();
        let result: Awaited<ReturnType<typeof getAuthorizationSnapshotAction>>;
        try {
          result = await getAuthorizationSnapshotAction();
        } catch (error) {
          if (!(error instanceof TypeError)) throw error;
          // A connected device can lose its route to the app while a confirmed view is still readable.
          if (!disposed && sameLogin()) await openCache();
          return;
        }
        if (disposed || !sameLogin() || !result.ok || result.data.offlineScope !== scope || result.data.offline24h !== true) return;
        const current = result.data.inactivity;
        if (current?.sessionScope !== loginScope || current.serverAt === undefined) return;
        const deadline = makeConfirmedIdleClock(current.serverAt, current.expiresAt, started);
        const remaining = remainingIdleClock(deadline);
        if (!deadline || remaining === null) return;
        windowState = current;
        void rememberPendingShellDeadline(scope, loginScope, deadline).catch(() => console.error('[OFFLINE_SHELL_DEADLINE_WRITE_FAILED]'));
        open(remaining);
      } catch {
        console.error('[OFFLINE_SHELL_DEADLINE_READ_FAILED]');
      } finally {
        if (!disposed && checkingCache) window.location.replace('/start');
      }
    };
    if (checkingCache) void openScopedView();
    else schedule();
    window.addEventListener('pointerdown', interact, { passive: true });
    window.addEventListener('wheel', interact, { passive: true });
    window.addEventListener('keydown', interact);
    return () => {
      disposed = true;
      logoutWait?.abort();
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', interact);
      window.removeEventListener('wheel', interact);
      window.removeEventListener('keydown', interact);
    };
  }, [initial]);

  return expired;
}
