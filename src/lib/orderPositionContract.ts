/** BAUPLAN formulare.position: the one unit/surface contract for writes and labels. */
export const ORDER_POSITION_UNITS = [
  { key: "stueck", label: "Stück", whole: true },
  { key: "kg", label: "kg", whole: false },
  { key: "dm2", label: "dm²", whole: false },
  { key: "satz", label: "Satz", whole: true },
  { key: "stunde", label: "Std.", whole: false },
] as const;

export const ORDER_POSITION_SURFACES = [
  { key: "verchromen", label: "Verchromen" },
  { key: "vernickeln", label: "Vernickeln" },
  { key: "verzinken", label: "Verzinken" },
  { key: "entchromen_pruefen", label: "Entchromen / prüfen" },
  { key: "offen", label: "noch zu klären" },
] as const;

export const ZINK_LAUFAUSFUEHRUNGEN = {
  blau_passiviert: { key: "zink_blau", label: "Zink-blau" },
  gelb_passiviert: { key: "zink_gelb", label: "Zink-gelb" },
} as const;

export type BadlaufOberflaeche = Exclude<OrderPositionSurface, "offen">
  | typeof ZINK_LAUFAUSFUEHRUNGEN[keyof typeof ZINK_LAUFAUSFUEHRUNGEN]["key"];

export function badlaufOberflaechenbezeichnung(oberflaeche: BadlaufOberflaeche) {
  return Object.values(ZINK_LAUFAUSFUEHRUNGEN).find(ausfuehrung => ausfuehrung.key === oberflaeche)?.label
    ?? orderPositionSurfaceLabel(oberflaeche);
}

export type OrderItemTeilmeldung = {
  gut: number;
  nacharbeit: number;
  ausschuss: number;
  rueckgabe: number;
  rueckgabegrund?: string;
  ausschussgrund?: string;
  gesamtStueckzahl?: number;
};

export type OrderItemTeilmeldungKorrektur = { meldungId: string; grund: string };

export function istOrderItemTeilmeldungKorrektur(value: unknown): value is OrderItemTeilmeldungKorrektur {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const korrektur = value as Record<string, unknown>;
  return Object.keys(korrektur).sort().join(",") === "grund,meldungId"
    && typeof korrektur.meldungId === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(korrektur.meldungId)
    && typeof korrektur.grund === "string" && korrektur.grund.trim().length > 0;
}

export function istOrderItemTeilmeldung(value: unknown): value is OrderItemTeilmeldung {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const meldung = value as Record<string, unknown>;
  const { gut, nacharbeit, ausschuss, rueckgabe, rueckgabegrund, ausschussgrund, gesamtStueckzahl } = meldung;
  const zahlen = [gut, nacharbeit, ausschuss, rueckgabe];
  if (!zahlen.every((menge): menge is number => typeof menge === "number" && Number.isSafeInteger(menge) && menge >= 0)) return false;
  const summe = zahlen.reduce((summe, menge) => summe + menge, 0);
  return Object.keys(meldung).every(key => ["gut", "nacharbeit", "ausschuss", "rueckgabe", "rueckgabegrund",
    "ausschussgrund", "gesamtStueckzahl"].includes(key))
    && Number.isSafeInteger(summe) && summe > 0
    && (gesamtStueckzahl === undefined || typeof gesamtStueckzahl === "number" && Number.isSafeInteger(gesamtStueckzahl) && gesamtStueckzahl > 0)
    && (rueckgabe === 0 && rueckgabegrund === undefined || typeof rueckgabegrund === "string" && rueckgabegrund.trim().length > 0)
    && (ausschuss === 0 && ausschussgrund === undefined || typeof ausschussgrund === "string" && ausschussgrund.trim().length > 0);
}

export type OrderPositionUnit = typeof ORDER_POSITION_UNITS[number]["key"];
export type OrderPositionSurface = typeof ORDER_POSITION_SURFACES[number]["key"];
/** Shared legacy vocabulary for writes, labels and the future HC9 reader.
 * The SQL parser is generated from this list; originals keep their own bytes. */
export const ORDER_POSITION_SURFACE_ALIASES = [
  { alias: "chrom", key: "verchromen" },
] as const satisfies readonly { alias: string; key: OrderPositionSurface }[];
export type OrderIntakeFreeTextUnit = OrderPositionUnit | typeof ORDER_POSITION_UNITS[number]["label"];
export const ORDER_INTAKE_FREE_TEXT_UNITS = ORDER_POSITION_UNITS.map(option => option.key);

