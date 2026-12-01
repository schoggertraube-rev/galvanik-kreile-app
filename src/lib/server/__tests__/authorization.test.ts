process.env.DATABASE_URL = "postgres://mock:mock@localhost:5432/mock";

import { KREILE_TENANT_SLUG } from "@/lib/tenant";
import {PACKAGE_SWITCHES} from '@/modules/fundament/public';
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  getAuthorizationActionGrants,
  hasAnyAuthorizationArea,
  hasAuthorizationArea,
  resolveAuthorization,
} from "../authorization";
import * as appSessionModule from "../appSession";
import { db } from "@/db";
import { appUsers } from "@/db/schema";
import { checkAppSession, readAuthorizedArea } from "../authHelper";
import {
  getAuthorizationSnapshotAction,
  getMyPermissionsAction,
  getRoleAction,
} from "@/app/actions/auth.actions";
import {
  ACCESS_AREAS,
  ROLE_ACCESS_AREA_TEMPLATES,
  getRoleLabel,
  normalizeAccessAreasForRole,
  type AppRole,
} from "@/lib/auth/authorizationContract";

vi.mock("@/db", () => {
  const mockWhere = vi.fn();
  const mockFrom = vi.fn().mockReturnValue({ where: mockWhere });
  const mockSelect = vi.fn().mockReturnValue({ from: mockFrom });
  return {
    db: {
      select: mockSelect,
    },
    mockWhere,
  };
});

