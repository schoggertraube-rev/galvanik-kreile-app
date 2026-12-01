import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import * as orderActions from "../orders.actions";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: {} }));

describe("W2C-B2M5C transitionOrderProcess quarantine", () => {
  it("exportiert den entfernten Stationswechsel nicht mehr", () => {
    expect(orderActions).not.toHaveProperty("transitionOrderProcess");
  });
});

describe("Auftragsübergabe", () => {
  it("verwendet den vorhandenen Übergabebefehl ausschließlich in der Auftragskarte", async () => {
    const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
    const actions = await readFile(path.join(srcRoot, "app/actions/orders.actions.ts"), "utf8");
    expect(actions).not.toMatch(/\btransitionOrderProcess\b/);
      const [orderCard, orderCardAdapter, galvanik, wareneingangPage] = await Promise.all([
        readFile(path.join(srcRoot, "modules/orders/ui/OrderCardView.tsx"), "utf8"),
        readFile(path.join(srcRoot, "app/orders/OrderCardAppAdapter.tsx"), "utf8"),
        readFile(path.join(srcRoot, "app/warendurchlauf/galvanik/page.tsx"), "utf8"),
        readFile(path.join(srcRoot, "app/warendurchlauf/wareneingang/page.tsx"), "utf8"),
      ]);

      expect(galvanik).not.toContain("transitionOrderProcess");
      expect(orderCard).not.toContain("@/app/");
      expect(orderCard).toContain("actions.onHandoff");
      expect(orderCardAdapter).toContain("transitionWareneingangToGalvanikAction");
      expect(orderCardAdapter).toContain("getOrderStationReceiptAction");
      expect(wareneingangPage).toContain("OrderQueueRow");
      expect(wareneingangPage).not.toContain("WareneingangHandoffAppAdapter");
    for (const file of [
      "components/orders/variants/WareneingangActive.tsx",
      "components/orders/StationStatusButton.tsx",
      "modules/orders/legacy-ui/variants/WareneingangActive.tsx",
      "modules/orders/legacy-ui/StationStatusButton.tsx",
    ]) expect(existsSync(path.join(srcRoot, file))).toBe(false);

    expect(galvanik).not.toContain("handleAdvance");
    expect(galvanik).not.toContain("onAdvance");
    expect(galvanik).not.toContain("setReadyOrders(prev");
    expect(galvanik).not.toContain("setInProgressOrders(prev");
    expect(galvanik).not.toContain("getStationReadyOrders");
    expect(galvanik).not.toContain("getStationOrders");
    expect(galvanik).toContain("getGalvanikOrdersAction()");
    expect(galvanik).toContain("const renderOrderList");
    expect(galvanik).toContain("orders.map((o) => (");
  });
});
