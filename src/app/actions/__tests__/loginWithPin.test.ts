import { KREILE_TENANT_SLUG } from "@/lib/tenant";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ports = vi.hoisted(() => ({
  setAppSession: vi.fn(),
  readLoginSessionSettings: vi.fn(),
  clearAppSession: vi.fn(),
  recordUserLastSeenForLogin: vi.fn(),
  bcryptCompare: vi.fn(),
  bcryptHash: vi.fn(),
  runPinAttempt: vi.fn(),
  dbSelect: vi.fn(),
  dbUpdateWhere: vi.fn(),
  dbUpdateReturning: vi.fn(),
}));

const dbUpdateSet = vi.fn(() => ({ where: ports.dbUpdateWhere }));
const dbUpdate = vi.fn(() => ({ set: dbUpdateSet }));

function handleFor(userId: string): string {
  return `synthetic-handle-${userId}`;
}

vi.mock("bcryptjs", () => ({
  default: { compare: ports.bcryptCompare, hash: ports.bcryptHash },
}));
vi.mock("@/lib/server/pinRateLimit", () => ({ runPinAttempt: ports.runPinAttempt }));
vi.mock("@/lib/server/authorization", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/authorization")>()),
  readLoginSessionSettings: ports.readLoginSessionSettings,
}));
vi.mock("@/lib/server/appSession", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/appSession")>()),
  APP_TENANT_ID: KREILE_TENANT_SLUG,
  clearAppSession: ports.clearAppSession,
  setAppSession: ports.setAppSession,
  SESSION_TTL_MS: 12 * 60 * 60 * 1000,
}));
vi.mock("@/lib/server/userLastSeen", () => ({
  recordUserLastSeenForLogin: ports.recordUserLastSeenForLogin,
}));
vi.mock("@/lib/server/pinLoginHandle", () => ({
  isValidPinLoginHandle: (value: unknown) =>
    typeof value === "string" && value.startsWith("synthetic-handle-"),
  resolvePinLoginCandidate: (handle: string, candidates: PinLoginUser[]) =>
    candidates.find((candidate) => handleFor(candidate.id) === handle),
}));
vi.mock("@/db", () => ({
  db: {
    select: () => ({ from: () => ({ where: ports.dbSelect }) }),
    update: dbUpdate,
  },
}));
vi.mock("@/db/schema", () => ({
  appUsers: {
    active: "active",
    fullName: "full_name",
    id: "id",
    pinHash: "pin_hash",
    role: "role",
    tenantId: "tenant_id",
  },
}));
vi.mock("drizzle-orm", () => ({ and: vi.fn(), eq: vi.fn() }));

type PinLoginUser = {
  active: boolean;
  fullName: string;
  id: string;
  pinHash: string | null;
  role: string;
  tenantId: string;
};

function makeUser(overrides: Partial<PinLoginUser> = {}): PinLoginUser {
  return {
    active: true,
    fullName: "Phillip",
    id: "synthetic-phillip-id",
    pinHash: "$2b$10$synthetic-bcrypt-hash",
    role: "werkstatt",
    tenantId: KREILE_TENANT_SLUG,
    ...overrides,
  };
}

