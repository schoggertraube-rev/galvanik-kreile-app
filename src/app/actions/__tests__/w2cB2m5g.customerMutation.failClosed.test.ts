import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";

const db = { insert: vi.fn(), update: vi.fn(), select: vi.fn() };
const checkAppAuth = vi.fn();
const resolveAuthorization = vi.fn();
const hasAuthorizationArea = vi.fn();
const createId = vi.fn();
const revalidatePath = vi.fn();
const safeParse = vi.fn();

vi.mock("@/db", () => ({ db }));
vi.mock("@/db/schema", () => ({ customers: {} }));
vi.mock("drizzle-orm", () => ({ and: vi.fn(), eq: vi.fn(), ilike: vi.fn(), or: vi.fn(), sql: vi.fn() }));
vi.mock("@/lib/server/authHelper", () => ({ checkAppAuth }));
vi.mock("@/lib/server/authBootstrap", () => ({ readCacheLoginScope: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/customerSummaryRead", () => ({
  readCustomerListSignals: vi.fn(),
  readCustomerSummary: vi.fn(),
}));
vi.mock("@/modules/eingang/server-public", () => ({ openIntakePredicate: vi.fn() }));
vi.mock("@/lib/server/authorization", () => ({
  resolveAuthorization,
  hasAuthorizationArea,
  getAuthorizationActionGrants: vi.fn(),
}));
vi.mock("@/lib/validation/customerSchema", () => ({ customerSchema: { safeParse } }));
vi.mock("@paralleldrive/cuid2", () => ({ createId }));
vi.mock("next/cache", () => ({ unstable_noStore: vi.fn(), revalidatePath }));

const createDenial = {
  ok: false,
  error: "CONFLICT",
  message: "NOT_AVAILABLE: Kundenerstellung benötigt den W3-Command-Vertrag.",
} as const;
const updateDenial = {
  ok: false,
  error: "CONFLICT",
  message: "NOT_AVAILABLE: Kundenänderungen benötigen den W3-Command-Vertrag.",
} as const;

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("W2C-B2M5G customer mutation fail-closed", () => {
  it("denies the customer-list read before opening a data port without area kunden", async () => {
    checkAppAuth.mockResolvedValue({ ok: true, data: "meister" });
    resolveAuthorization.mockResolvedValue({
      ok: true,
      data: { tenantId: "synthetic-tenant", role: "meister", areas: ["auftraege"] },
    });
    hasAuthorizationArea.mockReturnValue(false);
    const { getCustomersDb } = await import("@/app/actions/customers.actions");

    await expect(getCustomersDb()).resolves.toEqual({
      ok: false,
      error: "FORBIDDEN",
      message: "Kundenstamm ist für diesen Login nicht freigegeben.",
      serverReadAt:expect.any(String),cacheLoginScope:undefined,
    });
    expect(hasAuthorizationArea).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: "synthetic-tenant" }),
      "kunden",
    );
    expect(db.select).not.toHaveBeenCalled();
  });

  it("sperrt die Kundenerstellung und die alten Repository-Schreibwege ohne Datenbankzugriff", async () => {
    const [{ createCustomerDb }, { customersRepository }] = await Promise.all([
      import("@/app/actions/customers.actions"),
      import("@/lib/repositories/customersRepository"),
    ]);
    await expect(createCustomerDb({ name: "Max Mustermann", email: "max@example.test" })).resolves.toEqual(createDenial);
    await expect(customersRepository.create({ name: "Max Mustermann", type: "business" })).rejects.toThrow(createDenial.message);
    await expect(customersRepository.updateCustomer("customer-2", { name: "Erika Musterfrau" })).rejects.toThrow(updateDenial.message);

    for (const spy of [db.insert, db.update, db.select, checkAppAuth, resolveAuthorization, createId, revalidatePath, safeParse]) {
      expect(spy).not.toHaveBeenCalled();
    }
  });

  it("hält den verbleibenden Kundenbefehl gesperrt und prüft die entfernten Wege", async () => {
    const [actions, repository] = await Promise.all([
      readFile("src/app/actions/customers.actions.ts", "utf8"),
      readFile("src/lib/repositories/customersRepository.ts", "utf8"),
    ]);
    expect(actions).not.toMatch(/export async function updateCustomerDb\b/);
    const [createBody] = actions.match(/export async function createCustomerDb[\s\S]*?(?=\nexport async function)/g) ?? [];
    expect(createBody).toBeDefined();
    expect(createBody).not.toMatch(/db|checkAppAuth|resolveAuthorization|Date|Math|import|revalidate|console/);
    expect(repository).toContain("getCustomersDb");
    expect(repository).toContain("getCustomerByIdDb");
    expect(repository).toContain("searchCustomersDb");
    expect(repository).not.toContain("createCustomerDb");
    expect(repository).not.toContain("updateCustomerDb");
    expect(existsSync("src/components/customers/NewCustomerForm.tsx")).toBe(false);
    expect(existsSync("src/modules/customers/legacy-ui/NewCustomerForm.tsx")).toBe(false);
  });
});
