/**
 * appSession.test.ts
 *
 * Datenbankfreie Unit-Tests für den kanonischen App-Session-Vertrag.
 * Kein Netzwerk, keine echten Secrets, keine Supabase-Verbindung.
 *
 * Abgedeckte Szenarien:
 *  1. Gültiger Token – signAppSession + verifyAppSessionToken
 *  2. Manipulierte Payload (Signatur-Mismatch)
 *  3. Falsche Signaturlänge → INVALID_SIGNATURE
 *  4. Abgelaufene Session → EXPIRED
 *  5. Falscher Tenant → INVALID_TENANT
 *  6. MALFORMED-Token (kein Punkt-Separator)
 *  7. Cookie-Konfiguration: COOKIE_NAME und SESSION_TTL_MS
 *  8. readAppSession() mit gemocktem Cookie: kein Cookie → NO_COOKIE
 *  9. readAppSession() mit gültigem Token → AppSession
 * 10. readAppSession() mit manipulierter Signatur → INVALID_SIGNATURE
 * 11. readAppSession() mit abgelaufenem Token → EXPIRED
 * 12. readAppSession() mit falschem Tenant → INVALID_TENANT
 */

import { KREILE_TENANT_SLUG } from "@/lib/tenant";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getSecretKey,
  appSessionReadScope,
  clearAppSession,
  readAppSession,
  readAppSessionCredential,
  renewAppSessionActivity,
  renewedHandyLease,
  setAppSession,
  signAppSession,
  verifyAppSessionToken,
  COOKIE_NAME,
  SESSION_TTL_MS,
  type AppSession,
} from "@/lib/server/appSession";
import { readSessionInactivity } from '@/lib/auth/sessionInactivity';

// ─── Testschlüssel ─────────────────────────────────────────────────────────
const TEST_SECRET = "test-secret-only-for-unit-tests-not-production";

// ─── Mocks (vi.hoisted → verfügbar in vi.mock-Factories) ─────────────────
const { mockCookieGet, mockCookieSet, mockCookieDelete } = vi.hoisted(() => ({
  mockCookieGet: vi.fn(),
  mockCookieSet: vi.fn(),
  mockCookieDelete: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({
    get: mockCookieGet,
    set: mockCookieSet,
    delete: mockCookieDelete,
  }),
  headers: vi.fn().mockResolvedValue(new Headers({ 'user-agent': 'Macintosh Safari' })),
}));

// APP_SESSION_SECRET auf Testschlüssel setzen
process.env.APP_SESSION_SECRET = TEST_SECRET;

describe("mandatory session secret",()=>{
  it.each(["development","test","production"] as const)("refuses an absent secret in %s",environment=>{
    vi.stubEnv("NODE_ENV",environment);
    vi.stubEnv("APP_SESSION_SECRET",undefined);
    try{expect(()=>getSecretKey()).toThrow();}
    finally{vi.unstubAllEnvs();}
  });
  it("uses the explicitly supplied isolated test secret",()=>{expect(getSecretKey()).toBe(TEST_SECRET);});
});


// ─── Hilfsfunktion ──────────────────────────────────────────────────────────
function makeSession(overrides?: Partial<AppSession>): AppSession {
  const now = Date.now();
  return {
    userId: "user-123",
    tenantId: KREILE_TENANT_SLUG,
    role: "werkstatt",
    displayName: "Hans Meister",
    issuedAt: now - 1000,
    expiresAt: now + 60 * 60 * 1000,
    ...overrides,
  };
}

