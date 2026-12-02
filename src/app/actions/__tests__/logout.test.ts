/**
 * logout.test.ts
 *
 * Unit-Tests für logout().
 *
 * Szenarien:
 * 10a. Logout beendet die Sitzung trotz Supabase-Fehler (try/finally)
 * 10b. Erfolgreicher Supabase-Logout → remoteSignOut: "success"
 * 10c. Supabase-Logout wirft → remoteSignOut: "failed", Sitzung wird trotzdem beendet
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { logout } from "@/app/actions/auth";
import { createClient } from "@/lib/supabase/server";

// ─── Mocks ──────────────────────────────────────────────────────────────────
const { mockSignOut, mockClearAppSession, mockResolveAuthorization, mockReadScope } = vi.hoisted(() => ({
  mockSignOut: vi.fn(),
  mockClearAppSession: vi.fn(),
  mockResolveAuthorization: vi.fn(),
  mockReadScope: vi.fn(),
}));

vi.mock('@/lib/server/authBootstrap', () => ({ readCacheLoginScope: mockReadScope }));
vi.mock('@/lib/server/authorization', () => ({ resolveAuthorization: mockResolveAuthorization }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: { signOut: mockSignOut },
  }),
}));

vi.mock("@/lib/server/appSession", () => ({
  clearAppSession: mockClearAppSession,
  clearAppSessionCookie: mockClearAppSession,
  setAppSession: vi.fn().mockResolvedValue(undefined),
  getAppSession: vi.fn().mockResolvedValue(null),
  readAppSession: vi.fn().mockResolvedValue({ ok: false, reason: "NO_COOKIE" }),
  SESSION_TTL_MS: 12 * 60 * 60 * 1000,
  COOKIE_NAME: "kreile_app_session",
}));

vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/lib/auth/roles", () => ({
  getCurrentRole: vi.fn().mockResolvedValue("admin"),
  getCurrentAppUser: vi.fn().mockResolvedValue(null),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({
    get: vi.fn().mockReturnValue(undefined),
    set: vi.fn(),
    delete: vi.fn(),
  }),
}));

// ─── Tests ──────────────────────────────────────────────────────────────────

describe("logout() – Cookie-Bereinigung (A-10)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockClearAppSession.mockResolvedValue(undefined);
  });

  it("10b – erfolgreicher Supabase-Logout → ok: true, remoteSignOut: 'success'", async () => {
    mockSignOut.mockResolvedValueOnce({ error: null });
    const sessionScope = 'c'.repeat(64);
    mockReadScope.mockResolvedValueOnce(sessionScope);
    const result = await logout({ sessionScope, manual: true });

    expect(result).toEqual({ ok: true, remoteSignOut: "success" });
    expect(mockSignOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
    expect(createClient).toHaveBeenCalledExactlyOnceWith({ writeCookies: false });
    expect(mockClearAppSession).toHaveBeenCalledExactlyOnceWith(sessionScope);
  });

  it("10c – Supabase-Logout wirft → ok: true, remoteSignOut: 'failed', Sitzung wird beendet", async () => {
    mockSignOut.mockRejectedValueOnce(new Error("Supabase network failure"));
    const sessionScope = 'c'.repeat(64);
    mockReadScope.mockResolvedValueOnce(sessionScope);
    const result = await logout({ sessionScope, manual: true });

    expect(result).toEqual({ ok: true, remoteSignOut: "failed" });
    expect(mockSignOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
    expect(mockClearAppSession).toHaveBeenCalledExactlyOnceWith(sessionScope);
  });

  it("10a – Supabase gibt Error-Objekt zurück → Sitzung wird beendet", async () => {
    mockSignOut.mockResolvedValueOnce({ error: { message: "JWT expired" } });
    const sessionScope = 'c'.repeat(64);
    mockReadScope.mockResolvedValueOnce(sessionScope);
    const result = await logout({ sessionScope, manual: true });

    expect(result.ok).toBe(true);
    expect(mockClearAppSession).toHaveBeenCalledExactlyOnceWith(sessionScope);
  });

  it('bricht die manuelle Abmeldung ohne Anmeldebezug ab', async () => {
    expect(await logout()).toEqual({ ok: false, code: 'SESSION_CHANGED' });
    expect(await logout({ manual: true, sessionScope: undefined })).toEqual({ ok: false, code: 'SESSION_CHANGED' });
    expect(mockReadScope).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockClearAppSession).not.toHaveBeenCalled();
  });

  it("revokes only the expired Supabase session and sends no cookie changes", async () => {
    mockSignOut.mockResolvedValueOnce({ error: null });
    const sessionScope = 'c'.repeat(64);
    mockReadScope.mockResolvedValueOnce(sessionScope);
    mockResolveAuthorization.mockResolvedValueOnce({ ok: false, reason: 'INVALID_SESSION', message: 'AUTH_SESSION_INACTIVE' });
    expect(await logout({ sessionScope })).toEqual({ ok: true, remoteSignOut: "success" });
    expect(createClient).toHaveBeenCalledExactlyOnceWith({ writeCookies: false });
    expect(mockSignOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
    expect(mockClearAppSession).not.toHaveBeenCalled();
  });

  it('does not call Supabase or change cookies for an older tab after relogin', async () => {
    mockReadScope.mockResolvedValueOnce('b'.repeat(64));
    expect(await logout({ sessionScope: 'c'.repeat(64) })).toEqual({ ok: false, code: 'SESSION_CHANGED' });
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockClearAppSession).not.toHaveBeenCalled();
  });

  it('does not manually sign out a new login while the previous tab finishes its queue', async () => {
    mockReadScope.mockResolvedValueOnce('b'.repeat(64));
    expect(await logout({ manual: true, sessionScope: 'c'.repeat(64) })).toEqual({
      ok: false, code: 'SESSION_CHANGED',
    });
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockClearAppSession).not.toHaveBeenCalled();
  });
});
