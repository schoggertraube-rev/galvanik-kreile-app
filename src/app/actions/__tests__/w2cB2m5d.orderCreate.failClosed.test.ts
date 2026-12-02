import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("W2C-B2M5D order creation quarantine", () => {
  it("source-locks repository and UI fail-closed boundaries", async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
    const actions = await readFile(path.join(root, "app/actions/orders.actions.ts"), "utf8");
    expect(actions).not.toMatch(/\bcreateOrderDb\b/);
    expect(actions).not.toMatch(/\bcreateOrderFromScan\b/);
    const repository = await readFile(path.join(root, "lib/repositories/ordersRepository.ts"), "utf8");
    expect(repository).toContain('import { fetchOrdersList } from "@/lib/offline/ordersListClient";');
    expect(repository).not.toMatch(/\b(?:create|updateOrder)\s*\(/);
    expect(repository).not.toContain("createOrderDb");
    expect(repository).toContain("async getAll()");
    expect(repository).toContain("fetchOrdersList()");
    expect(existsSync(path.join(root, "components/orders/NewOrderForm.tsx"))).toBe(false);
    expect(existsSync(path.join(root, "modules/orders/legacy-ui/NewOrderForm.tsx"))).toBe(false);
    expect(existsSync(path.join(root, "app/scan/page.tsx"))).toBe(false);
  });
});