describe('anmeldegebundene Abmeldung', () => {
  it('beendet nur dieselbe Anmeldung, auch wenn der Browser die Antwort später erhält', async () => {
    const now = Date.now();
    const expiresAt = now + 60_000;
    const scope = 'a'.repeat(64);
    const session = makeSession({ readScope: scope, issuedAt: now - 120_000, lastSeen: now - 61_000, expiresAt });
    const jar = new Map([[COOKIE_NAME, signAppSession(session, TEST_SECRET)]]);
    const store = { get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { value };
    } };
    mockCookieGet.mockReset().mockImplementation(store.get);
    mockCookieSet.mockReset().mockImplementation((name: string, value: string) => jar.set(name, value));

    const activityName = 'kreile_app_activity_' + scope;
    const inactivity = readSessionInactivity(session, { minutes: 5 });
    expect(await renewAppSessionActivity({ ...session, sessionScope: scope }, { ...inactivity, serverAt: now })).not.toBeNull();
    const [activityCookie, delayedActivity] = mockCookieSet.mock.calls[0];
    expect(activityCookie).toBe(activityName);
    jar.delete(activityName);
    mockCookieSet.mockClear();

    await clearAppSession(scope);

    const logoutName = 'kreile_app_logout_' + scope;
    expect(mockCookieSet).toHaveBeenCalledExactlyOnceWith(logoutName, expect.stringMatching(/^[a-f0-9]{64}$/),
      expect.objectContaining({ expires: new Date(expiresAt), httpOnly: true, path: '/' }));
    expect(mockCookieDelete).not.toHaveBeenCalled();
    const [, terminal] = mockCookieSet.mock.calls[0];
    expect(readAppSessionCredential(store, now)).toEqual({ ok: false, reason: 'NO_COOKIE' });
    jar.set(activityName, delayedActivity);
    expect(readAppSessionCredential(store, now)).toEqual({ ok: false, reason: 'NO_COOKIE' });

    const newLogin = makeSession({ userId: session.userId, readScope: 'b'.repeat(64) });
    jar.delete(logoutName);
    jar.set(COOKIE_NAME, signAppSession(newLogin, TEST_SECRET));
    jar.set(logoutName, terminal);
    expect(readAppSessionCredential(store, now)).toMatchObject({ ok: true, session: { readScope: newLogin.readScope } });

    await clearAppSession(scope);
    expect(mockCookieSet).toHaveBeenCalledTimes(1);
    jar.set('kreile_app_logout_' + newLogin.readScope, terminal);
    expect(readAppSessionCredential(store, now)).toMatchObject({ ok: true, session: { readScope: newLogin.readScope } });
  });
});

