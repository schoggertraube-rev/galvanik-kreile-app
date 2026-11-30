import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({
  checkAppAuth: vi.fn(), resolveAuthorization: vi.fn(), createId: vi.fn(), revalidatePath: vi.fn(),
  select: vi.fn(), transaction: vi.fn(), insert: vi.fn(), update: vi.fn(), values: vi.fn(), set: vi.fn(), where: vi.fn(),
}));

vi.mock("@/db", () => ({ db: spies }));
vi.mock("@/db/schema", () => ({ orders: {}, items: {}, customers: {}, events: {} }));
vi.mock("@/lib/server/authHelper", () => ({ checkAppAuth: spies.checkAppAuth }));
vi.mock("@/lib/server/authorization", () => ({ resolveAuthorization: spies.resolveAuthorization }));
vi.mock("@paralleldrive/cuid2", () => ({ createId: spies.createId }));
vi.mock("next/cache", () => ({ unstable_noStore: vi.fn(), revalidatePath: spies.revalidatePath }));
vi.mock("@/modules/orders/public", () => ({
  ORDER_LIFECYCLE_STATUS: { ANGENOMMEN: "angenommen", GALVANIK: "galvanik", FERTIG: "fertig", ABGEHOLT: "abgeholt" },
  ORDER_STATION_FORWARD_ROLES: ["buero", "werkstatt", "meister", "admin"],
}));

const message = "NOT_AVAILABLE: Auftragserstellung benötigt den W3-Command-Vertrag.";
const denial = { ok: false, error: "CONFLICT", message };

describe("W2C-B2M5D order creation quarantine", () => {
  beforeEach(() => vi.clearAllMocks());

  it("quarantines the repository before provider and bridge evaluation", async () => {
    const { ordersRepository } = await import("@/lib/repositories/ordersRepository");
    await expect(ordersRepository.create({ customerId: "client", title: "forced", station: "wareneingang", parts: [] })).rejects.toThrow(message);
    for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled();
  });

  it("source-locks repository and UI fail-closed boundaries", async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
    const repository = await readFile(path.join(root, "lib/repositories/ordersRepository.ts"), "utf8");
    expect(repository).toContain('import { getOrdersDb } from "@/app/actions/orders.actions";');
    expect(repository).not.toContain("createOrderDb");
    expect(repository).toContain(`void data;\n    throw new Error("${message}");`);
    expect(repository).toContain("async getAll()");
    expect(repository).toContain("getOrdersDb()");
    expect(existsSync(path.join(root, "components/orders/NewOrderForm.tsx"))).toBe(false);
    expect(existsSync(path.join(root, "modules/orders/legacy-ui/NewOrderForm.tsx"))).toBe(false);
    expect(existsSync(path.join(root, "app/scan/page.tsx"))).toBe(false);
  });
});
