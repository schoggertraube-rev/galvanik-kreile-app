import { LAGER_BUCHUNG_COPY as COPY } from "@/ui/lagerBuchungCopy";
import { leseLagerBuchungsauftrag, type LagerBuchungsauftrag } from "../lagerBuchungsauftrag";
import type { lagerBestandsansicht } from "./bestandsansicht";
import type { LagerOperation, WorkContext } from "./port";

type MaterialOperation = Extract<LagerOperation, { kind: "quick" | "receipt" }>;
type MaterialStand = Pick<ReturnType<typeof lagerBestandsansicht>, "products" | "stocks" | "places">;
type Buchungszeile = {
  product: string; stock: string; qty: string; to?: string;
  arbeit?: { auftragId: string; imPreisEnthalten: boolean; mehrarbeitBelegId?: string | null };
};
type Ergebnis = { ok: true; auftraege: LagerBuchungsauftrag[] } | { ok: false; message: string };

/** Übersetzt Entnahmen und bestätigte Zugänge in die bestehenden Buchungsbefehle. */
export function lagerMaterialBefehle(operation: MaterialOperation, stand: MaterialStand, fachzeit: string,
  befehlIdFuerPosition: (operationId: string, index: number) => string, workContext?: WorkContext | null,
): Ergebnis {
  let eingabe: Buchungszeile[];
  if (operation.kind === "quick") {
    const [product, qty, , , route, orderId, dialogEntscheidung] = operation.args;
    const ziel = stand.places.find(ort => ort.id === route.to && ort.kind !== "process");
    const zeile = { product, qty, stock: route.stock, to: ziel?.id };
    if (orderId === null) {
      if (route.kind === "consumption") return { ok: false, message: COPY.eingabeUngueltig };
      if (!ziel) return { ok: false, message: COPY.zielOrtFehlt };
      eingabe = [zeile];
    } else {
      if (!workContext || workContext.orderId !== orderId) return { ok: false, message: COPY.auftragsrecht };
      const imPreisEnthalten = workContext.imPreisEnthalten ?? dialogEntscheidung;
      if (typeof imPreisEnthalten !== "boolean") return { ok: false, message: COPY.preisfrage };
      eingabe = [{ ...zeile, arbeit: { auftragId: orderId, imPreisEnthalten, mehrarbeitBelegId: workContext.extraWorkId } }];
    }
  } else {
    if (operation.args[2] != null) return { ok: false, message: COPY.eingabeUngueltig };
    eingabe = operation.args[0];
  }
  if (eingabe.length === 0) return { ok: false, message: COPY.eingabeUngueltig };

  const auftraege: LagerBuchungsauftrag[] = [];
  const geseheneQuellen = new Set<string>();
  for (const [index, zeile] of eingabe.entries()) {
    const artikel = stand.products.find(produkt => produkt.id === zeile.product);
    if (!artikel) return { ok: false, message: COPY.artikelFehlt };
    const quelle = stand.stocks.find(bestand => bestand.id === zeile.stock && bestand.product === artikel.id);
    if (!quelle || quelle.state !== "reserve") return { ok: false, message: COPY.ortFehlt };
    if (geseheneQuellen.has(quelle.id)) return { ok: false, message: COPY.eingabeUngueltig };
    geseheneQuellen.add(quelle.id);

    const auftrag = leseLagerBuchungsauftrag({
      befehlId: befehlIdFuerPosition(operation.operationId, index), inventoryItemId: artikel.id,
      quantity: zeile.qty, einheit: artikel.baseUnit, ortId: quelle.place,
      fachzeit, revision: artikel.version, mengenqualitaet: "exakt",
      ...(zeile.arbeit ? {
        movementType: "consumption", geschaeftsgrund: "verbrauch", orderId: zeile.arbeit.auftragId,
        imPreisEnthalten: zeile.arbeit.imPreisEnthalten, mehrarbeitBelegId: zeile.arbeit.mehrarbeitBelegId,
        ...(zeile.to && zeile.to !== quelle.place ? { werkstattOrtId: zeile.to } : {}),
      } : zeile.to !== undefined ? { movementType: "move", geschaeftsgrund: "umlagerung", zielOrtId: zeile.to } :
        { movementType: "stock_in", geschaeftsgrund: "wareneingang" }),
    });
    if (!auftrag) return { ok: false, message: COPY.eingabeUngueltig };
    auftraege.push(auftrag);
  }
  return { ok: true, auftraege };
}
