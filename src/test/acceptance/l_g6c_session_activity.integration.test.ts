// @vitest-environment node
// Real authorization and settings in an isolated TEST tenant; only wall time is controlled.
import { randomInt, randomUUID } from 'node:crypto';
import { sql as query } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const tenant = vi.hoisted(() => 'TEST-ablauf-' + globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant', () => ({ KREILE_TENANT_SLUG: tenant }));

const tabletClock = vi.hoisted(() => ({ serverAt: undefined as number | undefined }));
vi.mock('@/db', async importOriginal => {
  const actual = await importOriginal<typeof import('@/db')>();
  // Only the clock column is controlled. The authorization query still runs in PostgreSQL.
  const db = new Proxy(actual.db, {
    get(target, key, receiver) {
      const member = Reflect.get(target, key, receiver);
      const serverAt = tabletClock.serverAt;
      if (key !== 'select' || serverAt === undefined) return member;
      return (fields?: Parameters<typeof actual.db.select>[0]) => {
        if (!fields) return target.select();
        if (!('serverAt' in fields) || !('inactivitySettings' in fields)) return target.select(fields);
        return target.select({ ...fields, serverAt: query<number>`${serverAt}::double precision` });
      };
    },
  });
  return { ...actual, db };
});

import { customerFixture, intakeOrderFixture } from '../../../e2e/ablauf/orderFixture';
import { createFixture, full, sql, withRequest, withSession } from '../../../e2e/ablauf/replayHarness';
import { cookies } from 'next/headers';
import { NextRequest } from 'next/server';
import { getAuthorizationSnapshotAction, loginWithPin, recordAppSessionActivity } from '@/app/actions/auth.actions';
import { logout } from '@/app/actions/auth';
import { getIntakeDraftsAction, saveIntakeDraftAction } from '@/app/actions/eingang.actions';
import { replayOfflineWorkshopAction } from '@/app/actions/offlineWorkshop.actions';
import { getLiveOrderCardAction, transitionWareneingangToGalvanikAction } from '@/app/actions/orders.actions';
import { saveManagedUserAction } from '@/app/actions/settings.actions';
import type { PendingPhysicalWorkshopOriginal } from '@/lib/offline/pendingStore';
import { CACHE_SCOPE_COOKIE } from '@/lib/offline/cacheScopeMarker';
import { appSessionReadScope, COOKIE_NAME, readAppSession } from '@/lib/server/appSession';
import { offlinePartition } from '@/lib/server/offlinePartition';
import { createPinLoginHandle } from '@/lib/server/pinLoginHandle';
import { resolveAuthorization } from '@/lib/server/authorization';
import { proxy } from '@/proxy';

const replayUrl = process.env.DATABASE_URL;
if (!replayUrl || replayUrl !== process.env.H18_EXPECTED_DATABASE_URL || new URL(replayUrl).hostname !== '127.0.0.1') {
  throw new Error('TEST_INACTIVITY_DEDICATED_LOOPBACK_REQUIRED');
}

const desktopAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15';

it('continues a real mobile login across requests and revokes it at PIN change', async () => {
  const actor = await createFixture(['auftraege'], 'meister');
  const manager = await createFixture(['einstellungen', 'logins']);
  const pin = randomInt(1000, 10000);
  const account = { userId: actor.actorId, fullName: 'TEST Handy', shortCode: 'HY', designation: 'TEST Handy', active: true };
  expect(await withSession(manager, () => saveManagedUserAction({ ...account, pin: String(pin) }))).toMatchObject({ code: 'OK' });
  const handle = createPinLoginHandle(actor.actorId);
  const browser = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile' };
  const day = 86_400_000;
  const hour = 3_600_000;
  const { cookie, issuedAt } = await withRequest('', async () => {
    expect(await loginWithPin(handle, String(pin))).toMatchObject({ ok: true });
    const result = await readAppSession();
    if (!result.ok) throw Error('TEST_PIN_SESSION_MISSING');
    expect(result.session).toMatchObject({
      device: 'handy',
      handySliding: true,
      expiresAt: result.session.issuedAt + 30 * day,
      pinFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(await resolveAuthorization()).toMatchObject({ ok: true });
    const credential = (await cookies()).get(COOKIE_NAME)?.value;
    if (!credential) throw Error('TEST_PIN_SESSION_MISSING');
    return { cookie: COOKIE_NAME + '=' + credential, issuedAt: result.session.issuedAt };
  }, false, browser);

  const halfwayAt = issuedAt + 15 * day;
  const renewedAt = halfwayAt + hour;
  const renewedExpiresAt = renewedAt + 30 * day;
  let renewedCookie = cookie;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(halfwayAt);
  try {
    const halfwayResponse = await proxy(new NextRequest('http://127.0.0.1/start', { headers: { ...browser, cookie } }));
    expect(halfwayResponse.cookies.getAll().some(({ name }) => name.startsWith('kreile_app_handy_lease_'))).toBe(false);
    clock.mockReturnValue(renewedAt);
    const response = await proxy(new NextRequest('http://127.0.0.1/start', { headers: { ...browser, cookie } }));
    expect(response.cookies.get(COOKIE_NAME)).toBeUndefined();
    const lease = response.cookies.getAll().find(({ name }) => name.startsWith('kreile_app_handy_lease_'));
    if (!lease) throw Error('TEST_HANDY_LEASE_MISSING');
    expect(lease).toMatchObject({ httpOnly: true, expires: new Date(renewedExpiresAt) });
    renewedCookie = `${cookie}; ${lease.name}=${lease.value}`;
    expect(await withRequest(renewedCookie, readAppSession, false, browser)).toMatchObject({
      ok: true, session: { issuedAt, expiresAt: renewedExpiresAt },
    });
    clock.mockReturnValue(issuedAt + 30 * day + hour);
    expect(await withRequest(renewedCookie, resolveAuthorization, false, browser)).toMatchObject({ ok: true });
    expect(await withRequest(cookie, resolveAuthorization, false, browser)).toMatchObject({ ok: false, reason: 'INVALID_SESSION' });
    expect(await withRequest(`${lease.name}=${lease.value}`, resolveAuthorization, false, browser)).toMatchObject({ ok: false, reason: 'NO_SESSION' });
    clock.mockReturnValue(renewedExpiresAt + hour);
    expect(await withRequest(renewedCookie, resolveAuthorization, false, browser)).toMatchObject({ ok: false, reason: 'INVALID_SESSION' });
  } finally {
    clock.mockRestore();
  }

  const nextPin = String(pin === 9999 ? 1000 : pin + 1);
  expect(await withSession(manager, () => saveManagedUserAction({ ...account, pin: nextPin }))).toMatchObject({ code: 'OK' });
  const revocationClock = vi.spyOn(Date, 'now').mockReturnValue(renewedAt + hour);
  try {
    expect(await withRequest(renewedCookie, resolveAuthorization, false, browser)).toMatchObject({ ok: false, reason: 'INVALID_SESSION' });
  } finally {
    revocationClock.mockRestore();
  }
});

it('expires a tablet session and resumes the same login’s saved draft and original', async () => {
  const actor = await createFixture(['auftraege', 'eingang'], 'meister');
  const other = await createFixture(['auftraege', 'eingang'], 'werkstatt');
  const manager = await createFixture(['einstellungen', 'logins']);
  const pin = String(randomInt(1000, 10000));
  const managed = await withSession(manager, () => saveManagedUserAction({
    userId: actor.actorId, fullName: 'TEST Sitzung', shortCode: 'V6', designation: 'TEST Tablet', active: true, pin,
  }));
  expect(managed).toMatchObject({code:'OK'});
  const [standard] = await sql<{minutes:number}[]>`SELECT private.s16d_inaktivitaet_standard() AS minutes`;
  expect(await withSession(full, () => getAuthorizationSnapshotAction())).toMatchObject({
    ok:true, data:{inactivity:{minutes:standard.minutes}},
  });
  await sql`INSERT INTO public.company_settings (id, tenant_id, company_name, material_aufschlag_prozent,
    lager_regelversion, inaktivitaet_abmelden_minuten, inaktivitaet_abmelden_geraete, inaktivitaet_abmelden_rollen)
    VALUES (${randomUUID()}::uuid, ${tenant}, 'TEST Sitzung', 0, 'TEST-G6C', 60, '{"tablet":2}'::jsonb, '{"meister":3}'::jsonb)`;
  const customerId = await customerFixture('TEST Inaktivität');
  const created = await intakeOrderFixture('TEST Inaktivität', customerId);
  const orderId = created.receipt.orderId;
  const card = await withSession(full, () => getLiveOrderCardAction({orderId}));
  if (card.code !== 'OK') throw Error('TEST_INACTIVITY_ORDER_NOT_READABLE');
  const moved = await withSession(full, () => transitionWareneingangToGalvanikAction({
    orderId, expectedVersion: card.data.card.version, clientEventId: randomUUID(),
  }));
  if (moved.code !== 'OK') throw Error('TEST_INACTIVITY_ORDER_NOT_READY');
  const commandId = randomUUID();
  const partition = offlinePartition({tenantId: tenant, userId: actor.actorId});
  const orderReceipts = () => sql`SELECT id, user_id::text FROM public.events WHERE tenant_id=${tenant}
    AND client_event_id=${commandId}::uuid AND event_type='ORDER_ITEM_FINISHED_CHANGED_V1'`;

  const handle = createPinLoginHandle(actor.actorId);
  await withRequest('', async () => {
    expect(await loginWithPin(handle, pin, 'tablet')).toMatchObject({ok:true});
    const initial = await readAppSession();
    if (!initial.ok) throw Error('TEST_ACTUAL_TABLET_LOGIN_REQUIRED');
    const original = initial.session;
    expect(original).toMatchObject({userId:actor.actorId, device:'tablet'});
    const now = original.issuedAt;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    tabletClock.serverAt = now;
    try {
      const store = await cookies();
      const token = store.get(COOKIE_NAME)!.value;
      const scope = appSessionReadScope(token, original);
      expect(await getAuthorizationSnapshotAction()).toMatchObject({ ok: true,
        data: { inactivity: { expiresAt: now + 120_000, lastSeen: now, minutes: 2, sessionScope: scope } } });
      const draftId = randomUUID();
      const payload = { clientKey: draftId, text: 'TEST Entwurf auf dem Tablet' };
      const draft = { id: draftId, art: 'eingang', payload, zuletzt_feld: 'text' };
      const saved = await saveIntakeDraftAction({ id: draftId, art: 'eingang', payload,
        lastField: 'text', expectedVersion: null, clientEventId: randomUUID() });
      expect(saved).toMatchObject({ code: 'OK', drafts: [draft] });

      tabletClock.serverAt = now + 45_000;
      clock.mockReturnValue(now + 60_000);
      expect(await recordAppSessionActivity('f'.repeat(64))).toEqual({code:'EXPIRED'});
      expect(await recordAppSessionActivity(scope)).toMatchObject({ code: 'OK',
        inactivity: { expiresAt: now + 165_000, lastSeen: now + 45_000, serverAt: now + 45_000, sessionScope:scope } });
      const refreshed = await readAppSession();
      if (!refreshed.ok) throw new Error('TEST signed session unavailable');
      expect(refreshed.session.expiresAt).toBe(original.expiresAt);
      expect(refreshed.session.lastSeen).toBe(now + 45_000);
      expect(store.get(COOKIE_NAME)?.value).toBe(token);
      expect(store.get('kreile_app_activity_' + scope)?.value).toBeTruthy();
      tabletClock.serverAt = now + 120_000;
      clock.mockReturnValue(now + 120_000);
      const renewedToken = store.get(COOKIE_NAME)!.value;
      store.set(CACHE_SCOPE_COOKIE, 'TEST-browser-marker-already-changed');
      expect(await logout({ sessionScope: scope })).toMatchObject({
        ok: false, code: 'ACTIVE', inactivity: { expiresAt: now + 165_000, sessionScope: scope },
      });
      expect(store.get(COOKIE_NAME)?.value).toBe(renewedToken);
      expect(store.get(CACHE_SCOPE_COOKIE)?.value).toBe('TEST-browser-marker-already-changed');

      const pending: PendingPhysicalWorkshopOriginal = {
        id: commandId, kind: 'workshop', itemId: orderId, command: 'item.finished',
        deviceCapturedAt: new Date(now + 47_000).toISOString(), notBefore: new Date(now + 57_000).toISOString(),
        input: {orderId, itemId: created.receipt.items[0].id, expectedVersion: moved.receipt.aggregateVersion,
          clientEventId: commandId, finished: true},
      };
      tabletClock.serverAt = now + 165_000;
      clock.mockReturnValue(now + 165_000);
      const expiredToken = store.get(COOKIE_NAME)!.value;
      expect(await getAuthorizationSnapshotAction()).toMatchObject({ ok: false });
      expect(await recordAppSessionActivity(scope)).toEqual({ code: 'EXPIRED' });
      expect(await getIntakeDraftsAction()).toMatchObject({ code: 'UNAUTHENTICATED' });
      expect(await replayOfflineWorkshopAction(partition, pending)).toEqual({code:'UNAUTHENTICATED'});
      expect(store.get(COOKIE_NAME)?.value).toBe(expiredToken);
      const staleStart = await proxy(new NextRequest('http://127.0.0.1/start', {
        headers: {cookie: `${COOKIE_NAME}=${expiredToken}`, 'user-agent': desktopAgent},
      }));
      expect(staleStart.status).toBe(200);
      expect(staleStart.headers.get('location')).toBeNull();
      await withSession(other, async () => {
        expect(await replayOfflineWorkshopAction(partition, pending)).toEqual({code:'FORBIDDEN'});
        expect(await getIntakeDraftsAction()).toEqual({code:'OK',drafts:[]});
      });
      expect(await orderReceipts()).toEqual([]);
      expect(await logout({ sessionScope: scope })).toMatchObject({ ok: true });
      expect(store.get(COOKIE_NAME)?.value).toBe(expiredToken);
      expect(await getAuthorizationSnapshotAction()).toMatchObject({ ok: false });
      expect(await getIntakeDraftsAction()).toMatchObject({ code: 'UNAUTHENTICATED' });

      await withRequest('', async () => {
        expect(await loginWithPin(handle, pin, 'tablet')).toMatchObject({ok:true});
        const newStore = await cookies();
        const newToken = newStore.get(COOKIE_NAME)?.value;
        expect(newToken).toBeTruthy();
        expect(newToken).not.toBe(expiredToken);
        expect(await logout({ sessionScope: scope })).toEqual({ ok: false, code: 'SESSION_CHANGED' });
        expect(newStore.get(COOKIE_NAME)?.value).toBe(newToken);
        expect(await getIntakeDraftsAction()).toEqual(saved);
        const applied = await replayOfflineWorkshopAction(partition, structuredClone(pending));
        expect(applied.code).toBe('OK');
        if (applied.code !== 'OK' || !('offlineReceipt' in applied)) throw Error('TEST_INACTIVITY_RECEIPT_REQUIRED');
        expect(applied.offlineReceipt).toMatchObject({scope: partition, clientEventId: commandId, actorId: actor.actorId,
          deviceCapturedAt: pending.deviceCapturedAt});
        expect(await replayOfflineWorkshopAction(partition, structuredClone(pending))).toMatchObject({
          code:'OK', offlineReceipt: applied.offlineReceipt,
        });
        expect(await orderReceipts()).toEqual([{id: applied.offlineReceipt.eventId, user_id: actor.actorId}]);
      }, false, {'user-agent':desktopAgent});
    } finally {
      tabletClock.serverAt = undefined;
      clock.mockRestore();
    }
  }, false, {'user-agent':desktopAgent});
}, 60_000);
