import type { OrderPositionUnit } from "@/lib/orderPositionContract";

type Gesamtstueckzahl =
  | { art: "belegt"; stueckzahl: number }
  | { art: "fehlt" | "widerspruch" | "einheitOhneStueckzahl" };

export function istPositiveStueckzahl(wert: number): boolean {
  return Number.isSafeInteger(wert) && wert > 0;
}

/** Bei Stück gilt die Auftragsposition, bei anderen Mengeneinheiten der Stückbeleg. */
export function qualifiziereGesamtstueckzahl(
  einheit: OrderPositionUnit | null,
  abrechnungsmenge: number,
  mengenbelege: readonly number[],
): Gesamtstueckzahl {
  if (einheit === "stueck") {
    return istPositiveStueckzahl(abrechnungsmenge)
      ? { art: "belegt", stueckzahl: abrechnungsmenge }
      : { art: "widerspruch" };
  }
  if (einheit !== "kg" && einheit !== "dm2" && einheit !== "satz") {
    return { art: "einheitOhneStueckzahl" };
  }

  const erste = mengenbelege[0];
  if (erste === undefined) return { art: "fehlt" };
  if (!istPositiveStueckzahl(erste) || mengenbelege.some(beleg => beleg !== erste)) {
    return { art: "widerspruch" };
  }
  return { art: "belegt", stueckzahl: erste };
}
