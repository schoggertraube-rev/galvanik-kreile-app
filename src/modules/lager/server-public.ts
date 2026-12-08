import "server-only";

import { hasLagerCapability } from "@/lib/auth/authorizationContract";
import { resolveAuthorization } from "@/lib/server/authorization";
import { withPrivilegedTenantTransaction } from "@/lib/server/privilegedDb";
import {
  leseLagerArtikel,
  leseLagerGebindeZumStichtag,
  leseLagerEntwuerfeFuerHeute,
  leseLagerMetallkurs,
  leseLagerMetallstamm,
  leseLagerOrte,
  type MetallkursSuche,
} from "./server/stammdatenLesen";

import { istStammauftrag, type Stammantwort } from "./stammbefehl";
import { schreibeLagerStamm, type LagerTaskPorts } from "./server/stammdatenSchreiben";
export type { LagerTaskPorts } from "./server/stammdatenSchreiben";

const artikelIdMuster = /^[A-Za-z0-9_-]{1,128}$/;

export async function getLagerArtikelZumStichtag(artikelId: string, fachzeit: Date) {
  const auth = await resolveAuthorization();
  if (!auth.ok) return { ok: false, code: "UNAUTHORIZED" } as const;
  if (!hasLagerCapability(auth.data, "lager.lesen")) return { ok: false, code: "FORBIDDEN" } as const;
  if (!artikelIdMuster.test(artikelId) || !(fachzeit instanceof Date) || !Number.isFinite(fachzeit.getTime())) {
    return { ok: false, code: "VALIDATION_ERROR" } as const;
  }

  return withPrivilegedTenantTransaction(auth.data, async (tx) => {
    const { tenantId } = auth.data;
    const artikel = await leseLagerArtikel(tx, tenantId, artikelId);
    if (!artikel) return { ok: true, data: null } as const;
    const gebinde = await leseLagerGebindeZumStichtag(tx, tenantId, artikel.id, fachzeit);
    return { ok: true, data: { artikel, gebinde } } as const;
  });
}

export async function getLagerMetallstamm(artikelId: string) {
  const auth = await resolveAuthorization();
  if (!auth.ok) return { ok: false, code: "UNAUTHORIZED" } as const;
  if (!hasLagerCapability(auth.data, "lager.werte")) return { ok: false, code: "FORBIDDEN" } as const;
  if (!artikelIdMuster.test(artikelId)) return { ok: false, code: "VALIDATION_ERROR" } as const;

  return withPrivilegedTenantTransaction(auth.data, async (tx) => ({
    ok: true, data: await leseLagerMetallstamm(tx, auth.data.tenantId, artikelId),
  } as const));
}

export async function getLagerMetallkurs(suche: MetallkursSuche) {
  const auth = await resolveAuthorization();
  if (!auth.ok) return { ok: false, code: "UNAUTHORIZED" } as const;
  if (!hasLagerCapability(auth.data, "lager.werte")) return { ok: false, code: "FORBIDDEN" } as const;
  const datum = new Date(suche.datum);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(suche.datum) || !Number.isFinite(datum.getTime())
      || datum.toISOString().slice(0, 10) !== suche.datum || suche.datum.startsWith("0000")
      || !suche.metall.trim() || !suche.quelle.trim()) {
    return { ok: false, code: "VALIDATION_ERROR" } as const;
  }

  return withPrivilegedTenantTransaction(auth.data, async (tx) => ({
    ok: true, data: await leseLagerMetallkurs(tx, auth.data.tenantId, suche),
  } as const));
}

export async function speichereLagerStammdaten(auftrag: unknown, ports: LagerTaskPorts): Promise<Stammantwort> {
  const auth = await resolveAuthorization();
  if (!auth.ok) return { ok: false, code: "UNAUTHENTICATED" };
  if (!istStammauftrag(auftrag)) return { ok: false, code: "VALIDATION_ERROR" };
  return schreibeLagerStamm(auth.data, auftrag, ports);
}

/** Verknüpft die im Eingang bestätigte Variantenwahl mit dem dort gesicherten Original. */
export async function bestaetigeLagerEtikettZuordnung(input: unknown, ports: LagerTaskPorts): Promise<Stammantwort> {
  if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).sort().join(",") !== "artikelId,befehlId,eingangId,fotoId,version") {
    return { ok: false, code: "VALIDATION_ERROR" };
  }
  const value = input as Record<string, unknown>;
  return speichereLagerStammdaten({
    befehlId: value.befehlId,
    daten: {
      art: "artikel.foto_zuordnen",
      id: value.artikelId,
      version: value.version,
      fotoId: value.fotoId,
      eingangId: value.eingangId,
    },
  }, ports);
}

export async function getLagerEntwuerfeFuerHeute() {
  const auth = await resolveAuthorization();
  if (!auth.ok) return { ok: false, code: "UNAUTHORIZED" } as const;
  if (!hasLagerCapability(auth.data, "lager.stamm")) return { ok: false, code: "FORBIDDEN" } as const;
  return withPrivilegedTenantTransaction(auth.data, async (tx) => ({
    ok: true, data: await leseLagerEntwuerfeFuerHeute(tx, auth.data.tenantId),
  } as const));
}

export { readMetallstammInTransaction, readMetallkursInTransaction } from "./metall-intern";
export { readLagerBestandsqualifikationInTransaction } from "./server/stammdatenLesen";
export { lagerBefehlId } from "./befehlId";

export async function getLagerOrte() {
  const auth = await resolveAuthorization();
  if (!auth.ok) return { ok: false, code: "UNAUTHORIZED" } as const;
  if (!hasLagerCapability(auth.data, "lager.lesen")) return { ok: false, code: "FORBIDDEN" } as const;
  return withPrivilegedTenantTransaction(auth.data, async (tx) => ({
    ok: true, data: await leseLagerOrte(tx, auth.data.tenantId),
  } as const));
}

export { bucheLagerEinzeln, bucheLagerGegenbuchung } from "./server-buchung";
export type { LagerBuchungsbeleg, LagerBestandsaufgabe } from "./server-buchung";
export { leseLagerArtikelAltvertrag, leseLagerBewegungenAltvertrag, leseLagerBefehlsstand,
  leseLagerBestandsliste, leseLagerOrtsbestand } from "./server-bestand";
export type { LagerBewegungssuche } from "./server-bestand";
export { bucheAuftragsverbrauch, leseLagerAuftragsmaterialInTransaction,
  leseLagerW1Vorschlaege, leseLagerW1VorschlaegeInTransaction, entscheideLagerW1Vorschlag } from "./server-w1";
export { speichereLagerBadanalyseInTransaction, leseLagerBadprozessbestandInTransaction } from "./server-badanalyse";
export { leseAuftragsmaterial, leseLagerMaterialpositionenInTransaction } from "./server-material";
export { hinterlegeLagerPreis, type LagerPreisAufgabe } from "./server-preis";
export { starteLagerInventur, leseOffeneLagerInventuren, leseLagerInventurZaehlliste,
  speichereLagerInventurZaehlung, setzeLagerInventurGrund } from "./server-inventur";
export { leseLagerInventurwerte } from "./server-inventurwerte";
export { schliesseLagerInventurAb, starteLagerInventurNachtrag, leseLagerInventurOriginal } from "./server-inventurabschluss";
export { leseLagerInventurVergleich } from "./server-inventurvergleich";
