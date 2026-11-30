// @vitest-environment node
import { randomInt, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { expect, it, vi } from 'vitest';

const tenant = vi.hoisted(() => 'TEST-ablauf-' + globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant', () => ({ KREILE_TENANT_SLUG: tenant }));

import { createFixture, sql, withRequest, withSession } from '../../../e2e/ablauf/replayHarness';
import { cookies } from 'next/headers';
import { loginWithPin } from '@/app/actions/auth.actions';
import { changeOwnPinAction, readSettingsAction, saveCompanySettingsAction, saveManagedUserAction } from '@/app/actions/settings.actions';
import { createPinLoginHandle } from '@/lib/server/pinLoginHandle';
import { COOKIE_NAME, readAppSession, SESSION_TTL_MS } from '@/lib/server/appSession';
import { resolveAuthorization } from '@/lib/server/authorization';
import { readActiveStartUsers } from '@/lib/server/startUserRead';
import { SALES_STAGE_FEATURES } from '@/modules/fundament/public';

const browser = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile' };

it('offers a PIN login without a short code and uses its signed person handle', async () => {
  const actor = await createFixture(['auftraege'], 'meister');
  const fullName = 'TEST Handy ohne Kürzel';
  const pin = String(randomInt(1000, 10000));
  const pinHash = await bcrypt.hash(pin, 10);
  const rows = await sql`UPDATE public.app_users SET full_name=${fullName}, kuerzel=NULL, pin_hash=${pinHash}
    WHERE tenant_id=${tenant} AND id=${actor.actorId}::uuid RETURNING id`;
  expect(rows).toHaveLength(1);
  const list = await readActiveStartUsers();
  if (list.code !== 'OK') throw Error('TEST_HANDSET_LIST_UNAVAILABLE');
  const selected = list.users.find(user => user.fullName === fullName);
  if (!selected) throw Error('TEST_HANDSET_PERSON_WITHOUT_SHORT_CODE_MISSING');
  expect(selected).not.toHaveProperty('shortCode');
  expect(await withRequest('', () => loginWithPin(selected.loginHandle, pin), false, browser))
    .toMatchObject({ ok: true, role: 'meister' });
});

const company = {
  companyName: 'TEST HY1 Einstellungen', street: 'TEST Straße 5', zip: '00000', city: 'TEST Ort',
  country: 'Deutschland', taxId: '', iban: 'DE00000000', bic: 'TESTDEFF', bankName: 'TEST Bank',
  paymentTermDays: 14, logoUrl: '/logo.png',
};

it('uses the saved handset duration and switch without replacing tablet settings', async () => {
  const manager = await createFixture(['einstellungen', 'logins']);
  const actor = await createFixture(['auftraege', 'logins'], 'meister');
  const unrelated = await createFixture(['auftraege'], 'meister');
  const input = { userId: actor.actorId, fullName: 'TEST Handy', shortCode: 'HY', designation: '', active: true };
  const pin = String(randomInt(1000, 10000));
  expect(await withSession(manager, () => saveManagedUserAction({ ...input, pin }))).toMatchObject({ code: 'OK' });
  await sql`INSERT INTO public.company_settings
    (id, tenant_id, company_name, material_aufschlag_prozent, lager_regelversion, inaktivitaet_abmelden_geraete)
    VALUES (${randomUUID()}, ${tenant}, ${company.companyName}, 0, 'TEST-HY1', '{"tablet":25}'::jsonb)`;
  await sql`INSERT INTO public.tenant_features ${sql(SALES_STAGE_FEATURES.map(feature => ({
    tenant, feature_id: feature.id, enabled: feature.defaultEnabled,
  })), 'tenant', 'feature_id', 'enabled')}`;

  const setting = { abmelden: false, angemeldet_bleiben_tage: 7 };
  expect(await withSession(unrelated, () => saveCompanySettingsAction({ ...company, handySession: setting })))
    .toMatchObject({ code: 'FORBIDDEN' });
  expect(await withSession(manager, () => saveCompanySettingsAction({ ...company, handySession: setting })))
    .toMatchObject({ code: 'OK' });
  expect(await withSession(manager, readSettingsAction)).toMatchObject({
    code: 'OK', snapshot: { company: { handySession: setting, handyInactivityMinutes: 60 } },
  });
  const [saved] = await sql`SELECT inaktivitaet_abmelden_geraete AS devices
    FROM public.company_settings WHERE tenant_id=${tenant}`;
  expect(saved.devices).toEqual({ tablet: 25, handy: setting });

  const handle = createPinLoginHandle(actor.actorId);
  const loginOnPhone = () => withRequest('', async () => {
    expect(await loginWithPin(handle, pin)).toMatchObject({ ok: true });
    const signed = await readAppSession();
    if (!signed.ok) throw Error('TEST_HANDSET_SESSION_MISSING');
    expect(signed.session.expiresAt - signed.session.issuedAt).toBe(7 * 86_400_000);
    return COOKIE_NAME + '=' + (await cookies()).get(COOKIE_NAME)!.value;
  }, false, browser);

  const [past] = await sql<{ issued_at: number }[]>`SELECT
    floor(extract(epoch FROM statement_timestamp() - interval '61 minutes') * 1000)::double precision AS issued_at`;
  // Backdate this TEST actor and issue a real credential before enabling inactivity sign-out.
  await sql`UPDATE public.app_users SET updated_at=${new Date(past.issued_at - 1000).toISOString()}::timestamptz
    WHERE tenant_id=${tenant} AND id=${actor.actorId}::uuid`;
  const loginClock = vi.spyOn(Date, 'now').mockReturnValue(past.issued_at);
  const agedCookie = await loginOnPhone().finally(() => loginClock.mockRestore());
  const readAgedSession = () => withRequest(agedCookie, resolveAuthorization, false, browser);
  expect(await readAgedSession()).toMatchObject({ ok: true });

  expect(await withSession(manager, () => saveCompanySettingsAction({
    ...company, handySession: { ...setting, abmelden: true },
  }))).toMatchObject({ code: 'OK' });
  expect(await readAgedSession()).toMatchObject({ ok: false, reason: 'INVALID_SESSION', message: 'AUTH_SESSION_INACTIVE' });
  const browserCookie = await loginOnPhone();

  await withRequest('', async () => {
    expect(await loginWithPin(handle, pin)).toMatchObject({ ok: true });
    const desktop = await readAppSession();
    if (!desktop.ok) throw Error('TEST_DESKTOP_SESSION_MISSING');
    expect(desktop.session.expiresAt - desktop.session.issuedAt).toBe(SESSION_TTL_MS);
    expect(desktop.session.handySliding).toBeUndefined();
  }, false, { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64)' });

  async function refreshOnPhone(cookie: string, save: () => Promise<{ code: string }>) {
    return withRequest(cookie, async () => {
      const result = await save();
      expect(result).toMatchObject({ code: 'OK' });
      expect(result).not.toHaveProperty('sessionPinFingerprint');
      const session = await readAppSession();
      if (!session.ok) throw Error('TEST_REFRESHED_HANDSET_SESSION_MISSING');
      expect(session.session).toMatchObject({ handySliding: true, device: 'handy' });
      expect(session.session.expiresAt - session.session.issuedAt).toBe(7 * 86_400_000);
      expect(await resolveAuthorization()).toMatchObject({ ok: true });
      return COOKIE_NAME + '=' + (await cookies()).get(COOKIE_NAME)!.value;
    }, false, browser);
  }
  const profileCookie = await refreshOnPhone(browserCookie, () => saveManagedUserAction({ ...input, fullName: 'TEST Handy neu', pin: null }));
  const nextPin = Number(pin) === 9999 ? '1000' : String(Number(pin) + 1);
  const ownPinCookie = await refreshOnPhone(profileCookie, () => changeOwnPinAction({ pin: nextPin }));
  expect(await withRequest(profileCookie, resolveAuthorization, false, browser))
    .toMatchObject({ ok: false, reason: 'INVALID_SESSION' });
  const managedPinCookie = await refreshOnPhone(ownPinCookie, () => saveManagedUserAction({ ...input, pin }));
  expect(await withRequest(ownPinCookie, resolveAuthorization, false, browser))
    .toMatchObject({ ok: false, reason: 'INVALID_SESSION' });

  expect(await withSession(manager, () => saveManagedUserAction({ ...input, pin: null, active: false })))
    .toMatchObject({ code: 'OK' });
  expect(await withRequest(managedPinCookie, resolveAuthorization, false, browser))
    .toMatchObject({ ok: false, reason: 'INVALID_SESSION' });
});
