import { leseInventurZaehlauftrag } from "../inventurZaehlauftrag";
import type { lagerInventuransicht } from "./bestandsansicht";
import type { LagerOperation } from "./port";

export function lagerInventurZaehlbefehl(operation: Extract<LagerOperation, { kind: "count" }>,
  inventur: ReturnType<typeof lagerInventuransicht>, fachzeit: string, befehlId: string,
) {
  const { subject } = operation;
  if (!subject || subject.inventoryId !== inventur.id || inventur.status !== "offen") return null;
  const zeile = inventur.rows.find(row => row.stock === subject.stockId && row.product === subject.materialId);
  if (!zeile?.einheit) return null;

  const [, menge, qualitaet] = operation.args;
  if (qualitaet !== "exact" && qualitaet !== "estimate") return null;
  return leseInventurZaehlauftrag({
    befehlId, sessionId: inventur.id,
    artikelId: zeile.product, ortId: zeile.place, version: zeile.version,
    countedAt: fachzeit, einheit: zeile.einheit, menge,
    mengenqualitaet: qualitaet === "estimate" ? "geschaetzt" : "exakt",
    bewegungRevision: zeile.bewegungRevision,
  });
}
