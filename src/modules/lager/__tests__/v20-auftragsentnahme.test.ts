import { expect, test, vi } from "vitest";
import type { LagerPort, LagerSnapshot } from "../v20/port";
import { mountLager } from "../v20/ui/mount";

test("Die Auftragsentnahme wartet im Mengendialog auf eine Preisentscheidung", async () => {
  const zeile = { id: "TEST-bestand", product: "TEST-artikel", place: "TEST-lager", qty: 3, state: "reserve", quality: "exact", rev: 1 };
  const snapshot: LagerSnapshot = {
    revision: "TEST-1", actor: { id: "TEST-login", name: "TEST Lager" }, mode: "test",
    now: "2026-11-26T07:00:00.000Z", timeZone: "Europe/Berlin", pendingCommands: [],
    capabilities: { book: true, count: false, closeInventory: false, configure: false, seePrices: false, seeTeamHistory: false, order: false },
    view: {
      groups: [{ id: "TEST-rubrik", name: "TEST Rubrik" }], floors: [], stocks: [zeile],
      places: [{ id: zeile.place, name: "TEST Lager" }, { id: "TEST-werkstatt", name: "TEST Werkstatt" }],
      products: [{ id: zeile.product, name: "TEST Artikel", group: "TEST-rubrik", unit: "kg", min: null,
        pack: 1, quickAmounts: [1], steps: [1], route: { stock: zeile.id, to: "TEST-werkstatt" } }],
      connection: { activeWork: null, workLinks: [] }, inventory: null, quickRuns: [],
    },
  };
  const port: LagerPort = { load: async () => snapshot, execute: vi.fn(), getCommand: vi.fn(), external: vi.fn() };
  const node = document.createElement("div");
  document.body.append(node);
  const handle = await mountLager(node, port, { now: () => snapshot.now, newId: () => "TEST-befehl" }, {
    kind: "work", context: { orderId: "TEST-auftrag", returnToken: "TEST-zurueck", returnLabel: "TEST Auftragskarte" },
  });
  try {
    const dialog = node.querySelector("dialog");
    if (!dialog) throw Error("TEST_V20_DIALOG_FEHLT");
    dialog.showModal = () => dialog.setAttribute("open", "");
    node.querySelector<HTMLButtonElement>('[data-act="amount"]')?.click();
    await handle.idle();

    const buchen = () => dialog.querySelector<HTMLButtonElement>('[data-act="commit-amount"]');
    expect(dialog.textContent).toContain("Ist das Material im Auftragspreis enthalten?");
    expect(dialog.querySelectorAll('[data-act="price-choice"][aria-pressed="true"]')).toHaveLength(0);
    expect(buchen()?.disabled).toBe(true);
    buchen()?.click();
    await handle.idle();
    expect(port.execute).not.toHaveBeenCalled();

    dialog.querySelector<HTMLButtonElement>('[data-choice="nein"]')?.click();
    await handle.idle();
    expect(buchen()?.disabled).toBe(false);
    expect(dialog.querySelector('[data-choice="nein"]')?.getAttribute("aria-pressed")).toBe("true");
  } finally {
    handle.destroy();
    node.remove();
  }
});
