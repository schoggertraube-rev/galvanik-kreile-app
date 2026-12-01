import { KREILE_TENANT_SLUG } from "@/lib/tenant";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { renewedHandyLease, signAppSession, type AppSession } from "@/lib/server/appSession";

const TEST_SECRET = "proxy-regression-test-secret";

const { mockGetSession, mockGetUser, mockRenewHandyRequest } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockGetUser: vi.fn(),
  mockRenewHandyRequest: vi.fn(),
}));

vi.mock("@/lib/server/authorization", () => ({
  renewAuthorizedHandyRequest: mockRenewHandyRequest,
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({
    auth: {
      getSession: mockGetSession,
      getUser: mockGetUser,
    },
  })),
}));

function request(path: string, cookie?: string) {
  return new NextRequest(`https://werkstatt.example${path}`, {
    headers: cookie ? { cookie } : undefined,
  });
}

function validSession(): AppSession {
  const now = Date.now();
  return {
    userId: "user-1",
    tenantId: KREILE_TENANT_SLUG,
    role: "werkstatt",
    displayName: "Philipp Werkstatt",
    issuedAt: now - 1_000,
    expiresAt: now + 60_000,
  };
}

function expectRedirectToStart(response: Response) {
  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toBe(
    "https://werkstatt.example/start",
  );
}