describe("resolveAuthorization() & centralized Auth-Source", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(db.select().from(appUsers).where).mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("1. gültige Session, aktiver Benutzer, identische Rolle", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "user-1",
        tenantId: KREILE_TENANT_SLUG,
        role: "admin",
        displayName: "Max Kreile",
        issuedAt: Date.now() - 1000,
        expiresAt: Date.now() + 10000,
      },
    });

    vi.mocked(db.select().from(appUsers).where).mockResolvedValue([
      {
        id: "user-1",
        packageFlags:PACKAGE_SWITCHES.map(({id})=>({id,enabled:false,roles:[]})),
        serverAt:Date.now(),inactivitySettings:{minutes:60},
        fullName: "Max Kreile",
        role: "admin",
        active: true,
      },
    ] as unknown as Array<typeof appUsers.$inferSelect>);

    const result = await resolveAuthorization();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.userId).toBe("user-1");
      expect(result.data.role).toBe("admin");
      expect(result.data.permissions).not.toContain("perm_sys_diag");
      expect(Object.keys(result.data.packageSwitches!)).toHaveLength(19);
    }
    vi.mocked(db.select().from(appUsers).where).mockResolvedValueOnce([{id:'user-1',fullName:'Max Kreile',role:'admin',active:true,packageFlags:null,serverAt:Date.now(),inactivitySettings:{minutes:60}}] as unknown as Array<typeof appUsers.$inferSelect>);
    expect(await resolveAuthorization()).toMatchObject({ok:true,data:{offline24h:false,packageSwitches:Object.fromEntries(PACKAGE_SWITCHES.map(({id})=>[id,false]))}});
  });

  it("2. keine Session", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: false,
      reason: "NO_COOKIE",
    });

    const result = await resolveAuthorization();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("NO_SESSION");
      expect(result.message).toBe("AUTH_ERROR: Nicht angemeldet");
    }
  });

  it("3. ungültige Session", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: false,
      reason: "INVALID_SIGNATURE",
    });

    const result = await resolveAuthorization();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("INVALID_SESSION");
      expect(result.message).toBe("AUTH_ERROR: Ungültige Sitzung");
    }
  });

  it("4. Benutzer nicht gefunden", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "user-1",
        tenantId: KREILE_TENANT_SLUG,
        role: "admin",
        displayName: "Max Kreile",
        issuedAt: 0,
        expiresAt: Date.now() + 10000,
      },
    });

    vi.mocked(db.select().from(appUsers).where).mockResolvedValue([]);

    const result = await resolveAuthorization();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("USER_NOT_FOUND");
      expect(result.message).toBe("AUTH_ERROR: Benutzer nicht gefunden");
    }
  });

  it.each([false, true])("5. Benutzer deaktiviert (PIN-Sitzung: %s)", async (handySession) => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "user-1",
        tenantId: KREILE_TENANT_SLUG,
        role: "admin",
        displayName: "Max Kreile",
        issuedAt: 0,
        expiresAt: Date.now() + 10000,
        ...(handySession && { device: "handy", handySliding: true, pinFingerprint: "a".repeat(64) }),
      },
    });

    vi.mocked(db.select().from(appUsers).where).mockResolvedValue([
      {
        id: "user-1",
        packageFlags:PACKAGE_SWITCHES.map(({id})=>({id,enabled:false,roles:[]})),
        serverAt:Date.now(),inactivitySettings:{minutes:60},
        fullName: "Max Kreile",
        role: "admin",
        active: false,
      },
    ] as unknown as Array<typeof appUsers.$inferSelect>);

    const result = await resolveAuthorization();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe(handySession ? "INVALID_SESSION" : "USER_INACTIVE");
      expect(result.message).toBe("AUTH_ERROR: Benutzer deaktiviert");
    }
  });

  it("6. Sessionrolle und DB-Rolle weichen ab", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "user-1",
        tenantId: KREILE_TENANT_SLUG,
        role: "buero",
        displayName: "Max Kreile",
        issuedAt: 0,
        expiresAt: Date.now() + 10000,
      },
    });

    vi.mocked(db.select().from(appUsers).where).mockResolvedValue([
      {
        id: "user-1",
        packageFlags:PACKAGE_SWITCHES.map(({id})=>({id,enabled:false,roles:[]})),
        serverAt:Date.now(),inactivitySettings:{minutes:60},
        fullName: "Max Kreile",
        role: "admin",
        active: true,
      },
    ] as unknown as Array<typeof appUsers.$inferSelect>);

    const result = await resolveAuthorization();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("ROLE_MISMATCH");
      expect(result.message).toBe("AUTH_ERROR: Sitzung veraltet");
    }
  });

  it("7. unbekannter DB-Rollenwert", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "user-1",
        tenantId: KREILE_TENANT_SLUG,
        role: "invalid-role",
        displayName: "Max Kreile",
        issuedAt: 0,
        expiresAt: Date.now() + 10000,
      },
    });

    vi.mocked(db.select().from(appUsers).where).mockResolvedValue([
      {
        id: "user-1",
        packageFlags:PACKAGE_SWITCHES.map(({id})=>({id,enabled:false,roles:[]})),
        serverAt:Date.now(),inactivitySettings:{minutes:60},
        fullName: "Max Kreile",
        role: "invalid-role",
        active: true,
      },
    ] as unknown as Array<typeof appUsers.$inferSelect>);

    const result = await resolveAuthorization();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("UNKNOWN_ROLE");
      expect(result.message).toBe("AUTH_ERROR: Unbekannte Rolle");
    }
  });

  it("8. DB-Abfrage schlägt fehl", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "user-1",
        tenantId: KREILE_TENANT_SLUG,
        role: "admin",
        displayName: "Max Kreile",
        issuedAt: 0,
        expiresAt: Date.now() + 10000,
      },
    });

    vi.mocked(db.select().from(appUsers).where).mockRejectedValue(new Error("DB Connection Error"));

    const result = await resolveAuthorization();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("AUTHORIZATION_UNAVAILABLE");
      expect(result.message).toBe("AUTH_DB_ERROR: Berechtigungen nicht verfügbar");
    }
  });

  it("9. Permission-Mapping korrekt", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "user-1",
        tenantId: KREILE_TENANT_SLUG,
        role: "werkstatt",
        displayName: "Max Kreile",
        issuedAt: Date.now() - 1000,
        expiresAt: Date.now() + 10000,
      },
    });

    vi.mocked(db.select().from(appUsers).where).mockResolvedValue([
      {
        id: "user-1",
        packageFlags:PACKAGE_SWITCHES.map(({id})=>({id,enabled:false,roles:[]})),
        serverAt:Date.now(),inactivitySettings:{minutes:60},
        fullName: "Max Kreile",
        role: "werkstatt",
        active: true,
      },
    ] as unknown as Array<typeof appUsers.$inferSelect>);

    const result = await resolveAuthorization();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.permissions).toContain("perm_op_status");
      expect(result.data.permissions).not.toContain("perm_sys_users");
    }
  });

  it("10. Rollenlabel wird zentral abgeleitet", () => {
    expect(getRoleLabel("meister" as AppRole)).toBe("Meister");
    expect(getRoleLabel("admin" as AppRole)).toBe("Administrator");
  });

  it("11. checkAppSession() bleibt DB-frei", async () => {
    const spy = vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "u1",
        tenantId: KREILE_TENANT_SLUG,
        role: "admin",
        displayName: "Admin User",
        issuedAt: 0,
        expiresAt: Date.now() + 10000,
      },
    });

    const selectSpy = vi.spyOn(db, "select");
    selectSpy.mockClear();

    const result = await checkAppSession();
    expect(spy).toHaveBeenCalled();
    expect(selectSpy).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
  });

  it("12. readAuthorizedArea() nutzt ausschließlich Resolver", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "user-1",
        tenantId: KREILE_TENANT_SLUG,
        role: "admin",
        displayName: "Max Kreile",
        issuedAt: Date.now() - 1000,
        expiresAt: Date.now() + 10000,
      },
    });

    vi.mocked(db.select().from(appUsers).where).mockResolvedValue([
      {
        id: "user-1",
        packageFlags:PACKAGE_SWITCHES.map(({id})=>({id,enabled:false,roles:[]})),
        serverAt:Date.now(),inactivitySettings:{minutes:60},
        fullName: "Max Kreile",
        role: "admin",
        active: true,
      },
    ] as unknown as Array<typeof appUsers.$inferSelect>);

    const result = await readAuthorizedArea("einstellungen");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.role).toBe("admin");
    }
  });

  it("13. Client-Action nutzt ausschließlich Resolver", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({ ok: false, reason: "NO_COOKIE" });

    await expect(getAuthorizationSnapshotAction()).resolves.toEqual({
      ok: false,
      status: "unauthenticated",
    });
  });

  it("13a. Client-Action zeigt Gregor ohne Actor-ID oder Tenant", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "synthetic-gregor-id",
        tenantId: KREILE_TENANT_SLUG,
        role: "developer",
        displayName: "Gregor",
        issuedAt: Date.now() - 1000,
        expiresAt: Date.now() + 10_000,
      },
    });
    vi.mocked(db.select().from(appUsers).where).mockResolvedValue([{
      id: "synthetic-gregor-id",
        packageFlags:PACKAGE_SWITCHES.map(({id})=>({id,enabled:false,roles:[]})),
        serverAt:Date.now(),inactivitySettings:{minutes:60},
      tenantId: KREILE_TENANT_SLUG,
      fullName: "Gregor",
      role: "developer",
      active: true,
      updatedAt: null,
    }] as unknown as Array<typeof appUsers.$inferSelect>);

    const result = await getAuthorizationSnapshotAction();
    expect(result).toMatchObject({
      ok: true,
      data: {
        displayName: "Gregor",
        role: "developer",
        actions: {
          confirmPayment: false,
          editOrderContent: false,
          createCustomer: false,
          createQuote: false,
        },
      },
    });
    expect(JSON.stringify(result)).not.toContain("synthetic-gregor-id");
    expect(JSON.stringify(result)).not.toContain(KREILE_TENANT_SLUG);
  });

  it("13b. Client-Action fails closed without exposing technical classification", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "user-1",
        tenantId: KREILE_TENANT_SLUG,
        role: "meister",
        displayName: "Rolf",
        issuedAt: 0,
        expiresAt: Date.now() + 10_000,
      },
    });
    vi.mocked(db.select().from(appUsers).where).mockRejectedValue(new Error("technical detail"));

    await expect(getAuthorizationSnapshotAction()).resolves.toEqual({
      ok: false,
      status: "error",
      message: "Der Produktzugang ist momentan nicht sicher verfügbar.",
    });
  });

  it("13c. Rollen- und Berechtigungsfassaden failen ohne Namensfallback", async () => {
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "user-1",
        tenantId: KREILE_TENANT_SLUG,
        role: "meister",
        displayName: "Rolf",
        issuedAt: 0,
        expiresAt: Date.now() + 10_000,
      },
    });
    vi.mocked(db.select().from(appUsers).where).mockRejectedValue(new Error("technical detail"));

    await expect(getRoleAction()).resolves.toBeNull();
    await expect(getMyPermissionsAction()).resolves.toEqual({
      permissions: [],
      name: "",
      initials: "",
    });
  });

  it("14. Sicherheitsänderung nach Session-Ausstellung widerruft die Sitzung", async () => {
    const issuedAt = Date.now() - 60_000;
    vi.spyOn(appSessionModule, "readAppSession").mockResolvedValue({
      ok: true,
      session: {
        userId: "user-1",
        tenantId: KREILE_TENANT_SLUG,
        role: "admin",
        displayName: "Max Kreile",
        issuedAt,
        expiresAt: Date.now() + 10_000,
      },
    });

    vi.mocked(db.select().from(appUsers).where).mockResolvedValue([
      {
        id: "user-1",
        packageFlags:PACKAGE_SWITCHES.map(({id})=>({id,enabled:false,roles:[]})),
        serverAt:Date.now(),inactivitySettings:{minutes:60},
        tenantId: KREILE_TENANT_SLUG,
        email: "max@example.test",
        fullName: "Max Kreile",
        role: "admin",
        active: true,
        updatedAt: new Date(issuedAt + 1_000),
      },
    ] as unknown as Array<typeof appUsers.$inferSelect>);

    const result = await resolveAuthorization();

    expect(result).toEqual({
      ok: false,
      reason: "SESSION_REVOKED",
      message: "AUTH_ERROR: Sitzung widerrufen",
    });
  });

  it("bindet Bereichszugriff an app_user_rights statt an die Rolle", () => {
    const base = { role: "meister" as const, areas: ["kunden"] as const };
    expect(hasAnyAuthorizationArea(base)).toBe(true);
    expect(hasAuthorizationArea(base, "kunden")).toBe(true);
    expect(hasAuthorizationArea(base, "mails")).toBe(false);
    expect(hasAuthorizationArea({ role: "meister", areas: [] }, "auftraege")).toBe(false);
    expect(hasAnyAuthorizationArea({ role: "meister", areas: [] })).toBe(false);
  });

  it("H11 gate: matrix checks and server permission agree for every active role template", () => {
    for (const [role, rawAreas] of Object.entries(ROLE_ACCESS_AREA_TEMPLATES) as Array<[AppRole, readonly (typeof ACCESS_AREAS)[number][]]>) {
      const matrixChecks = normalizeAccessAreasForRole(role, rawAreas);
      for (const area of ACCESS_AREAS) {
        expect(
          hasAuthorizationArea({ role, areas: matrixChecks }, area),
          `${role}:${area}`,
        ).toBe(matrixChecks.includes(area));
      }
    }

    const staleDeveloperRows = { role: "developer" as const, areas: ACCESS_AREAS };
    expect(hasAuthorizationArea(staleDeveloperRows, "auftraege")).toBe(false);
    expect(hasAuthorizationArea(staleDeveloperRows, 'zahlungen')).toBe(false);
    expect(hasAuthorizationArea(staleDeveloperRows, "einstellungen")).toBe(true);
    expect(hasAuthorizationArea(staleDeveloperRows, "logins")).toBe(true);
    expect(hasAuthorizationArea({ role: "meister", areas: ["wartung"] }, "wartung")).toBe(false);
    expect(hasAuthorizationArea({ role: "admin", areas: ["wartung"] }, "wartung")).toBe(false);
    expect(hasAuthorizationArea({ role: "developer", areas: ["wartung"] }, "wartung")).toBe(true);
    expect(ROLE_ACCESS_AREA_TEMPLATES.meister).toContain("logins");
  });

  it("H11d projects concrete action grants only from effective areas", () => {
    expect(getAuthorizationActionGrants({
      role: "buero",
      areas: ["auftraege", "eingang", "kunden", 'preise','zahlungen','buchhaltung'],
    })).toEqual({
      confirmPayment: true,
      editOrderContent: true,
      createCustomer: true,
      createQuote: true,
    });
    expect(getAuthorizationActionGrants({
      role: "werkstatt",
      areas: ["auftraege", "kassieren"],
    })).toEqual({
      confirmPayment: true,
      editOrderContent: true,
      createCustomer: false,
      createQuote: false,
    });
    expect(getAuthorizationActionGrants({
      role: "developer",
      areas: ACCESS_AREAS,
    })).toEqual({
      confirmPayment: false,
      editOrderContent: false,
      createCustomer: false,
      createQuote: false,
    });
  });
});
