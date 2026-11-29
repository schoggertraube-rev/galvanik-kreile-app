import { createHash } from "node:crypto";

export const bewegungsarten = [
  "umsatz", "kartenverkauf", "anbietergebuehr", "anbieterauszahlung", "anbietereinbehalt",
  "bareinnahme", "barausgabe", "ruecklastschrift", "erstattung", "sonstiges",
] as const;

export type RohBewegung = Readonly<{
  art: typeof bewegungsarten[number];
  buchungstag: string; valuta?: string | null;
  betragCents: number; waehrung: string;
  referenz?: string | null;
  eintragRef?: string | null;
  gegenparteiName?: string | null;
  gegenparteiIbanKurz?: string | null; gegenparteiIbanSha256?: string | null;
  verwendungszweck?: string | null;
  belegOriginalId?: string | null;
  original?: Readonly<{
    waehrung: string; betragCents: number;
    kurs: string;
    kursQuelle: string; kursDatum: string;
  }> | null;
}>;

export function normalisiereVerwendung(text: string): string {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("de-DE");
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function normalisiereKurs(kurs: string): string {
  const [ganz, nachkomma = ""] = kurs.split(".");
  return [ganz.replace(/^0+(?=\d)/u, ""), nachkomma.replace(/0+$/u, "")].filter(Boolean).join(".");
}

export function bildeQuellSchluessel(zeile: RohBewegung, vorherigeGleiche: number): string {
  const referenz = zeile.referenz?.trim();
  if (referenz) return `ref:${referenz}`;
  const fingerabdruck = sha256([
    zeile.buchungstag, zeile.valuta ?? "", zeile.betragCents, zeile.waehrung,
    zeile.gegenparteiIbanSha256 ?? "", normalisiereVerwendung(zeile.verwendungszweck ?? ""),
  ].join("|"));
  return `fp:${fingerabdruck}:${vorherigeGleiche + 1}`;
}

export function bewegungsDaten(zeile: RohBewegung) {
  return {
    art: zeile.art,
    buchungstag: zeile.buchungstag,
    valuta: zeile.valuta ?? null,
    betrag_cents: zeile.betragCents,
    waehrung: zeile.waehrung,
    transaktions_ref: zeile.referenz?.trim() || null,
    gegenpartei_name: zeile.gegenparteiName ?? null,
    gegenpartei_iban_kurz: zeile.gegenparteiIbanKurz ?? null,
    gegenpartei_iban_sha256: zeile.gegenparteiIbanSha256 ?? null,
    verwendungszweck: zeile.verwendungszweck ?? null,
    beleg_original_id: zeile.belegOriginalId?.toLowerCase() ?? null,
    original_waehrung: zeile.original?.waehrung ?? null,
    original_betrag_cents: zeile.original?.betragCents ?? null,
    kurs: zeile.original ? normalisiereKurs(zeile.original.kurs) : null,
    kurs_quelle: zeile.original?.kursQuelle ?? null,
    kurs_datum: zeile.original?.kursDatum ?? null,
  };
}

export function bildeInhaltHash(zeile: RohBewegung): string {
  return sha256(JSON.stringify(bewegungsDaten(zeile)));
}
