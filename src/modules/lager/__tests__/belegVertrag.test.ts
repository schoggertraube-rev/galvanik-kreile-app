import { createHash } from "node:crypto";
import { describe, expect, expectTypeOf, it } from "vitest";
import { belegSchluessel, kennungNormal } from "../belegVertrag";
import { pruefeLagerBelegSeiten, type LagerBeleg } from "../public";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

describe("Seitenbereich (UC-L1)", () => {
  it("verweist mit null auf die ganze Datei", () => {
    expect(pruefeLagerBelegSeiten(null)).toBeNull();
  });

  it("gibt einen gültigen Bereich unveränderlich zurück", () => {
    const seiten = pruefeLagerBelegSeiten({ von: 1, bis: 1 });
    expect(seiten).toEqual({ von: 1, bis: 1 });
    expect(Object.isFrozen(seiten)).toBe(true);
    expect(pruefeLagerBelegSeiten({ von: 1, bis: 2147483647 })).toEqual({ von: 1, bis: 2147483647 });
  });

  it.each([
    { von: 2, bis: 1 },
    { von: 0, bis: 1 },
    { von: 1.5, bis: 2 },
    { von: 1, bis: 2, x: 1 },
    { von: 1, bis: 2147483648 },
    { von: 1 },
    "1-2",
    undefined,
  ])(
    "lehnt einen ungültigen Seitenbereich ab (%j)",
    (seiten) => {
      expect(pruefeLagerBelegSeiten(seiten)).toBe("ungueltig");
    },
  );

  it("verlangt den Seitenbezug im Belegtyp", () => {
    // @ts-expect-error Ein Lagerbeleg braucht das Pflichtfeld seiten.
    expectTypeOf<Omit<LagerBeleg, "seiten">>().toMatchTypeOf<LagerBeleg>();
  });
});

describe("Kennungen für Lagerbelege (U1)", () => {
  it("normalisiert Lieferantennummern und Belegnummern", () => {
    expect(kennungNormal(" pp 500 ")).toBe("PP500");
    expect(kennungNormal(" a\u0308-1 ", "lieferant")).toBe("Ä-1");
  });

  it("faltet Zeilentext und begrenzt die Kennung auf 128 Zeichen", () => {
    expect(kennungNormal("Polierpaste  GRÜN 500g", "lieferant_text")).toBe("polierpaste gruen 500g");
    expect(kennungNormal("g".repeat(129), "lieferant_text")).toBe("g".repeat(128));
    expect(kennungNormal(`${"g".repeat(127)}😀x`, "lieferant_text")).toBe(`${"g".repeat(127)}😀`);
  });

  it("lässt bei der EAN nur Ziffern einschließlich führender Nullen stehen", () => {
    expect(kennungNormal("0 1234-567", "ean")).toBe("01234567");
  });
});

describe("Dublettenschlüssel für Lagerbelege (U5)", () => {
  const beleg = {
    art: "beleg",
    belegart: "lieferschein",
    lieferantId: "TEST-L1",
    belegnummer: "LS 1",
    dokumentSha256: sha256("TEST Lagerbeleg"),
    seiten: null,
  } as const;

  it("bildet für gleiche Lieferanten, Arten und normalisierte Nummern den gleichen Schlüssel", () => {
    const erwartet = sha256("n|TEST-L1|lieferschein|LS1");
    expect(belegSchluessel(beleg)).toBe(erwartet);
    expect(belegSchluessel({ ...beleg, belegnummer: "ls1" })).toBe(erwartet);
    expect(belegSchluessel({ ...beleg, belegart: "lieferantenrechnung" })).not.toBe(erwartet);
  });

  it("verwendet den Dokument-Hash solange Lieferant oder Nummer fehlen", () => {
    const erwartet = sha256(`d|${beleg.dokumentSha256}|0-0`);
    expect(belegSchluessel({ ...beleg, lieferantId: null })).toBe(erwartet);
    expect(belegSchluessel({ ...beleg, belegnummer: null })).toBe(erwartet);
    expect(belegSchluessel({ ...beleg, belegnummer: "  " })).toBe(erwartet);
  });

  it("trennt zwei nummernlose Belege aus demselben PDF nach Seitenbereich", () => {
    const ohneNummer = { ...beleg, belegnummer: null };
    expect(belegSchluessel({ ...ohneNummer, seiten: { von: 1, bis: 1 } })).toBe(sha256(`d|${beleg.dokumentSha256}|1-1`));
    expect(belegSchluessel({ ...ohneNummer, seiten: { von: 2, bis: 2 } })).toBe(sha256(`d|${beleg.dokumentSha256}|2-2`));
  });

  it.each([
    ["frage_offen", "f"],
    ["eigener_beleg", "e"],
  ] as const)("trennt Fachbelege desselben Eingangs bei %s", (art, praefix) => {
    const belegId = "00000000-0000-4000-8000-000000000001";
    const zweiterBelegId = "00000000-0000-4000-8000-000000000002";
    expect(belegSchluessel({ art, belegId })).toBe(sha256(`${praefix}|${belegId}`));
    expect(belegSchluessel({ art, belegId: zweiterBelegId })).toBe(sha256(`${praefix}|${zweiterBelegId}`));
  });
});
