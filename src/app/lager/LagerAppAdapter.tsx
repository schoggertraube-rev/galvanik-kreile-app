"use client";

import { useState } from "react";
import { berlinCalendarDay } from "@/lib/domain/workingDays";
import {
  bucheAuftragsverbrauchAction, bucheLagerAction, bucheLagerGegenbuchungAction,
  leseLagerBefehlsstandAction, leseLagerBestandslisteAction, leseLagerBewegungenAction,
} from "@/app/actions/lager.actions";
import {
  leseLagerInventurOriginalAction, leseLagerInventurZaehllisteAction, leseOffeneLagerInventurenAction, schliesseLagerInventurAbAction,
  speichereLagerInventurZaehlungAction, starteLagerInventurAction,
} from "@/app/actions/lager-inventur.actions";
import {
  lagerInventurZaehlbefehl, lagerMaterialBefehle, liesLagerV20Stand,
  LagerModule, type Command, type CommandResult, type LagerPort, type Runtime,
} from "@/modules/lager/public";
import { LAGER_BUCHUNG_COPY as BUCHUNG } from "@/ui/lagerBuchungCopy";
import { LAGER_INVENTUR_COPY as INVENTUR } from "@/ui/lagerInventurCopy";
import { LAGER_OBERFLAECHE_COPY as COPY } from "@/ui/lagerOberflaecheCopy";

export type LagerAnsichtsstand = Extract<Awaited<ReturnType<typeof liesLagerV20Stand>>, { ok: true }>["data"];
type Antwort = { ok: true; eventId?: string } | { ok: false; error: string; message: string };
type Schreibaufruf = () => Promise<Antwort>;
const quellen = {
  bestand: leseLagerBestandslisteAction,
  offeneInventuren: leseOffeneLagerInventurenAction,
  zaehlliste: leseLagerInventurZaehllisteAction,
};

function bereiteBuchungVor(befehl: Command, { view }: LagerAnsichtsstand): Schreibaufruf | string {
  const [operation] = befehl.operations;
  if (!operation || befehl.operations.length !== 1) return BUCHUNG.eingabeUngueltig;
  const { operationId } = operation;
  switch (operation.kind) {
    case "quick":
    case "receipt": {
      if (operation.kind === "receipt" && operation.args[0].length !== 1) return BUCHUNG.eingabeUngueltig;
      const auftraege = lagerMaterialBefehle(operation, view, befehl.occurredAt, () => operationId, befehl.workContext);
      if (!auftraege.ok) return auftraege.message;
      const [auftrag] = auftraege.auftraege;
      return async () => {
        const quittung = await (auftrag.orderId === null ? bucheLagerAction(auftrag) : bucheAuftragsverbrauchAction(auftrag));
        return quittung.ok ? { ok: true, eventId: quittung.data.eventId } : quittung;
      };
    }
    case "undo":
      return () => bucheLagerGegenbuchungAction({
        befehlId: operationId, ursprungId: operation.args[0], fachzeit: befehl.occurredAt,
      });
    case "startCount": {
      const ortId = view.inventurOrtId;
      if (!ortId || operation.args[0] !== `place:${ortId}`) return INVENTUR.eingabe;
      const stichtag = berlinCalendarDay(new Date(befehl.occurredAt));
      return () => starteLagerInventurAction({ sessionId: operationId, stichtag, ortIds: [ortId] });
    }
    case "count": {
      if (!view.inventory) return INVENTUR.belegt;
      const auftrag = lagerInventurZaehlbefehl(operation, view.inventory, befehl.occurredAt, operationId);
      if (!auftrag) return INVENTUR.eingabe;
      return async () => {
        const quittung = await speichereLagerInventurZaehlungAction(auftrag);
        if (!quittung.ok || quittung.data.code === "OK") return quittung;
        return { ok: false, error: "CONFLICT", message: quittung.data.message ?? INVENTUR.erneut };
      };
    }
    case "closeCount": {
      if (!view.inventory) return INVENTUR.belegt;
      const sessionId = view.inventory.id;
      return () => schliesseLagerInventurAbAction({ sessionId, befehlId: operationId });
    }
    default:
      return COPY.text0230;
  }
}

