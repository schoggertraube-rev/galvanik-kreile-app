import { expect, test } from "vitest";
import { lagerBefehlId } from "../befehlId";
import { inventurFuerLagerort, lagerBestandsansicht, lagerInventuransicht } from "../v20/bestandsansicht";
import { lagerInventurZaehlbefehl } from "../v20/inventurBefehl";

test("Die Lageransicht behält die Ortskette, unbekannte Mengen und echte Nullmengen", () => {
  const ort = { id: "TEST-regal", bereich: "TEST Regal", stockwerk: "TEST EG", parentId: "TEST-raum", orttyp: "lager" as const };
  const leer = {
    artikelId: "TEST-artikel-leer", name: "TEST Ohne Buchung", variante: null, groesse: null,
    kurznummer: null, rubrikId: null, version: 1, einheit: null, mindestmenge: null, zielmenge: null,
    schritte: null, quellOrtId: null, zielOrtId: null, menge: null, verfuegbar: null,
    mengenqualitaet: "unbekannt" as const, ortsbestand: [],
  };
  const bestand = {
    ...leer, artikelId: "TEST-artikel-gebucht", name: "TEST Gebuchter Artikel", einheit: "kg",
    rubrikId: "TEST-rubrik", menge: "0", verfuegbar: "0", quellOrtId: ort.id, mengenqualitaet: "exakt" as const,
    ortsbestand: [{
      artikelId: "TEST-artikel-gebucht", artikelName: "TEST Gebuchter Artikel", ortId: ort.id,
      stockwerk: ort.stockwerk, bereich: ort.bereich, parentId: ort.parentId, einheit: "kg", menge: "0",
      mengenqualitaet: "exakt" as const,
    }],
  };
  const ansicht = lagerBestandsansicht({
    artikel: [leer, bestand], rubriken: [{ id: "TEST-rubrik", name: "TEST Rubrik", version: 1 }],
    stockwerke: [ort.stockwerk], orte: [ort, { ...ort, id: ort.parentId, bereich: "TEST Raum", parentId: null }],
  });

  expect(ansicht.groups).toContainEqual({ id: "ohne-rubrik", name: "Ohne Rubrik", canRemove: false });
  expect(ansicht.places).toContainEqual({ id: ort.id, name: ort.bereich, floor: ort.stockwerk, parent: ort.parentId, kind: null });
  expect(ansicht.products).toMatchObject([
    { id: leer.artikelId, unit: null, quantity: null, available: null, quality: "unknown", route: { stock: null } },
    { id: bestand.artikelId, unit: "kg", quantity: 0, available: 0, quality: "exact", route: { stock: `${bestand.artikelId}/${ort.id}` } },
  ]);
  expect(ansicht.stocks).toEqual([{
    id: `${bestand.artikelId}/${ort.id}`, product: bestand.artikelId, place: ort.id,
    qty: 0, quality: "exact", opened: false, rev: 1, state: "reserve",
  }]);
});

test("Der Inventureinstieg öffnet nur eine vorhandene passende Sitzung für den gewählten Ort", () => {
  const kopf = { stichtag: "2026-11-26", erstelltAm: "2026-11-26T07:00:00.000Z", status: "offen" as const };
  const ortA = { ...kopf, id: "TEST-sitzung-a", ortIds: ["TEST-regal-a"] };
  const ortB = { ...kopf, id: "TEST-sitzung-b", ortIds: ["TEST-regal-b"] };
  const alle = { ...kopf, id: "TEST-sitzung-alle", ortIds: null };

  expect(inventurFuerLagerort([], "TEST-regal-a")).toBeNull();
  expect(inventurFuerLagerort([ortA], "TEST-regal-a")).toEqual({ sessionId: ortA.id, ortId: "TEST-regal-a" });
  expect(inventurFuerLagerort([ortA, ortB], "TEST-regal-b")).toEqual({ sessionId: ortB.id, ortId: "TEST-regal-b" });
  expect(inventurFuerLagerort([alle, ortA], "TEST-regal-a")).toEqual({ sessionId: ortA.id, ortId: "TEST-regal-a" });
  expect(inventurFuerLagerort([alle, ortA], "TEST-regal-b")).toEqual({ sessionId: alle.id, ortId: "TEST-regal-b" });
});

test("Eine Zählung bindet die Nullmenge an die bestätigte Zeile und ihre Journalrevision", () => {
  const sessionId = "10000000-0000-4000-8000-000000000001";
  const ortId = "10000000-0000-4000-8000-000000000002";
  const fachzeit = "2026-11-26T07:30:00.000Z";
  const bewegungRevision = "1".repeat(64);
  const inventur = lagerInventuransicht({
    id: sessionId, stichtag: "2026-11-26", erstelltAm: fachzeit, ortIds: [ortId], status: "offen",
  }, [{
    id: "TEST-zaehlzeile", artikelId: "TEST-artikel", kurznummer: null, artikelName: "TEST Artikel",
    ortId, stockwerk: "TEST EG", bereich: "TEST Regal", menge: null, soll: null, einheit: "kg", mengenqualitaet: null,
    gebindeId: null, anzahl: null, rest: null, countedBy: null, countedAt: null, version: 1, bewegungRevision,
  }], []);
  const operation = {
    kind: "count" as const, operationId: "TEST-zaehlung", args: [4, "0", "estimate", null] as [number, string, "estimate", null],
    subject: { inventoryId: sessionId, stockId: `TEST-artikel/${ortId}`, materialId: "TEST-artikel" },
  };

  const befehlId = lagerBefehlId(operation.operationId);
  expect(lagerInventurZaehlbefehl(operation, inventur, fachzeit, befehlId)).toMatchObject({
    sessionId, artikelId: "TEST-artikel", ortId, version: 1, menge: "0", mengenqualitaet: "geschaetzt", bewegungRevision,
  });
  expect(lagerInventurZaehlbefehl({ ...operation, subject: { ...operation.subject, materialId: "TEST-fremd" } }, inventur, fachzeit, befehlId)).toBeNull();
});

test("Zählzeilen übernehmen ihre Version und Menge ohne Soll oder Wert des Lagerbestands", () => {
  const ansicht = lagerInventuransicht({
    id: "TEST-sitzung", stichtag: "2026-11-26", erstelltAm: "2026-11-26T07:00:00.000Z",
    ortIds: ["TEST-regal-a", "TEST-regal-b"], status: "offen",
  }, [{
    id: "TEST-zaehlzeile", artikelId: "TEST-artikel", kurznummer: null, artikelName: "TEST Material",
    ortId: "TEST-regal-a", stockwerk: "TEST EG", bereich: "TEST Regal A", menge: "0",
    einheit: "kg", mengenqualitaet: "exakt", gebindeId: null, anzahl: null, rest: null,
    soll: "12", countedBy: "TEST-login", countedAt: "2026-11-26T07:30:00.000Z", version: 2, bewegungRevision: "TEST-journal",
  }], [{
    id: "TEST-artikel/TEST-regal-a", product: "TEST-artikel", place: "TEST-regal-a", qty: 12,
    quality: "exact", opened: false, rev: 3, state: "reserve",
  }]);

  expect(ansicht.scope).toBe('selection:["place:TEST-regal-a","place:TEST-regal-b"]');
  expect(ansicht.rows).toMatchObject([{
    stock: "TEST-artikel/TEST-regal-a", count: 0, expected: 12, rev: 3,
    version: 2, bewegungRevision: "TEST-journal", countedBy: "TEST-login",
  }]);
  expect(ansicht.rows[0]).not.toHaveProperty("value");
});