export function normaliseOrderPositionUnit(value: unknown): OrderPositionUnit | null {
  if (typeof value !== "string") return null;
  return ORDER_POSITION_UNITS.find(option => option.key === value || option.label === value)?.key ?? null;
}

export function normaliseOrderPositionSurface(value: unknown): OrderPositionSurface | null {
  if (typeof value !== "string") return null;
  return ORDER_POSITION_SURFACES.find(option => option.key === value || option.label === value)?.key
    ?? ORDER_POSITION_SURFACE_ALIASES.find(option => option.alias === value)?.key ?? null;
}

/** HC9's approved whole-word rule, using only the existing central vocabulary.
 * No fuzzy/default assignment: two different matching surfaces remain a choice. */
export function suggestOrderPositionSurface(value:string):OrderPositionSurface|null {
  const words=value.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const variants=[...ORDER_POSITION_SURFACES.flatMap(option=>[{alias:option.key,key:option.key},{alias:option.label,key:option.key}]),...ORDER_POSITION_SURFACE_ALIASES];
  const keys=new Set(variants.filter(option=>{
    const candidate=option.alias.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return words.some((_,offset)=>candidate.every((word,index)=>words[offset+index]===word));
  }).map(option=>option.key));
  return keys.size===1?[...keys][0]:null;
}

export function orderPositionUnitLabel(value: string | null | undefined): string {
  if (!value) return "fehlt";
  const option = ORDER_POSITION_UNITS.find(option => option.key === value || option.label === value);
  if (!option) throw new Error("ORDER_POSITION_UNIT_UNKNOWN");
  return option.label;
}

export function orderPositionSurfaceLabel(value: string | null | undefined): string {
  if (!value) return "fehlt";
  const key = normaliseOrderPositionSurface(value);
  const option = ORDER_POSITION_SURFACES.find(option => option.key === key);
  if (!option) throw new Error("ORDER_POSITION_SURFACE_UNKNOWN");
  return option.label;
}

export function isOrderIntakeFreeTextUnit(value: string): value is OrderIntakeFreeTextUnit {
  return normaliseOrderPositionUnit(value) !== null;
}

export function orderPositionQuantityError(value: string | number, unit: string | null): string | null {
  if (typeof value === "string" && !value.trim()) return "Menge fehlt";
  const source = String(value).trim().replace(",", ".");
  const quantity = Number(source);
  const key = normaliseOrderPositionUnit(unit);
  const whole = key === null || ORDER_POSITION_UNITS.find(option => option.key === key)?.whole === true;
  if (!/^\d+(?:\.\d+)?$/.test(source) || !Number.isFinite(quantity) || quantity <= 0 || quantity > 99_999
    || (whole ? !Number.isSafeInteger(quantity) : (source.split(".")[1]?.length ?? 0) > 3)) {
    return whole ? "Menge 1–99 999 (ganze Zahl)" : "Menge größer 0, höchstens 3 Nachkommastellen";
  }
  return null;
}

export function orderPositionPriceError(cents: number | null, required: boolean): string | null {
  if (cents === null) return required ? "Preis fehlt" : null;
  return Number.isSafeInteger(cents) && cents >= 1 && cents <= 9_999_999 ? null : "Preis 0,01–99.999,99 €";
}

/** BAUPLAN A-71: entered free-text prices use 19%; legacy unpriced lines stay null. */
export const FREE_TEXT_VAT_RATE_BASIS_POINTS = 1900;
export function isOrderIntakeFreeTextPrice(cents: unknown, vat: unknown): boolean {
  return cents === null && vat === null
    || typeof cents === "number" && orderPositionPriceError(cents, false) === null && vat === FREE_TEXT_VAT_RATE_BASIS_POINTS;
}

/** The existing content command accepts a separate, nullable line VAT. Its
 * persisted events must be read under that same contract, not the intake one. */
export function isOrderContentPrice(cents: unknown, vat: unknown): boolean {
  return (cents === null || typeof cents === "number" && Number.isSafeInteger(cents) && cents >= 0 && cents <= 999_999_999)
    && (vat === null || [0, 700, 1900].includes(Number(vat)));
}

export function orderPositionEffortError(minutes: number | null, required: boolean): string | null {
  if (minutes === null) return required ? "Aufwand fehlt" : null;
  return Number.isSafeInteger(minutes) && minutes >= 0 && minutes <= 6000 && minutes % 5 === 0
    ? null : "Aufwand 0–6000 Min. in 5er-Schritten";
}
