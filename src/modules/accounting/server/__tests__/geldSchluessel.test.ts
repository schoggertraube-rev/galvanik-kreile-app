import { expect, it } from "vitest";
import { bildeInhaltHash, bildeQuellSchluessel, normalisiereVerwendung, nummeriereAuszugsbewegungen, type RohBewegung } from "../geldSchluessel";

const bewegung: RohBewegung = {
  art: "umsatz", buchungstag: "2026-11-30", valuta: "2026-12-01", betragCents: 12_000, waehrung: "EUR",
  verwendungszweck: " TEST  Überweisung ",
};

it("verwendet die stabile Referenz unabhängig von Fundstelle und Betrag", () => {
  const auszug = { ...bewegung, referenz: "TEST-B1", eintragRef: "2" };
  const abweichung = { ...auszug, betragCents: 12_100 };
  expect(bildeQuellSchluessel(auszug, 0)).toBe("ref:TEST-B1");
  expect(bildeQuellSchluessel(abweichung, 1)).toBe("ref:TEST-B1");
  expect(bildeInhaltHash(auszug)).toBe(bildeInhaltHash({ ...auszug, eintragRef: "8" }));
  expect(bildeInhaltHash(auszug)).not.toBe(bildeInhaltHash(abweichung));
});

it("trennt gleiche Umsätze nach Ordnungszahl und normalisiert den Verwendungszweck", () => {
  const erste = bildeQuellSchluessel(bewegung, 0);
  expect(erste).toMatch(/^fp:[a-f0-9]{64}:1$/u);
  expect(bildeQuellSchluessel(bewegung, 1)).toBe(erste.slice(0, -1) + "2");
  expect(bildeQuellSchluessel({ ...bewegung, verwendungszweck: "test überweisung" }, 0)).toBe(erste);
  expect(bildeQuellSchluessel({ ...bewegung, buchungstag: "2026-12-01" }, 0)).not.toBe(erste);
  expect(bildeQuellSchluessel({ ...bewegung, valuta: "2026-12-02" }, 0)).not.toBe(erste);
  expect(normalisiereVerwendung("  TEST-ÜBERWEISUNG\t  Süd ")).toBe("test-überweisung süd");
});

it("nummeriert gleiche Zeilen nach ihrem Vorkommen im vollständigen Auszug", () => {
  const zeilen = nummeriereAuszugsbewegungen([bewegung, { ...bewegung, betragCents: 5000 }, bewegung]);
  expect(zeilen.map(zeile => zeile.vorkommen)).toEqual([1, 1, 2]);
});

it("hasht gleichwertige Wechselkursangaben gleich", () => {
  const original = { waehrung: "CHF", betragCents: 12_600, kurs: "01.0500", kursQuelle: "TEST", kursDatum: "2026-11-30" };
  expect(bildeInhaltHash({ ...bewegung, original })).toBe(
    bildeInhaltHash({ ...bewegung, original: { ...original, kurs: "1.05" } }),
  );
});
