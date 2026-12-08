import { expect, test, vi } from "vitest";
import type { LagerPort, LagerSnapshot } from "../v20/port";
import { mountLager } from "../v20/ui/mount";

test("Ein Altartikel ohne Einheit zeigt den Mangel und keine Buchungsaktion", async () => {
  const snapshot: LagerSnapshot = {
    revision: "TEST-1", actor: { id: "TEST-login", name: "TEST Lager" }, mode: "test",
    now: "2026-11-26T07:00:00.000Z", timeZone: "Europe/Berlin", pendingCommands: [],
    capabilities: {
      book: true, count: false, closeInventory: false, configure: false,
      seePrices: false, seeTeamHistory: false, order: false,
    },
    view: {
      groups: [{ id: "TEST-rubrik", name: "TEST Rubrik" }],
      floors: [{ id: "TEST-EG", name: "TEST EG" }],
      places: [{ id: "TEST-regal", name: "TEST Regal", floor: "TEST-EG", parent: null }],
      stocks: [{ id: "TEST-bestand", product: "TEST-artikel", place: "TEST-regal", qty: 2.5, state: "reserve", quality: "estimate" }],
      products: [{ id: "TEST-artikel", name: "TEST Altartikel", group: "TEST-rubrik", unit: null, pack: null, min: null }],
      connection: { activeWork: null }, inventory: null,
    },
  };
  const port: LagerPort = {
    load: async () => snapshot,
    execute: vi.fn(), getCommand: vi.fn(), external: vi.fn(),
  };
  const node = document.createElement("div");
  document.body.append(node);
  const handle = await mountLager(node, port, { now: () => snapshot.now, newId: () => "TEST-befehl" });
  try {
    const card = node.querySelector('[data-product="TEST-artikel"]');
    expect(card?.textContent).toContain("Einheit fehlt");
    expect(card?.querySelector('.t-packnote, [data-act="quick"], [data-act="amount"]')).toBeNull();
    const orte = card?.querySelector<HTMLButtonElement>('[data-act="article-locations"]');
    const dialog = node.querySelector("dialog");
    expect(orte).not.toBeNull();
    expect(dialog).not.toBeNull();
    if (!orte || !dialog) throw Error("TEST_LAGERORT_FEHLT");
    dialog.showModal = () => dialog.setAttribute("open", "");
    orte.click();
    await handle.idle();
    expect(dialog.textContent).toContain("Regal");
    expect(dialog.textContent).toContain("geschätzt");
    expect(dialog.textContent).toContain("2,5");
    expect(dialog.querySelector(".material-location-qty")?.textContent).not.toContain("null");
    expect(node.querySelector('[data-act="scan-qr"]')).toBeNull();
  } finally {
    handle.destroy();
    node.remove();
  }
});
