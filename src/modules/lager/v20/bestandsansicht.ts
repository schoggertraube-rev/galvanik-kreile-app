import type { leseLagerBestandsliste } from "../server-bestand";
import type { InventurZaehllisteZeile, leseOffeneLagerInventuren } from "../server-inventur";
import { LAGER_OBERFLAECHE_COPY as COPY } from "@/ui/lagerOberflaecheCopy";

type Bestandsliste = Pick<Extract<Awaited<ReturnType<typeof leseLagerBestandsliste>>, { ok: true }>["data"],
  "artikel" | "rubriken" | "stockwerke" | "orte">;
type Inventurkopf = Extract<Awaited<ReturnType<typeof leseOffeneLagerInventuren>>, { ok: true }>["data"][number];

const ohneRubrik = "ohne-rubrik";
const qualitaet = {
  exakt: "exact", geschaetzt: "estimate", unbestaetigt: "unconfirmed", unbekannt: "unknown",
} as const;

function alsZahl(wert: string | null): number | null {
  if (wert === null) return null;
  const zahl = Number(wert);
  if (wert.trim() === "" || !Number.isFinite(zahl)) throw Error("LAGER_V20_MENGE_UNGUELTIG");
  return zahl;
}

function lagerBestandId(artikelId: string, ortId: string) {
  return `${artikelId}/${ortId}`;
}

export function lagerBestandsansicht(liste: Bestandsliste) {
  const orte = new Map(liste.orte.map(ort => [ort.id, ort]));
  const rubriken = new Set(liste.rubriken.map(rubrik => rubrik.id));
  const ohneZuordnung = liste.artikel.some(artikel => !artikel.rubrikId || !rubriken.has(artikel.rubrikId));
  const groups = liste.rubriken.map(({ id, name }) => ({ id, name, canRemove: true }));
  if (ohneZuordnung) groups.push({ id: ohneRubrik, name: COPY.text0654, canRemove: false });

  const artikelMitOrten = liste.artikel.map(artikel => {
    const stocks = artikel.ortsbestand.flatMap(zeile => {
      const ort = orte.get(zeile.ortId);
      if (!ort) return [];
      return [{
        id: lagerBestandId(artikel.artikelId, ort.id), product: artikel.artikelId, place: ort.id,
        qty: alsZahl(zeile.menge), quality: qualitaet[zeile.mengenqualitaet], opened: false,
        rev: artikel.version, state: ort.orttyp === "lager" ? "reserve" : ort.orttyp === "werkstatt" ? "in_use" : "process",
      }];
    });
    const product = {
      id: artikel.artikelId, name: artikel.name, code: artikel.kurznummer?.toString() ?? null,
      variant: artikel.variante, size: artikel.groesse, version: artikel.version,
      group: artikel.rubrikId && rubriken.has(artikel.rubrikId) ? artikel.rubrikId : ohneRubrik,
      unit: artikel.einheit === "stk" ? COPY.text0633 : artikel.einheit,
      baseUnit: artikel.einheit,
      min: alsZahl(artikel.mindestmenge), target: alsZahl(artikel.zielmenge),
      steps: (artikel.schritte ?? []).map(schritt => alsZahl(schritt)),
      route: {
        stock: stocks.find(zeile => zeile.place === artikel.quellOrtId)?.id ?? null,
        to: artikel.zielOrtId && orte.has(artikel.zielOrtId) ? artikel.zielOrtId : null,
      },
      quantity: alsZahl(artikel.menge), available: alsZahl(artikel.verfuegbar),
      quality: qualitaet[artikel.mengenqualitaet],
    };
    return { product, stocks };
  });

  return {
    groups,
    floors: liste.stockwerke.map(stockwerk => ({ id: stockwerk, name: stockwerk })),
    places: liste.orte.map(ort => ({
      id: ort.id, name: ort.bereich, floor: ort.stockwerk, parent: ort.parentId,
      kind: ort.orttyp === "bad_prozess" ? "process" : null,
    })),
    products: artikelMitOrten.map(({ product }) => product),
    stocks: artikelMitOrten.flatMap(({ stocks }) => stocks),
  };
}

export function lagerInventuransicht(kopf: Inventurkopf, zaehlung: readonly InventurZaehllisteZeile[],
  stocks: ReturnType<typeof lagerBestandsansicht>["stocks"],
) {
  const nachBestand = new Map(stocks.map(stock => [stock.id, stock]));
  const orte = kopf.ortIds?.map(ortId => `place:${ortId}`);
  const scope = !orte ? "all" : orte.length === 1 ? orte[0] : `selection:${JSON.stringify(orte)}`;
  return {
    id: kopf.id, scope, startedAt: kopf.erstelltAm, stichtag: kopf.stichtag, status: kopf.status,
    rows: zaehlung.map(zeile => {
      const stock = lagerBestandId(zeile.artikelId, zeile.ortId);
      return {
        id: zeile.id, stock, product: zeile.artikelId, place: zeile.ortId,
        count: alsZahl(zeile.menge), quality: zeile.mengenqualitaet ? qualitaet[zeile.mengenqualitaet] : null,
        expected: alsZahl(zeile.soll), rev: nachBestand.get(stock)?.rev ?? null,
        version: zeile.version, bewegungRevision: zeile.bewegungRevision,
        countedBy: zeile.countedBy, countedAt: zeile.countedAt,
        gebindeId: zeile.gebindeId, anzahl: zeile.anzahl, rest: zeile.rest, einheit: zeile.einheit,
      };
    }),
  };
}

export function inventurFuerLagerort(offene: readonly Inventurkopf[], ortId: string | null) {
  const passend = ortId === null ? undefined : offene.find(sitzung => sitzung.ortIds?.includes(ortId));
  const sitzung = passend ?? offene.find(sitzung => sitzung.ortIds === null);
  return sitzung ? { sessionId: sitzung.id, ortId } : null;
}
