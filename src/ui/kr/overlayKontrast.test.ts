// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const tokens = readFileSync(new URL("./design-final/tokens.css", import.meta.url), "utf8");

function farben(token: string): string[] {
  const wert = tokens.match(new RegExp(`^\\s*--${token}: ([^;]+);`, "m"))?.[1];
  if (!wert) throw new Error(`Fehlender Farbtoken: ${token}`);
  return wert.match(/#[0-9a-f]{8}\b|#[0-9a-f]{6}\b/gi) ?? [];
}

function leuchtdichte(farbe: string): number {
  const [rot, gruen, blau, alpha = 255] = farbe.slice(1).match(/../g)!.map(paar => parseInt(paar, 16));
  const deckkraft = alpha / 255;
  const linear = (kanal: number) => {
    const srgb = kanal / 255 * deckkraft + (1 - deckkraft);
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(rot) + 0.7152 * linear(gruen) + 0.0722 * linear(blau);
}

function kontrast(a: string, b: string): number {
  const helligkeiten = [leuchtdichte(a), leuchtdichte(b)];
  return (Math.max(...helligkeiten) + 0.05) / (Math.min(...helligkeiten) + 0.05);
}

describe("DE-OV1: Kontrast über Weiß", () => {
  const flaeche = farben("kr-ebene-flaeche");
  const [hell, dunkel] = flaeche;
  const untergruende = [...flaeche, ...farben("kr-ebene-mulde"), ...farben("kr-ebene-knopf")];

  it.each(["r53-form-modal-ink", "kr-arbeit-neben", "kr-arbeit-lager-neben"])(
    "%s erreicht 4,5 : 1 auf beiden Verlaufspunkten, Mulde und Nebenknopf",
    token => {
      expect(untergruende).toHaveLength(4);
      const [text] = farben(token);
      for (const grund of untergruende) expect(kontrast(text, grund)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("weißer Text erreicht 4,5 : 1 auf dem Mittelton des Hauptknopfs", () => {
    const [, mittelton] = farben("gb-haupt-glas");
    expect(kontrast("#ffffff", mittelton)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["kr-ebene-mulde-rand", "kr-ebene-knopf-rand"])(
    "%s erreicht getrennt 1,25 : 1 am hellen und 1,17 : 1 am dunklen Ende",
    token => {
      const [rand] = farben(token);
      expect(kontrast(rand, hell)).toBeGreaterThanOrEqual(1.25);
      expect(kontrast(rand, dunkel)).toBeGreaterThanOrEqual(1.17);
    },
  );
});
