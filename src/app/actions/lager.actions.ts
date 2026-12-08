"use server";

import { readLagerEinstellungen, readLoggingSettings } from "@/modules/fundament/server-public";
import { observeAction, subjectForAction } from "@/modules/logging/server-public";
import {
  bestaetigeLagerEtikettZuordnung,
  bucheAuftragsverbrauch,
  bucheLagerEinzeln,
  bucheLagerGegenbuchung,
  leseLagerArtikelAltvertrag,
  getLagerArtikelZumStichtag,
  getLagerOrte,
  leseLagerBefehlsstand,
  leseLagerBewegungenAltvertrag,
  leseLagerBestandsliste,
  leseLagerOrtsbestand,
  speichereLagerStammdaten,
  type LagerBewegungssuche,
  type LagerPreisAufgabe,
  type LagerTaskPorts,
} from "@/modules/lager/server-public";
import { readCustomerProfile } from "@/modules/customers/server-public";
import { recordIntakeTaskEffect } from "@/modules/eingang/server-public";
import { synchronizeLagerBestandTask, synchronizeLagerEntwurfTask, synchronizeLagerPreisTask } from "@/modules/tasks/server-public";

const synchronisierePreisaufgabe: LagerPreisAufgabe = (tx, auth, artikelId, einheit, lesePreisstand) =>
  synchronizeLagerPreisTask(tx, auth, artikelId, einheit, {
    lesePreisstand,
    effect: (effectTx, akteur, aufgabe) => recordIntakeTaskEffect(effectTx, akteur, aufgabe, readCustomerProfile),
  });

const taskPorts: LagerTaskPorts = {
  synchronize: (tx, auth, sourceId, effect) =>
    synchronizeLagerEntwurfTask(tx, auth, sourceId, { effect }),
};

export async function speichereLagerStammdatenAction(input: unknown) {
  return observeAction("speichereLagerStammdatenAction", subjectForAction("speichereLagerStammdatenAction", input),
    () => speichereLagerStammdaten(input, taskPorts), readLoggingSettings);
}

export async function bestaetigeLagerEtikettZuordnungAction(input: unknown) {
  return observeAction("bestaetigeLagerEtikettZuordnungAction", subjectForAction("bestaetigeLagerEtikettZuordnungAction", input),
    () => bestaetigeLagerEtikettZuordnung(input, taskPorts), readLoggingSettings);
}

export async function leseLagerBestandslisteAction() {
  return observeAction("leseLagerBestandslisteAction", subjectForAction("leseLagerBestandslisteAction", undefined),
    leseLagerBestandsliste, readLoggingSettings);
}

export async function leseLagerOrtsbestandAction(suche: unknown) {
  return observeAction("leseLagerOrtsbestandAction", subjectForAction("leseLagerOrtsbestandAction", suche),
    () => leseLagerOrtsbestand(suche), readLoggingSettings);
}

export async function bucheLagerAction(input: unknown) {
  return observeAction("bucheLagerAction", subjectForAction("bucheLagerAction", input),
    () => bucheLagerEinzeln(input, readLagerEinstellungen, synchronizeLagerBestandTask, synchronisierePreisaufgabe),
    readLoggingSettings);
}

export async function bucheLagerGegenbuchungAction(input: unknown) {
  return observeAction("bucheLagerGegenbuchungAction", subjectForAction("bucheLagerGegenbuchungAction", input),
    () => bucheLagerGegenbuchung(input, readLagerEinstellungen, synchronizeLagerBestandTask), readLoggingSettings);
}

export async function bucheAuftragsverbrauchAction(input: unknown) {
  return observeAction("bucheAuftragsverbrauchAction", subjectForAction("bucheAuftragsverbrauchAction", input),
    () => bucheAuftragsverbrauch(input, readLagerEinstellungen, synchronizeLagerBestandTask, synchronisierePreisaufgabe),
    readLoggingSettings);
}

type EntnahmeArtikel = import("@/lib/types/inventory").InventoryItem & {
  entnahme?: { revision: number; einheit: string; orte: { id: string; bereich: string; stockwerk: string }[] };
};

export async function leseLagerBestandAction(artikelId?: string, fuerEntnahme = false): Promise<import("@/lib/server/authHelper").ActionResult<EntnahmeArtikel[]>> {
  return observeAction("leseLagerBestandAction", subjectForAction("leseLagerBestandAction", { artikelId }), async () => {
    const bestand = await leseLagerArtikelAltvertrag(readLagerEinstellungen, artikelId);
    if (!bestand.ok || !fuerEntnahme || !artikelId || !bestand.data.length) return bestand;
    const [stamm, orte] = await Promise.all([getLagerArtikelZumStichtag(artikelId, new Date()), getLagerOrte()]);
    if (!stamm.ok) return {ok:false as const, error:stamm.code, message:"Der Artikel konnte nicht zur Entnahme geöffnet werden."};
    if (!orte.ok) return {ok:false as const, error:orte.code, message:"Die Entnahmeorte konnten nicht geöffnet werden."};
    const artikel = stamm.data?.artikel;
    const einheit = artikel?.basiseinheit;
    if (!artikel || !einheit || artikel.status !== "aktiv") return {ok:false as const,error:"VALIDATION_ERROR" as const,message:"Der Artikel braucht eine aktive Fassung mit Basiseinheit."};
    const entnahmeorte = orte.data.map(({id, bereich, stockwerk}) => ({id, bereich, stockwerk}));
    return {ok:true as const,data:bestand.data.map(row => ({...row,entnahme:{revision:artikel.version,einheit,orte:entnahmeorte}}))};
  }, readLoggingSettings);
}

export async function leseLagerBewegungenAction(suche?: LagerBewegungssuche) {
  return observeAction("leseLagerBewegungenAction", subjectForAction("leseLagerBewegungenAction", suche),
    () => leseLagerBewegungenAltvertrag(suche), readLoggingSettings);
}

export async function leseLagerBefehlsstandAction(befehlIds: readonly string[]) {
  return observeAction("leseLagerBefehlsstandAction", subjectForAction("leseLagerBefehlsstandAction", befehlIds),
    () => leseLagerBefehlsstand(befehlIds), readLoggingSettings);
}
