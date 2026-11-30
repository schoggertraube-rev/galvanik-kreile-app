import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";

test("Die alten Schreibbefehle für Station und Kunden werden nicht exportiert", async () => {
  const [orders, customers] = await Promise.all([
    readFile("src/app/actions/orders.actions.ts", "utf8"),
    readFile("src/app/actions/customers.actions.ts", "utf8"),
  ]);
  expect(orders).not.toMatch(/export async function transitionOrderProcess\b/);
  expect(customers).not.toMatch(/export async function createCustomerDb\b/);
});
