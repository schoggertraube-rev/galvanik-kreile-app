import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";

test("Der alte Scan-Auftragsbefehl wird nicht exportiert", async () => {
  const source = await readFile("src/app/actions/orders.actions.ts", "utf8");
  expect(source).not.toMatch(/export async function createOrderFromScan\b/);
});