describe('signed inactivity and offline reading partition', () => {
  beforeEach(() => {
    mockCookieGet.mockReset();
    mockCookieSet.mockReset();
  });

  it('acknowledges an interaction without extending the fixed end or changing the reading partition', async () => {
    const now = Date.now();
    const session = makeSession({ issuedAt: now - 120_000, lastSeen: now - 61_000, device: 'tablet' });
    const token = signAppSession(session, TEST_SECRET);
    const sessionScope = appSessionReadScope(token, session);
    const jar = new Map([[COOKIE_NAME, token]]);
    mockCookieGet.mockImplementation((name: string) => jar.has(name) ? { value: jar.get(name) } : undefined);

    const settings = { devices: { tablet: 5 } };
    const serverAt = now - 234;
    const renewed = await renewAppSessionActivity({ ...session, sessionScope }, { ...readSessionInactivity(session, settings), serverAt });
    expect(renewed).toMatchObject({ minutes: 5, sessionScope, lastSeen: serverAt, serverAt });
    expect(mockCookieSet).toHaveBeenCalledOnce();
    const [cookie, activity, options] = mockCookieSet.mock.calls[0];
    expect(cookie).toBe('kreile_app_activity_' + sessionScope);
    expect(options).toMatchObject({ httpOnly: true, expires: new Date(session.expiresAt) });
    jar.set(cookie, activity);
    expect(jar.get(COOKIE_NAME)).toBe(token);
    expect(await readAppSession()).toMatchObject({ ok: true, session: { ...session, lastSeen: renewed?.lastSeen } });

    const nextLogin = makeSession({ userId:'other-login', issuedAt:now-10 });
    const nextToken = signAppSession(nextLogin, TEST_SECRET);
    jar.set(COOKIE_NAME, nextToken);
    jar.set('kreile_app_activity_' + appSessionReadScope(nextToken, nextLogin), activity);
    expect(await readAppSession()).toEqual({ ok:true, session:nextLogin });
    jar.delete(COOKIE_NAME);
    expect(await readAppSession()).toEqual({ ok:false, reason:'NO_COOKIE' });
  });

  it('refuses to renew an idle session or a different actor before writing the cookie', async () => {
    const now = Date.now();
    const session = makeSession({ issuedAt: now - 120_000, lastSeen: now - 65_000, device: 'tablet' });
    const token = signAppSession(session, TEST_SECRET);
    const identity = { ...session, sessionScope: appSessionReadScope(token, session) };
    mockCookieGet.mockImplementation((name: string) => name === COOKIE_NAME ? { value: token } : undefined);

    const expired = { ...readSessionInactivity(session, { minutes: 1 }), serverAt: now };
    expect(await renewAppSessionActivity(identity, expired)).toBeNull();
    const active = { ...readSessionInactivity(session, { minutes: 5 }), serverAt: now };
    expect(await renewAppSessionActivity({ ...identity, userId: 'test-other-login' }, active)).toBeNull();
    expect(await renewAppSessionActivity({ ...identity, sessionScope: 'f'.repeat(64) }, active)).toBeNull();
    expect(mockCookieSet).not.toHaveBeenCalled();
  });

  it('retains a tablet classification during a cookie refresh only for the same login', async () => {
    const session = makeSession({ device: 'tablet' });
    const fixed = signAppSession(session, TEST_SECRET);
    mockCookieGet.mockImplementation((name: string) => name === COOKIE_NAME ? { value: fixed } : undefined);
    await setAppSession(makeSession());
    expect(verifyAppSessionToken(mockCookieSet.mock.calls[0][1], TEST_SECRET))
      .toMatchObject({ ok: true, session: { device: 'tablet' } });
    await setAppSession(makeSession({ userId: 'different-login' }));
    const fixedWrites = mockCookieSet.mock.calls.filter(([name]) => name === COOKIE_NAME);
    expect(verifyAppSessionToken(fixedWrites[1][1], TEST_SECRET))
      .toMatchObject({ ok: true, session: { device: 'desktop' } });
  });

  it('continues a renewed handset after the fixed cookie expires and rejects delayed responses after login and logout', async () => {
    const issuedAt = Date.now() - 1000;
    const day = 24 * 60 * 60 * 1000;
    const browser = new Map<string, string>();
    const store = {
      get: (name: string) => browser.has(name) ? { value: browser.get(name)! } : undefined,
      getAll: () => [...browser].map(([name, value]) => ({ name, value })),
    };
    mockCookieGet.mockImplementation(store.get);
    mockCookieSet.mockImplementation((cookie: string | { name: string; value: string }, value: string) => {
      if (typeof cookie === 'string') browser.set(cookie, value);
      else browser.set(cookie.name, cookie.value);
    });
    mockCookieDelete.mockImplementation((name: string) => browser.delete(name));
    const settings = async () => ({ minutes: 60 });
    await setAppSession(makeSession({ issuedAt, device: 'handy' }), undefined, settings);
    const signed = readAppSessionCredential(store, issuedAt + 1000);
    if (!signed.ok) throw new Error('TEST_HANDY_SIGN_IN_MISSING');
    const refresh = renewedHandyLease(signed.token, signed.session, 30 * 24 * 60, issuedAt + day);
    if (!refresh) throw new Error('TEST_HANDY_RENEWAL_MISSING');
    expect(refresh).toMatchObject({ httpOnly: true, expires: new Date(issuedAt + 31 * day) });
    browser.delete(COOKIE_NAME);
    browser.set(refresh.name, refresh.value);
    expect(readAppSessionCredential(store, issuedAt + 30 * day + 1000))
      .toMatchObject({ ok: true, session: { userId: 'user-123', expiresAt: issuedAt + 31 * day } });

    await setAppSession(makeSession({ userId: 'test-next-login', device: 'handy' }), undefined, settings);
    browser.set(refresh.name, refresh.value);
    expect((await readAppSession())).toMatchObject({ ok: true, session: { userId: 'test-next-login' } });

    await clearAppSession();
    browser.set(refresh.name, refresh.value);
    expect(await readAppSession()).toEqual({ ok: false, reason: 'NO_COOKIE' });
    mockCookieDelete.mockReset();
  });

  it('reads the sole valid renewed credential when the original browser boundary expires', async () => {
    const issuedAt = Date.now() - 1000;
    const day = 24 * 60 * 60 * 1000;
    const settings = async () => ({ devices: { handy: { abmelden: false, angemeldet_bleiben_tage: 400 } } });
    await setAppSession(makeSession({ issuedAt, device: 'handy' }), undefined, settings);
    const initial = mockCookieSet.mock.calls.find(([name]) => name === COOKIE_NAME);
    if (!initial) throw new Error('TEST_HANDY_SIGN_IN_MISSING');
    const verified = verifyAppSessionToken(initial[1], TEST_SECRET, issuedAt + day);
    if (!verified.ok) throw new Error('TEST_HANDY_SESSION_INVALID');
    const refreshed = renewedHandyLease(initial[1], verified.session, 400 * 24 * 60, issuedAt + 360 * day);
    if (!refreshed) throw new Error('TEST_HANDY_RENEWAL_MISSING');
    expect(refreshed.expires).toEqual(new Date(issuedAt + 725 * day));
    const store = {
      get: (name: string) => name === refreshed.name ? refreshed : undefined,
      getAll: () => [refreshed],
    };
    expect(readAppSessionCredential(store, issuedAt + 366 * day))
      .toMatchObject({ ok: true, session: { userId: 'user-123', expiresAt: issuedAt + 725 * day } });
  });
});

