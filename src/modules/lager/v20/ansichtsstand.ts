import { LAGER_BUCHUNG_COPY } from "@/ui/lagerBuchungCopy";
import { LAGER_INVENTUR_COPY } from "@/ui/lagerInventurCopy";
import type { leseLagerBestandsliste } from "../server-bestand";
import type { leseLagerInventurZaehlliste, leseOffeneLagerInventuren } from "../server-inventur";
import { inventurFuerLagerort, lagerBestandsansicht, lagerInventuransicht } from "./bestandsansicht";
import type { LagerSnapshot } from "./port";

type Quellen = {
  bestand: typeof leseLagerBestandsliste;
  offeneInventuren: typeof leseOffeneLagerInventuren;
  zaehlliste: typeof leseLagerInventurZaehlliste;
};

export async function liesLagerV20Stand(quellen: Quellen, ortId?: string | null) {
  const bestand = await quellen.bestand();
  if (!bestand.ok) return bestand;
  const { actor, capabilities, inventur: inventurAktiv } = bestand.data;
  const ansicht = lagerBestandsansicht(bestand.data);
  let inventory: ReturnType<typeof lagerInventuransicht> | null = null;

  if (ortId !== undefined) {
    if (!capabilities.count) {
      return { ok: false, error: "FORBIDDEN", message: LAGER_INVENTUR_COPY.recht } as const;
    }
    if (ortId !== null && !ansicht.places.some(ort => ort.id === ortId && ort.kind !== "process")) {
      return { ok: false, error: "NOT_FOUND", message: LAGER_BUCHUNG_COPY.ortFehlt } as const;
    }
    const offene = await quellen.offeneInventuren();
    if (!offene.ok) return offene;
    const auswahl = inventurFuerLagerort(offene.data, ortId);
    const kopf = auswahl && offene.data.find(sitzung => sitzung.id === auswahl.sessionId);
    if (kopf) {
      const zeilen = await quellen.zaehlliste(kopf.id, ortId ?? undefined);
      if (!zeilen.ok) return zeilen;
      const inventur = lagerInventuransicht(kopf, zeilen.data, ansicht.stocks);
      inventory = ortId === null ? inventur : { ...inventur, scope: `place:${ortId}` };
    }
  }

  const view = {
    ...ansicht, inventory, inventurAktiv, inventurOrtId: ortId ?? null,
    connection: { activeWork: null, receivingDraft: null, workLinks: [] },
    people: [{ ...actor, permissions: { teamHistory: capabilities.seeTeamHistory, inventoryValues: capabilities.seePrices } }],
    events: [], archives: [], commands: [], quickRuns: [], orders: [], imports: [], documents: [],
    annotations: [], labels: [], mappings: [], printJobs: [],
    commercial: { groups: {}, purchases: [], offers: [], drafts: [] },
  };
  const bytes = new TextEncoder().encode(JSON.stringify([actor, capabilities, view]));
  const hash = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const revision = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
  return {
    ok: true,
    data: {
      revision, actor, capabilities, view,
      mode: "connected", now: new Date().toISOString(), timeZone: "Europe/Berlin",
      pendingCommands: [],
    } satisfies LagerSnapshot,
  } as const;
}