export function erstelleLagerPort(initial: LagerAnsichtsstand): LagerPort {
  let stand = initial;
  let initialOffen = true;
  let offen: { commandId: string; operationId: string; schreiben: Schreibaufruf; gebucht: boolean; eventId?: string } | null = null;
  let laufend: { commandId: string; antwort: Promise<CommandResult> } | null = null;

  async function lies(ortId?: string | null, nurOffeneGesamtinventurUebernehmen = false) {
    const antwort = await liesLagerV20Stand(quellen, ortId);
    if (!antwort.ok) throw Error(antwort.message);
    if (!nurOffeneGesamtinventurUebernehmen || antwort.data.view.inventory) stand = antwort.data;
    return structuredClone(antwort.data);
  }

  const inventurOrt = () => stand.view.inventurOrtId ?? (stand.view.inventory?.scope === "all" ? null : undefined);

  const statusOffen = (commandId: string): CommandResult => ({
    status: "unknown", commandId, message: COPY.text0003,
  });

  async function quittiere(commandId: string): Promise<CommandResult> {
    const snapshot = await lies(inventurOrt());
    const eventId = offen?.eventId;
    offen = null;
    return { status: "saved", commandId, snapshot, ...(eventId && { eventId }) };
  }

  async function ausfuehren(befehl: Command): Promise<CommandResult> {
    const { commandId } = befehl;
    if (offen && offen.commandId !== commandId) return statusOffen(commandId);
    if (!offen) {
      if (befehl.expectedRevision !== stand.revision) {
        return { status: "conflict", commandId, snapshot: structuredClone(stand), message: BUCHUNG.artikelGeaendert };
      }
      if (befehl.operations.length === 1 && befehl.operations[0].kind === "refreshCount") {
        return quittiere(commandId);
      }
      const schreiben = bereiteBuchungVor(befehl, stand);
      if (typeof schreiben === "string") return { status: "rejected", commandId, message: schreiben };
      offen = { commandId, operationId: befehl.operations[0].operationId, schreiben, gebucht: false };
    }
    if (offen.gebucht) return quittiere(commandId);
    const antwort = await offen.schreiben();
    if (antwort.ok) {
      offen.gebucht = true;
      offen.eventId = antwort.eventId;
      return quittiere(commandId);
    }
    if (["DB_ERROR", "NETWORK_ERROR", "UNKNOWN"].includes(antwort.error)) return statusOffen(commandId);
    offen = null;
    if (antwort.error === "CONFLICT") {
      return { status: "conflict", commandId, snapshot: await lies(inventurOrt()), message: antwort.message };
    }
    return { status: "rejected", commandId, message: antwort.message };
  }

  async function liesQuittung(commandId: string): Promise<CommandResult> {
    if (!offen || offen.commandId !== commandId) return statusOffen(commandId);
    if (!offen.gebucht) {
      const befehl = await leseLagerBefehlsstandAction([offen.operationId]);
      if (!befehl.ok || !befehl.data[0]?.gebucht) return statusOffen(commandId);
      offen.gebucht = true;
      offen.eventId = befehl.data[0].eventId ?? undefined;
    }
    return quittiere(commandId);
  }

  function mitLaufendemBefehl(commandId: string, leseOderSchreibe: () => Promise<CommandResult>) {
    if (laufend) return laufend.commandId === commandId ? laufend.antwort : Promise.resolve(statusOffen(commandId));
    const antwort = leseOderSchreibe().finally(() => { laufend = null; });
    laufend = { commandId, antwort };
    return antwort;
  }

  return {
    load(entry) {
      if (initialOffen) {
        initialOffen = false;
        if (entry?.kind !== "inventory" || entry.ortId === undefined) return Promise.resolve(structuredClone(stand));
      }
      const ortId = entry?.kind === "inventory" ? entry.ortId : entry ? undefined : inventurOrt();
      return lies(ortId, entry?.kind === "inventory" && ortId === null);
    },
    execute(befehl) {
      return mitLaufendemBefehl(befehl.commandId, () => ausfuehren(befehl));
    },
    getCommand(commandId) {
      return mitLaufendemBefehl(commandId, () => liesQuittung(commandId));
    },
    async external(anfrage, signal) {
      if (anfrage.kind === "inventory.movements") {
        const { artikelId, ortId } = anfrage;
        const antwort = await leseLagerBewegungenAction({ artikelId, ortId });
        if (!antwort.ok) return { status: "rejected", message: antwort.message };
        return { status: "done", value: antwort.data.map(bewegung => ({
          id: bewegung.id,
          menge: bewegung.quantity,
          einheit: bewegung.unit,
          zeit: bewegung.fachzeit ?? bewegung.createdAt,
        })) };
      }
      if (anfrage.kind === "inventory.archive") {
        const archiv = await leseLagerInventurOriginalAction();
        if (!archiv.ok) return { status: "rejected", message: archiv.message };
        if (!signal?.aborted && Array.isArray(archiv.data)) return { status: "done", value: archiv.data };
      }
      if (anfrage.kind === "inventory.export" && anfrage.format === "csv") {
        const original = await leseLagerInventurOriginalAction(anfrage.inventoryId, "csv");
        if (!original.ok) return { status: "rejected", message: original.message };
        if (!signal?.aborted && !Array.isArray(original.data)) {
          const datei = new Blob([Uint8Array.from(original.data.inhalt)], { type: "text/csv" });
          const url = URL.createObjectURL(datei);
          const link = document.createElement("a");
          link.href = url;
          link.download = `Inventur-${anfrage.inventoryId}.csv`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
          return { status: "done" };
        }
      }
      return { status: "unavailable", message: COPY.text0230 };
    },
  };
}

const runtime: Runtime = { now: () => new Date().toISOString(), newId: () => crypto.randomUUID() };

export function LagerAppAdapter({ initial }: { initial: LagerAnsichtsstand }) {
  const [port] = useState(() => erstelleLagerPort(initial));
  return <LagerModule port={port} runtime={runtime} />;
}
