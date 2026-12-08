import type { LagerBelegSeiten } from "./belegVertrag";

export { countLagerPackages, countLagerPackageGroups } from "./quantity";
export type { LagerUnit, LagerQuantity, LagerPackageCount, LagerCountResult } from "./quantity";
export type { Stammbefehl, Stammauftrag, Stammbeleg, Stammantwort } from "./stammbefehl";
export type { LagerBeleg, LagerBelegart, LagerBelegPosition, LagerBelegVorschlag, LagerBelegZeilenstand } from "./belegVertrag";
export type { LagerBelegBezug, LagerBelegSeiten } from "./belegVertrag";

export function pruefeLagerBelegSeiten(wert: unknown): LagerBelegSeiten | null | "ungueltig" {
  if (wert === null) return null;
  if (typeof wert !== "object" || !("von" in wert) || !("bis" in wert)) return "ungueltig";
  const schluessel = Reflect.ownKeys(wert);
  if (schluessel.length !== 2 || !schluessel.includes("von") || !schluessel.includes("bis")) {
    return "ungueltig";
  }

  const { von, bis } = wert;
  if (typeof von !== "number" || typeof bis !== "number"
    || !Number.isSafeInteger(von) || !Number.isSafeInteger(bis)
    || von < 1 || von > bis || bis > 2147483647) {
    return "ungueltig";
  }

  return Object.freeze({ von, bis });
}
export { LagerModule } from "./v20/ui/LagerModule";
export { liesLagerV20Stand } from "./v20/ansichtsstand";
export { lagerMaterialBefehle } from "./v20/materialBefehle";
export { lagerInventurZaehlbefehl } from "./v20/inventurBefehl";
export type { Command, CommandResult, LagerPort, Runtime } from "./v20/port";