describe("loginWithPin() active app user security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ports.bcryptCompare.mockResolvedValue(true);
    ports.bcryptHash.mockResolvedValue("$2b$10$synthetic-migrated-hash");
    ports.runPinAttempt.mockImplementation(
      async (resolveOperator: (tx: unknown) => Promise<string | null>, verifyPin: (tx: unknown) => Promise<boolean>) => {
        const tx = (await import("@/db")).db;
        await resolveOperator(tx);
        return (await verifyPin(tx)) ? { status: "valid" } : { status: "invalid" };
      },
    );
    ports.dbUpdateWhere.mockReturnValue({ returning: ports.dbUpdateReturning });
    ports.dbUpdateReturning.mockResolvedValue([{ id: "synthetic-phillip-id" }]);
    ports.setAppSession.mockResolvedValue(undefined);
    ports.clearAppSession.mockResolvedValue(undefined);
    ports.recordUserLastSeenForLogin.mockResolvedValue({ code: "OK", receipt: {}, replayed: false });
  });

  it("creates a session from the validated database identity", async () => {
    ports.dbSelect.mockResolvedValue([makeUser()]);
    const { loginWithPin } = await import("@/app/actions/auth.actions");

    await expect(loginWithPin(handleFor("synthetic-phillip-id"), "1234"))
      .resolves.toEqual({ ok: true, role: "werkstatt" });
    expect(ports.setAppSession).toHaveBeenCalledWith(expect.objectContaining({
      displayName: "Phillip",
      role: "werkstatt",
      tenantId: KREILE_TENANT_SLUG,
      userId: "synthetic-phillip-id",
      pinFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    }), undefined, ports.readLoginSessionSettings);
  });

  it.each(["werkstatt", "developer"])("creates a session from a unique %s code without a person handle", async role => {
    const user = makeUser({ role, id: "synthetic-code-id", fullName: "TEST Code" });
    ports.dbSelect.mockResolvedValue([user]);
    const { loginWithCode } = await import("@/app/actions/auth.actions");

    await expect(loginWithCode("1234"))
      .resolves.toEqual({ ok: true, role });
    expect(ports.bcryptCompare).toHaveBeenCalledTimes(2);
    expect(ports.setAppSession).toHaveBeenCalledWith(expect.objectContaining({
      displayName: user.fullName,
      role,
      tenantId: KREILE_TENANT_SLUG,
      userId: user.id,
    }), undefined, ports.readLoginSessionSettings);
  });

  it.each(["werkstatt", "developer"])("rejects a code shared with another active %s account", async role => {
    ports.dbSelect.mockResolvedValue([
      makeUser(),
      makeUser({ id: "synthetic-second-id", fullName: "Zweite Person", role }),
    ]);
    const { loginWithCode } = await import("@/app/actions/auth.actions");

    await expect(loginWithCode("1234"))
      .resolves.toEqual({ ok: false, message: "Code falsch · bitte neu eingeben" });
    expect(ports.setAppSession).not.toHaveBeenCalled();
  });

  it("clears the new session when last-seen confirmation fails", async () => {
    ports.dbSelect.mockResolvedValue([makeUser()]);
    ports.recordUserLastSeenForLogin.mockResolvedValue({ code: "UNAVAILABLE" });
    const { loginWithPin } = await import("@/app/actions/auth.actions");

    await expect(loginWithPin(handleFor("synthetic-phillip-id"), "1234"))
      .resolves.toEqual({ ok: false, message: "Login konnte nicht sicher bestätigt werden." });
    expect(ports.clearAppSession).toHaveBeenCalledOnce();
  });

  it("counts an invalid bcrypt PIN without creating a session", async () => {
    ports.bcryptCompare.mockResolvedValue(false);
    ports.dbSelect.mockResolvedValue([makeUser()]);
    const { loginWithPin } = await import("@/app/actions/auth.actions");

    await expect(loginWithPin(handleFor("synthetic-phillip-id"), "0000"))
      .resolves.toEqual({ ok: false, message: "Code falsch · bitte neu eingeben" });
    expect(ports.setAppSession).not.toHaveBeenCalled();
  });

  it("migrates a valid legacy PIN to bcrypt", async () => {
    ports.dbSelect.mockResolvedValue([makeUser({ pinHash: "1234" })]);
    const { loginWithPin } = await import("@/app/actions/auth.actions");

    await expect(loginWithPin(handleFor("synthetic-phillip-id"), "1234"))
      .resolves.toEqual({ ok: true, role: "werkstatt" });
    expect(ports.bcryptHash).toHaveBeenCalledWith("1234", 12);
    expect(ports.dbUpdateReturning).toHaveBeenCalledWith({ id: "id" });
    expect(dbUpdateSet).toHaveBeenCalledWith({
      pinHash: "$2b$10$synthetic-migrated-hash",
      updatedAt: expect.any(Date),
    });
  });

  it("blocks before PIN comparison when rate limited", async () => {
    ports.dbSelect.mockResolvedValue([makeUser()]);
    ports.runPinAttempt.mockResolvedValue({ status: "blocked", retryAfterMinutes: 15, retryAtMs: Date.parse("2026-11-12T12:15:00Z") });
    const { loginWithPin } = await import("@/app/actions/auth.actions");

    await expect(loginWithPin(handleFor("synthetic-phillip-id"), "1234"))
      .resolves.toEqual({
        ok: false,
        message: "Zu viele Versuche. Versuch es um 13:15 wieder.",
      });
    expect(ports.bcryptCompare).not.toHaveBeenCalled();
    expect(ports.dbSelect).not.toHaveBeenCalled();
  });

  it("accepts every active tenant app user instead of a hard-coded actor list", async () => {
    ports.dbSelect.mockResolvedValue([makeUser({
      id: "synthetic-unrelated-id",
      fullName: "Neue Nutzerin",
    })]);
    const { loginWithPin } = await import("@/app/actions/auth.actions");

    await expect(loginWithPin(handleFor("synthetic-unrelated-id"), "1234"))
      .resolves.toEqual({ ok: true, role: "werkstatt" });
    expect(ports.setAppSession).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: "Neue Nutzerin" }),
      undefined,
      ports.readLoginSessionSettings,
    );
  });

  it("rejects raw internal IDs before database and bcrypt", async () => {
    const { loginWithPin } = await import("@/app/actions/auth.actions");
    await expect(loginWithPin("synthetic-phillip-id", "1234"))
      .resolves.toEqual({ ok: false, message: "Code falsch · bitte neu eingeben" });
    expect(ports.dbSelect).not.toHaveBeenCalled();
  });

  it("reports a wrapped database identifier without logging SQL, values or PIN data", async () => {
    // Synthetic diagnostic boundary only; this does not prove deployed login.
    const failure = Object.assign(new Error("TEST_PRIVATE_SQL"), {
      name: "DrizzleQueryError",
      cause: { name: "PostgresError", code: "42P01", message: "TEST_PRIVATE_ROW", detail: "TEST_PRIVATE_PIN" },
    });
    ports.dbSelect.mockRejectedValue(failure);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { loginWithPin } = await import("@/app/actions/auth.actions");
      await expect(loginWithPin(handleFor("synthetic-phillip-id"), "1234"))
        .resolves.toEqual({ ok: false, message: "Anmeldung gerade nicht möglich – wir sind dran." });
      expect(logged).toHaveBeenCalledExactlyOnceWith("PIN login failed.", { name: "DrizzleQueryError", code: "42P01" });
      expect(JSON.stringify(logged.mock.calls)).not.toContain("TEST_PRIVATE");
      expect(ports.setAppSession).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });

  it.each(["cycle", "getter", "proxy", "content"] as const)("keeps a %s diagnostic object inside the caught failure", async kind => {
    const failure: Record<string, unknown> = {};
    const getter = vi.fn(() => { throw new Error("TEST_PRIVATE_GETTER"); });
    if (kind === "cycle") failure.cause = failure;
    if (kind === "getter") Object.defineProperty(failure, "code", { get: getter });
    if (kind === "content") Object.assign(failure, { name: "TEST_PRIVATE_NAME", code: "TEST_PRIVATE_CODE" });
    ports.dbSelect.mockRejectedValue(kind === "proxy" ? new Proxy(failure, { getOwnPropertyDescriptor: getter }) : failure);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { loginWithPin } = await import("@/app/actions/auth.actions");
      await expect(loginWithPin(handleFor("synthetic-phillip-id"), "1234"))
        .resolves.toEqual({ ok: false, message: "Anmeldung gerade nicht möglich – wir sind dran." });
      expect(logged).toHaveBeenCalledExactlyOnceWith("PIN login failed.", { name: "UnknownError", code: null });
      expect(JSON.stringify(logged.mock.calls)).not.toContain("TEST_PRIVATE");
      if (kind === "getter") expect(getter).not.toHaveBeenCalled();
      expect(ports.setAppSession).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });
});