// ─── 1–7: Pure Funktionen (kein Next.js benötigt) ──────────────────────────

describe("signAppSession + verifyAppSessionToken – pure Krypto", () => {
  it("1 – gültiger Token: signieren und verifizieren", () => {
    const session = makeSession();
    const token = signAppSession(session, TEST_SECRET);

    const result = verifyAppSessionToken(token, TEST_SECRET);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.session.userId).toBe("user-123");
      expect(result.session.role).toBe("werkstatt");
      expect(result.session.displayName).toBe("Hans Meister");
      expect(result.session.tenantId).toBe(KREILE_TENANT_SLUG);
    }
  });

  it("2 – manipulierte Payload: Token mit Original-Signatur → INVALID_SIGNATURE", () => {
    const session = makeSession();
    const originalToken = signAppSession(session, TEST_SECRET);
    const [, originalSig] = originalToken.split(".");

    // Payload manipulieren und mit Original-Signatur kombinieren
    const tampered = { ...session, role: "admin" };
    const tamperedB64 = Buffer.from(JSON.stringify(tampered)).toString("base64");
    const tamperedToken = `${tamperedB64}.${originalSig}`;

    const result = verifyAppSessionToken(tamperedToken, TEST_SECRET);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("INVALID_SIGNATURE");
  });

  it("3 – falsche Signaturlänge (zu kurz) → INVALID_SIGNATURE", () => {
    const session = makeSession();
    const token = signAppSession(session, TEST_SECRET);
    const [b64] = token.split(".");

    // Signatur auf 10 Zeichen kürzen
    const shortSigToken = `${b64}.tooshort12`;
    const result = verifyAppSessionToken(shortSigToken, TEST_SECRET);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("INVALID_SIGNATURE");
  });

  it("4 – abgelaufene Session → EXPIRED", () => {
    const now = Date.now();
    const session = makeSession({
      issuedAt: now - 2 * 3600_000,
      expiresAt: now - 1000, // bereits abgelaufen
    });
    const token = signAppSession(session, TEST_SECRET);

    const result = verifyAppSessionToken(token, TEST_SECRET, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("EXPIRED");
  });

  it("5 – falscher Tenant → INVALID_TENANT", () => {
    const session = makeSession({ tenantId: "fremdfirma-xyz" });
    const token = signAppSession(session, TEST_SECRET);

    const result = verifyAppSessionToken(token, TEST_SECRET);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("INVALID_TENANT");
  });

  it("6 – MALFORMED Token: kein Punkt-Separator", () => {
    const result = verifyAppSessionToken("ohnetrennzeichen", TEST_SECRET);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("MALFORMED");
  });

  it("6b – MALFORMED Token: kein Inhalt vor dem Punkt", () => {
    const result = verifyAppSessionToken(".nurSignatur", TEST_SECRET);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("MALFORMED");
  });
});

