import { istPositiveStueckzahl } from "./gesamtstueckzahl";

type AbgeschlosseneStueckzahlen = {
  gut: number;
  ausschuss: number;
  rueckgabe: number;
};

export type Teilmeldung = AbgeschlosseneStueckzahlen & {
  nacharbeit: number;
  rueckgabegrund?: string;
};

function istStueckzahl(wert: number) {
  return Number.isSafeInteger(wert) && wert >= 0;
}

export function berechneTeilmeldung(
  gesamt: number,
  abgeschlossen: AbgeschlosseneStueckzahlen,
  meldung: Teilmeldung,
) {
  const { gut, ausschuss, rueckgabe, nacharbeit } = meldung;
  const rueckgabegrund = typeof meldung.rueckgabegrund === "string" ? meldung.rueckgabegrund.trim() : "";
  const gemeldet = gut + ausschuss + rueckgabe + nacharbeit;
  if (![gut, ausschuss, rueckgabe, nacharbeit].every(istStueckzahl) || !istPositiveStueckzahl(gemeldet)) {
    return { code: "MENGE_UNGUELTIG" as const };
  }
  if (rueckgabe > 0 && !rueckgabegrund) return { code: "RUECKGABEGRUND_FEHLT" as const };

  const bisher = abgeschlossen.gut + abgeschlossen.ausschuss + abgeschlossen.rueckgabe;
  if (!istPositiveStueckzahl(gesamt)
    || ![abgeschlossen.gut, abgeschlossen.ausschuss, abgeschlossen.rueckgabe, bisher].every(istStueckzahl)
    || bisher > gesamt) {
    return { code: "MENGENSTAND_WIDERSPRUCH" as const };
  }
  const offen = gesamt - bisher;
  if (gemeldet > offen) return { code: "MENGE_UEBER_OFFEN" as const, offen };

  return {
    code: "OK" as const,
    offen: offen - gut - ausschuss - rueckgabe,
    meldung: { gut, ausschuss, rueckgabe, nacharbeit, ...(rueckgabe > 0 ? { rueckgabegrund } : {}) },
  };
}

/** Prüft den Ersatz einer Meldung gegen alle übrigen belegten Teilmengen. */
export function berechneTeilmeldungsBerichtigung(
  gesamt: number,
  abgeschlossen: AbgeschlosseneStueckzahlen,
  vorher: Teilmeldung,
  nachher: Teilmeldung,
  grundEingabe: string,
) {
  const grund = typeof grundEingabe === "string" ? grundEingabe.trim() : "";
  if (!grund) return { code: "BERICHTIGUNGSGRUND_FEHLT" as const };

  const vorherGeschlossen = vorher.gut + vorher.ausschuss + vorher.rueckgabe;
  const allesGeschlossen = abgeschlossen.gut + abgeschlossen.ausschuss + abgeschlossen.rueckgabe;
  if (!istPositiveStueckzahl(gesamt)
    || ![vorher.gut, vorher.ausschuss, vorher.rueckgabe, vorher.nacharbeit, vorherGeschlossen,
      abgeschlossen.gut, abgeschlossen.ausschuss, abgeschlossen.rueckgabe, allesGeschlossen].every(istStueckzahl)
    || allesGeschlossen > gesamt) {
    return { code: "MENGENSTAND_WIDERSPRUCH" as const };
  }

  const andereMeldungen = {
    gut: abgeschlossen.gut - vorher.gut,
    ausschuss: abgeschlossen.ausschuss - vorher.ausschuss,
    rueckgabe: abgeschlossen.rueckgabe - vorher.rueckgabe,
  };
  if (![andereMeldungen.gut, andereMeldungen.ausschuss, andereMeldungen.rueckgabe].every(istStueckzahl)) {
    return { code: "MENGENSTAND_WIDERSPRUCH" as const };
  }

  if (nachher.gut === 0 && nachher.ausschuss === 0 && nachher.rueckgabe === 0 && nachher.nacharbeit === 0) {
    return {
      code: "OK" as const,
      grund,
      vorher,
      nachher: { gut: 0, ausschuss: 0, rueckgabe: 0, nacharbeit: 0 },
      offen: gesamt - (allesGeschlossen - vorherGeschlossen),
      gutDifferenz: -vorher.gut,
    };
  }

  const berichtigt = berechneTeilmeldung(gesamt, andereMeldungen, nachher);
  if (berichtigt.code !== "OK") return berichtigt;
  return {
    code: "OK" as const,
    grund,
    vorher,
    nachher: berichtigt.meldung,
    offen: berichtigt.offen,
    gutDifferenz: berichtigt.meldung.gut - vorher.gut,
  };
}

/** Stand aus den ursprünglichen Meldungen einer Auftragsposition. */
export function berechneTeilmeldungsstand(belege: readonly {
  eventId: string;
  gesamtStueckzahl: number;
  meldung: Teilmeldung;
  zurueckgenommen: boolean;
}[], absoluterAusschuss?: number) {
  const ersterBeleg = belege[0];
  if (!ersterBeleg) return null;

  const gesamtStueckzahl = ersterBeleg.gesamtStueckzahl;
  if (!istPositiveStueckzahl(gesamtStueckzahl)) throw Error("ORDER_ITEM_QUANTITY_TOTAL_INVALID");

  const abgeschlossen = { gut: 0, ausschuss: 0, rueckgabe: 0 };
  const meldungen = new Map<string, Teilmeldung>();
  for (const beleg of belege) {
    if (beleg.gesamtStueckzahl !== gesamtStueckzahl) throw Error("ORDER_ITEM_QUANTITY_TOTAL_CONFLICT");
    if (beleg.zurueckgenommen) continue;
    const bestand = absoluterAusschuss === undefined ? abgeschlossen : { ...abgeschlossen, ausschuss: 0 };
    const resultat = berechneTeilmeldung(gesamtStueckzahl, bestand, beleg.meldung);
    if (resultat.code !== "OK") throw Error("ORDER_ITEM_QUANTITY_HISTORY_INVALID");
    abgeschlossen.gut += resultat.meldung.gut;
    abgeschlossen.ausschuss += resultat.meldung.ausschuss;
    abgeschlossen.rueckgabe += resultat.meldung.rueckgabe;
    meldungen.set(beleg.eventId, resultat.meldung);
  }
  if (absoluterAusschuss !== undefined) abgeschlossen.ausschuss = absoluterAusschuss;
  const offen = gesamtStueckzahl - abgeschlossen.gut - abgeschlossen.ausschuss - abgeschlossen.rueckgabe;
  if (!istStueckzahl(abgeschlossen.ausschuss) || !istStueckzahl(offen)) throw Error("ORDER_ITEM_QUANTITY_SCRAP_CONFLICT");
  return { gesamtStueckzahl, abgeschlossen, offen, meldungen };
}