describe("proxy auth boundary", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    vi.stubEnv("APP_SESSION_SECRET", TEST_SECRET);
    mockGetSession.mockReset();
    mockGetUser.mockReset();
    mockRenewHandyRequest.mockReset();
    mockGetSession.mockResolvedValue({ data: { session: null } });
  });

  it("redirects an anonymous protected request to /start", async () => {
    const { proxy } = await import("@/proxy");
    expectRedirectToStart(await proxy(request("/")));
  });

  it('lets only the data-free heartbeat bypass a failing session provider',async()=>{
    const {proxy}=await import('@/proxy');
    mockGetSession.mockRejectedValue(new Error('TEST session provider unavailable'));
    const cookie='sb-TEST-auth-token=TEST-expired-session';
    expect((await proxy(request('/api/offline/heartbeat',cookie))).status).toBe(200);
    expect(mockGetSession).not.toHaveBeenCalled();
    const denied=await proxy(request('/api/offline/replay',cookie));
    expect(denied.status).toBe(401);expect(await denied.json()).toEqual({error:'UNAUTHORIZED'});
    expect(mockGetSession).toHaveBeenCalledOnce();
  });

  it("matches protected pages and API routes", async () => {
    const { config } = await import("@/proxy");

    expect(
      unstable_doesMiddlewareMatch({
        config,
        nextConfig: {},
        url: "https://werkstatt.example/warendurchlauf",
      }),
    ).toBe(true);
    expect(
      unstable_doesMiddlewareMatch({
        config,
        nextConfig: {},
        url: "https://werkstatt.example/api/users",
      }),
    ).toBe(true);
    expect(
      unstable_doesMiddlewareMatch({
        config,
        nextConfig: {},
        url: "https://werkstatt.example/api/erfassung/scan-status/forged.json",
      }),
    ).toBe(true);
  });

  it("rejects and expires the legacy bypass cookie", async () => {
    const { proxy } = await import("@/proxy");
    const response = await proxy(request("/", "bypass-auth=true"));

    expectRedirectToStart(response);
    expect(response.headers.get("set-cookie")).toContain("bypass-auth=");
    expect(response.headers.get("set-cookie")).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/i);
  });

  it("rejects and expires a forged app-session cookie", async () => {
    const { proxy } = await import("@/proxy");
    const response = await proxy(
      request("/", "kreile_app_session=forged"),
    );

    expectRedirectToStart(response);
    expect(response.headers.get("set-cookie")).toContain(
      "kreile_app_session=",
    );
    expect(response.headers.get("set-cookie")).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/i);
  });

  it("rejects expired and wrong-tenant signed app sessions", async () => {
    const { proxy } = await import("@/proxy");
    const now = Date.now();
    const expired = signAppSession(
      { ...validSession(), expiresAt: now - 1 },
      TEST_SECRET,
    );
    const wrongTenant = signAppSession(
      { ...validSession(), tenantId: "other-tenant" },
      TEST_SECRET,
    );

    expectRedirectToStart(
      await proxy(request("/", `kreile_app_session=${expired}`)),
    );
    expectRedirectToStart(
      await proxy(request("/", `kreile_app_session=${wrongTenant}`)),
    );
  });

  it("returns 401 JSON for unauthenticated API requests", async () => {
    const { proxy } = await import("@/proxy");
    const response = await proxy(
      request("/api/erfassung/customer-search?q=kr"),
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "UNAUTHORIZED" });
    expect(response.headers.get("location")).toBeNull();
  });

  it("cleans an invalid app session on the public start route", async () => {
    const { proxy } = await import("@/proxy");
    const response = await proxy(
      request("/start", "kreile_app_session=forged; bypass-auth=true"),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("set-cookie")).toContain("bypass-auth=");
    expect(response.headers.get("set-cookie")).toContain(
      "kreile_app_session=",
    );
  });

  it("preserves access for a valid signed app session", async () => {
    const { proxy } = await import("@/proxy");
    const token = signAppSession(validSession(), TEST_SECRET);
    const response = await proxy(
      request("/", `kreile_app_session=${token}`),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("verlängert eine Handy-Sitzung erst nach der Hälfte der aktuellen Laufzeit", async () => {
    const { proxy } = await import("@/proxy");
    const issuedAt = Date.now();
    const session: AppSession = {
      ...validSession(),
      device: "handy",
      handySliding: true,
      issuedAt,
      expiresAt: issuedAt + 60_000,
    };
    const token = signAppSession(session, TEST_SECRET);
    const cookie = `kreile_app_session=${token}`;
    const clock = vi.spyOn(Date, "now");
    try {
      for (let offset = 3_000; offset <= 30_000; offset += 3_000) {
        clock.mockReturnValue(issuedAt + offset);
        expect((await proxy(request("/", cookie))).status).toBe(200);
      }
      expect(mockRenewHandyRequest).not.toHaveBeenCalled();

      const renewedAt = issuedAt + 30_001;
      const lease = renewedHandyLease(token, session, 1, renewedAt);
      if (!lease) throw new Error("TEST_HANDY_LEASE_MISSING");
      clock.mockReturnValue(renewedAt);
      mockRenewHandyRequest.mockResolvedValue(lease);
      const renewed = await proxy(request("/", cookie));
      expect(mockRenewHandyRequest).toHaveBeenCalledOnce();
      expect(renewed.cookies.get(lease.name)?.value).toBe(lease.value);

      clock.mockReturnValue(issuedAt + 50_000);
      const next = await proxy(request("/", `${cookie}; ${lease.name}=${lease.value}`));
      expect(next.status).toBe(200);
      expect(mockRenewHandyRequest).toHaveBeenCalledOnce();
    } finally {
      clock.mockRestore();
    }
  });

  it("does not treat a Supabase identity as the canonical app session", async () => {
    mockGetSession.mockResolvedValueOnce({
      data: { session: { user: { id: "supabase-user-1" } } },
    });
    const { proxy } = await import("@/proxy");
    const response = await proxy(
      request("/", "sb-project-auth-token=supabase-session"),
    );

    expectRedirectToStart(response);
    expect(mockGetSession).toHaveBeenCalledTimes(1);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('preserves the signed app session when the external session refresh fails',async()=>{
    mockGetSession.mockRejectedValue(new Error('TEST external refresh unavailable'));
    const {proxy}=await import('@/proxy');
    const token=signAppSession(validSession(),TEST_SECRET);
    const response=await proxy(request('/',`kreile_app_session=${token}; sb-project-auth-token=TEST-session`));
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(mockGetSession).toHaveBeenCalledTimes(1);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('keeps proxy refresh and cookie expiry out of a delayed Server Action response',async()=>{
    const {proxy}=await import('@/proxy');
    const valid=signAppSession(validSession(),TEST_SECRET);
    const expired=signAppSession({...validSession(),expiresAt:Date.now()-1},TEST_SECRET);
    for(const [token,status] of [[valid,200],[expired,307]] as const){
      const response=await proxy(new NextRequest('https://werkstatt.example/orders',{
        method:'POST',
        headers:{
          'next-action':'TEST-inactivity',
          cookie:`kreile_app_session=${token}; sb-project-auth-token=TEST-old-session; bypass-auth=true`,
        },
      }));
      expect(response.status).toBe(status);
      expect(response.headers.get('set-cookie')).toBeNull();
    }
    expect(mockGetSession).not.toHaveBeenCalled();
  });
});