// ─── 7: Cookie-Konfiguration ───────────────────────────────────────────────

describe("Konstanten", () => {
  it("7a – COOKIE_NAME ist 'kreile_app_session'", () => {
    expect(COOKIE_NAME).toBe("kreile_app_session");
  });

  it("7b – SESSION_TTL_MS ist 12 Stunden in Millisekunden", () => {
    expect(SESSION_TTL_MS).toBe(12 * 60 * 60 * 1000);
  });
});

// ─── 8–12: readAppSession() mit gemockten Cookies ─────────────────────────

describe("readAppSession() – Cookie-Integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("8 – kein Cookie → NO_COOKIE", async () => {
    mockCookieGet.mockReturnValue(undefined);
    const { readAppSession } = await import("@/lib/server/appSession");
    const result = await readAppSession();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("NO_COOKIE");
  });

  it("9 – gültiger Token → ok: true, Session-Objekt", async () => {
    const session = makeSession();
    const token = signAppSession(session, TEST_SECRET);
    mockCookieGet.mockImplementation((name: string) =>
      name === COOKIE_NAME ? { name, value: token } : undefined
    );
    const { readAppSession } = await import("@/lib/server/appSession");
    const result = await readAppSession();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.session.userId).toBe("user-123");
      expect(result.session.displayName).toBe("Hans Meister");
    }
  });

  it("10 – manipulierte Signatur → INVALID_SIGNATURE", async () => {
    const session = makeSession();
    const b64 = Buffer.from(JSON.stringify(session)).toString("base64");
    const token = `${b64}.invalidsig0000000000000000000000000000000000000000000000000000000000`;
    mockCookieGet.mockImplementation((name: string) =>
      name === COOKIE_NAME ? { name, value: token } : undefined
    );
    const { readAppSession } = await import("@/lib/server/appSession");
    const result = await readAppSession();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("INVALID_SIGNATURE");
  });

  it("11 – abgelaufene Session → EXPIRED", async () => {
    const now = Date.now();
    const expired = makeSession({ expiresAt: now - 1000 });
    const token = signAppSession(expired, TEST_SECRET);
    mockCookieGet.mockImplementation((name: string) =>
      name === COOKIE_NAME ? { name, value: token } : undefined
    );
    const { readAppSession } = await import("@/lib/server/appSession");
    const result = await readAppSession();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("EXPIRED");
  });

  it("12 – falscher Tenant → INVALID_TENANT", async () => {
    const wrongTenant = makeSession({ tenantId: "fremd-firma" });
    const token = signAppSession(wrongTenant, TEST_SECRET);
    mockCookieGet.mockImplementation((name: string) =>
      name === COOKIE_NAME ? { name, value: token } : undefined
    );
    const { readAppSession } = await import("@/lib/server/appSession");
    const result = await readAppSession();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("INVALID_TENANT");
  });
});
