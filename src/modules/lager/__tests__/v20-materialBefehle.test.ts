import { expect, test } from "vitest";
import { lagerBefehlId } from "../befehlId";
import { lagerMaterialBefehle } from "../v20/materialBefehle";
import type { LagerOperation, WorkContext } from "../v20/port";

const quelle = "10000000-0000-4000-8000-000000000001";
const ziel = "10000000-0000-4000-8000-000000000002";
const fachzeit = "2026-11-26T07:00:00.000Z";
const artikel = {
  id: "TEST-artikel", name: "TEST Material", version: 3, code: null, variant: null, size: null,
  group: "TEST-rubrik", unit: "kg", baseUnit: "kg", min: null, target: null, steps: [],
  route: { stock: "TEST-vorrat", to: ziel }, quantity: 5, available: 5, quality: "exact" as const,
};
const vorrat = { id: "TEST-vorrat", product: artikel.id, place: quelle, qty: 5, quality: "exact" as const, opened: false, rev: 3, state: "reserve" };
const stand = {
  products: [artikel], stocks: [vorrat],
  places: [{ id: ziel, name: "TEST Werkstatt", floor: "TEST EG", parent: null, kind: null }],
};

test("Entnahme ohne Auftrag nutzt die vorhandene Umlagerung und dieselbe Befehls-ID beim Wiederholen", () => {
  const operation: LagerOperation = {
    kind: "quick", operationId: "TEST-operation", args: [artikel.id, "1.5", "TEST-key", "TEST-run", { stock: vorrat.id, to: ziel }, null],
  };
  const ergebnis = lagerMaterialBefehle(operation, stand, fachzeit, lagerBefehlId);

  expect(ergebnis).toMatchObject({ ok: true, auftraege: [{
    befehlId: lagerBefehlId(operation.operationId), revision: artikel.version, inventoryItemId: artikel.id,
    quantity: "1.5", einheit: "kg", ortId: quelle, zielOrtId: ziel,
    movementType: "move", geschaeftsgrund: "umlagerung", orderId: null,
  }] });
  expect(lagerMaterialBefehle(operation, stand, fachzeit, lagerBefehlId)).toEqual(ergebnis);
});

test("Ein Zugang mit zwei Positionen erhält je Position eine feste Kennung", () => {
  const operation: LagerOperation = { kind: "receipt", operationId: "TEST-zugang", args: [[
    { product: artikel.id, stock: vorrat.id, qty: "1" },
    { product: "TEST-zweiter", stock: "TEST-zweiter-vorrat", qty: "2" },
  ], "TEST-zugang-key"] };
  const ergebnis = lagerMaterialBefehle(operation, {
    ...stand,
    products: [...stand.products, { ...artikel, id: "TEST-zweiter" }],
    stocks: [...stand.stocks, { ...vorrat, id: "TEST-zweiter-vorrat", product: "TEST-zweiter" }],
  }, fachzeit, lagerBefehlId);

  expect(ergebnis).toMatchObject({ ok: true, auftraege: [
    { befehlId: lagerBefehlId(operation.operationId, 0), quantity: "1", movementType: "stock_in" },
    { befehlId: lagerBefehlId(operation.operationId, 1), quantity: "2", movementType: "stock_in" },
  ] });
});

test("Auftragsmaterial übernimmt eine bestätigte Preisentscheidung und bucht ohne Wahl nicht", () => {
  const arbeit: WorkContext = { orderId: "TEST-auftrag", returnToken: "TEST-karte", returnLabel: "TEST Auftragskarte" };
  const operation: Extract<LagerOperation, { kind: "quick" }> = {
    kind: "quick", operationId: "TEST-auftrag-material",
    args: [artikel.id, "1", "TEST-key", "TEST-run", { stock: vorrat.id, to: ziel }, arbeit.orderId],
  };
  const entscheide = (enthalten: boolean) => {
    const args = [...operation.args] as typeof operation.args;
    args[6] = enthalten;
    return lagerMaterialBefehle({ ...operation, args }, stand, fachzeit, lagerBefehlId, arbeit);
  };

  expect(lagerMaterialBefehle(operation, stand, fachzeit, lagerBefehlId, arbeit)).toEqual({ ok: false, message: "Ist das Material im Auftragspreis enthalten?" });
  expect(entscheide(true)).toMatchObject({ ok: true, auftraege: [{ orderId: arbeit.orderId, imPreisEnthalten: true }] });
  expect(entscheide(false)).toMatchObject({ ok: true, auftraege: [{ orderId: arbeit.orderId, imPreisEnthalten: false }] });
  expect(lagerMaterialBefehle(operation, stand, fachzeit, lagerBefehlId, { ...arbeit, imPreisEnthalten: false, extraWorkId: "TEST-mehrarbeit" }))
    .toMatchObject({ ok: true, auftraege: [{ orderId: arbeit.orderId, imPreisEnthalten: false, mehrarbeitBelegId: "TEST-mehrarbeit" }] });
});
