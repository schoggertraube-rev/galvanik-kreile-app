import { describe, expect, it } from "vitest";
import { berechneTeilmeldung, berechneTeilmeldungsBerichtigung, berechneTeilmeldungsstand } from "../teilmeldung";

const leer = { gut: 0, ausschuss: 0, rueckgabe: 0 };

describe("Teilmeldung", () => {
  it("lässt gemeldete Nacharbeit für die nächste Meldung offen", () => {
    expect(berechneTeilmeldung(4, leer, { ...leer, gut: 2, nacharbeit: 2 })).toMatchObject({
      code: "OK", offen: 2,
    });
    expect(berechneTeilmeldung(4, { ...leer, gut: 2 }, { ...leer, gut: 2, nacharbeit: 0 })).toMatchObject({
      code: "OK", offen: 0,
    });
  });

  it("schließt eine Rückgabe nur mit Grund und nur für ihre Stückzahl", () => {
    const meldung = { ...leer, rueckgabe: 1, nacharbeit: 0 };
    expect(berechneTeilmeldung(4, leer, { ...meldung, rueckgabegrund: " " })).toEqual({
      code: "RUECKGABEGRUND_FEHLT",
    });
    expect(berechneTeilmeldung(4, leer, { ...meldung, rueckgabegrund: "  Kunde holt das Teil ab. " })).toMatchObject({
      code: "OK", offen: 3, meldung: { rueckgabegrund: "Kunde holt das Teil ab." },
    });
    expect(berechneTeilmeldung(4, { ...leer, rueckgabe: 1 }, {
      ...meldung, rueckgabe: 3, rueckgabegrund: "Kunde holt den Rest ab.",
    })).toMatchObject({ code: "OK", offen: 0 });
  });

  it("rechnet alle Mengen gegen den bereits belegten Stand", () => {
    expect(berechneTeilmeldung(5, { gut: 1, ausschuss: 1, rueckgabe: 1 }, {
      ...leer, gut: 1, nacharbeit: 2,
    })).toEqual({ code: "MENGE_UEBER_OFFEN", offen: 2 });
    expect(berechneTeilmeldung(5, { gut: 1, ausschuss: 1, rueckgabe: 1 }, {
      ...leer, ausschuss: 2, nacharbeit: 0,
    })).toMatchObject({ code: "OK", offen: 0 });
    expect(berechneTeilmeldung(5, { ...leer, gut: 6 }, {
      ...leer, gut: 1, nacharbeit: 0,
    })).toEqual({ code: "MENGENSTAND_WIDERSPRUCH" });
  });

  it.each([-1, 0, 1.5, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    "weist eine ungültige Einzelmeldung über %s Stück ab",
    gut => {
      expect(berechneTeilmeldung(5, leer, { ...leer, gut, nacharbeit: 0 })).toEqual({ code: "MENGE_UNGUELTIG" });
    },
  );
});

describe("Berichtigung einer Teilmeldung", () => {
  it("ersetzt die alte Meldung und lässt die danach belegten Mengen stehen", () => {
    const vorher = { ...leer, gut: 3, nacharbeit: 1 };
    const nachher = { ...leer, gut: 2, ausschuss: 1, nacharbeit: 1 };
    expect(berechneTeilmeldungsBerichtigung(6, { ...leer, gut: 5 }, vorher, nachher, "  Menge erneut gezählt.  "))
      .toEqual({ code: "OK", grund: "Menge erneut gezählt.", vorher, nachher, offen: 1, gutDifferenz: -1 });
  });

  it("prüft den Grund und erhöht den belegten Bestand nicht über die Gesamtstückzahl", () => {
    const vorher = { ...leer, gut: 2, nacharbeit: 0 };
    const nachher = { ...leer, gut: 4, nacharbeit: 0 };
    expect(berechneTeilmeldungsBerichtigung(5, { ...leer, gut: 4 }, vorher, nachher, " ")).toEqual({
      code: "BERICHTIGUNGSGRUND_FEHLT",
    });
    expect(berechneTeilmeldungsBerichtigung(5, { ...leer, gut: 4 }, vorher, nachher, "Neu gezählt.")).toEqual({
      code: "MENGE_UEBER_OFFEN", offen: 3,
    });
  });

  it("weist eine Berichtigung ab, wenn der alte Beleg nicht mehr im Gesamtstand enthalten ist", () => {
    const vorher = { ...leer, gut: 2, nacharbeit: 0 };
    expect(berechneTeilmeldungsBerichtigung(5, { ...leer, gut: 1 }, vorher, vorher, "Neu gezählt.")).toEqual({
      code: "MENGENSTAND_WIDERSPRUCH",
    });
  });

  it("nimmt genau die gewählte Meldung vollständig aus dem belegten Stand", () => {
    const vorher = { gut: 2, nacharbeit: 1, ausschuss: 1, rueckgabe: 1, rueckgabegrund: "TEST Rückgabe" };
    const nachher = { ...leer, nacharbeit: 0 };
    const abgeschlossen = { gut: 4, ausschuss: 2, rueckgabe: 1 };
    expect(berechneTeilmeldungsBerichtigung(8, abgeschlossen, vorher, nachher, "TEST Meldung berichtigt")).toEqual({
      code: "OK", grund: "TEST Meldung berichtigt", vorher, nachher, offen: 5, gutDifferenz: -2,
    });
  });
});

describe("Stand der Teilmeldungen", () => {
  it("zieht nur die gewählte Meldung ab und liefert weiterhin den Mengenbeleg", () => {
    const zuerst = { eventId: "TEST-1", gesamtStueckzahl: 5, meldung: { ...leer, gut: 2, nacharbeit: 0 }, zurueckgenommen: true };
    const danach = { eventId: "TEST-2", gesamtStueckzahl: 5, meldung: { ...leer, gut: 1, nacharbeit: 1 }, zurueckgenommen: false };
    const stand = berechneTeilmeldungsstand([zuerst, danach]);

    expect(stand).toMatchObject({ gesamtStueckzahl: 5, abgeschlossen: { gut: 1, ausschuss: 0, rueckgabe: 0 }, offen: 4 });
    expect([...stand!.meldungen.keys()]).toEqual(["TEST-2"]);
    expect(berechneTeilmeldungsstand([zuerst])).toMatchObject({ gesamtStueckzahl: 5, offen: 5 });
    expect(berechneTeilmeldungsstand([])).toBeNull();
  });

  it("stoppt einen widersprüchlichen Stand auch nach Rücknahme", () => {
    const beleg = { eventId: "TEST-1", gesamtStueckzahl: 5, meldung: { ...leer, gut: 2, nacharbeit: 0 }, zurueckgenommen: true };
    expect(() => berechneTeilmeldungsstand([beleg, { ...beleg, eventId: "TEST-2", gesamtStueckzahl: 4 }]))
      .toThrow("ORDER_ITEM_QUANTITY_TOTAL_CONFLICT");
  });
});
