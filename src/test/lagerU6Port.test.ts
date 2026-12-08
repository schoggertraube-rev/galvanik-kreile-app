// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";
import { bucheLagerAction, leseLagerBefehlsstandAction, leseLagerBestandslisteAction, leseLagerBewegungenAction } from "@/app/actions/lager.actions";
import {
  leseLagerInventurOriginalAction, leseLagerInventurZaehllisteAction,
  leseOffeneLagerInventurenAction, schliesseLagerInventurAbAction, starteLagerInventurAction,
} from "@/app/actions/lager-inventur.actions";
import { liesLagerV20Stand, type Command } from "@/modules/lager/public";
import { erstelleLagerPort } from "@/app/lager/LagerAppAdapter";

vi.mock("@/app/actions/lager.actions", () => ({
  bucheLagerAction: vi.fn(), bucheAuftragsverbrauchAction: vi.fn(), bucheLagerGegenbuchungAction: vi.fn(),
  leseLagerBefehlsstandAction: vi.fn(), leseLagerBestandslisteAction: vi.fn(), leseLagerBewegungenAction: vi.fn(),
}));
vi.mock("@/app/actions/lager-inventur.actions", () => ({
  leseLagerInventurOriginalAction: vi.fn(), leseLagerInventurZaehllisteAction: vi.fn(), leseOffeneLagerInventurenAction: vi.fn(),
  schliesseLagerInventurAbAction: vi.fn(), speichereLagerInventurZaehlungAction: vi.fn(), starteLagerInventurAction: vi.fn(),
}));

const lagerOrt = "01000000-0000-4000-8000-000000000001";
const werkstattOrt = "01000000-0000-4000-8000-000000000002";
const operationId = "01000000-0000-4000-8000-000000000003";
const fachzeit = "2026-11-26T07:00:00.000Z";
const artikelId = "TEST-Lagerartikel";
const quellen = {
  bestand: leseLagerBestandslisteAction,
  offeneInventuren: leseOffeneLagerInventurenAction,
  zaehlliste: leseLagerInventurZaehllisteAction,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(leseLagerBestandslisteAction).mockResolvedValue({ ok: true, data: {
    actor: { id: "TEST-login", name: "TEST Lager" }, inventur: true,
    capabilities: { book: true, count: true, closeInventory: false, configure: false,
      seePrices: false, seeTeamHistory: false, order: false },
    stockwerke: ["TEST EG"],
    rubriken: [{ id: "TEST-Gruppe", name: "TEST Gruppe", version: 1 }],
    orte: [
      { id: lagerOrt, stockwerk: "TEST EG", bereich: "TEST Lager", parentId: null, orttyp: "lager" },
      { id: werkstattOrt, stockwerk: "TEST EG", bereich: "TEST Werkstatt", parentId: null, orttyp: "werkstatt" },
    ],
    artikel: [{ artikelId, name: "TEST Artikel", variante: null, groesse: null, kurznummer: null,
      rubrikId: "TEST-Gruppe", version: 1, einheit: "kg", mindestmenge: null, zielmenge: null, schritte: null,
      quellOrtId: lagerOrt, zielOrtId: werkstattOrt, menge: "5", verfuegbar: "5", mengenqualitaet: "exakt",
      ortsbestand: [{ artikelId, artikelName: "TEST Artikel", ortId: lagerOrt, stockwerk: "TEST EG",
        bereich: "TEST Lager", parentId: null, einheit: "kg", menge: "5", mengenqualitaet: "exakt" }],
    }],
  } });
});

async function oeffneLager() {
  const ergebnis = await liesLagerV20Stand(quellen);
  if (!ergebnis.ok) throw Error(ergebnis.message);
  return erstelleLagerPort(ergebnis.data);
}

test("Ortswahl lädt vorhandene Zählung ohne selbst eine Inventur anzulegen", async () => {
  const port = await oeffneLager();
  const kopf = { erstelltAm: fachzeit, stichtag: "2026-11-26", status: "offen" as const };
  vi.mocked(leseLagerInventurZaehllisteAction).mockResolvedValue({ ok: true, data: [] });
  vi.mocked(leseOffeneLagerInventurenAction)
    .mockResolvedValueOnce({ ok: true, data: [] })
    .mockResolvedValueOnce({ ok: true, data: [{ ...kopf, id: "TEST-lokal", ortIds: [lagerOrt] }] })
    .mockResolvedValueOnce({ ok: true, data: [
      { ...kopf, id: "TEST-lokal", ortIds: [lagerOrt] },
      { ...kopf, id: "TEST-werkstatt", ortIds: [werkstattOrt] },
    ] })
    .mockResolvedValueOnce({ ok: true, data: [{ ...kopf, id: "TEST-alle", ortIds: null }] });

  expect((await port.load({ kind: "inventory", ortId: lagerOrt })).view.inventory).toBeNull();
  expect((await port.load({ kind: "inventory", ortId: lagerOrt })).view.inventory).toMatchObject({ id: "TEST-lokal" });
  expect((await port.load({ kind: "inventory", ortId: werkstattOrt })).view.inventory).toMatchObject({ id: "TEST-werkstatt" });
  expect((await port.load({ kind: "inventory", ortId: werkstattOrt })).view.inventory).toMatchObject({ id: "TEST-alle" });
  expect(leseLagerInventurZaehllisteAction).toHaveBeenNthCalledWith(3, "TEST-alle", werkstattOrt);
  expect(starteLagerInventurAction).not.toHaveBeenCalled();
});

test("Alle Artikel öffnet nur eine offene Inventur ohne Ortsgrenze", async () => {
  const port = await oeffneLager();
  const kopf = { erstelltAm: fachzeit, stichtag: "2026-11-26", status: "offen" as const };
  const ortInventuren = [
    { ...kopf, id: "TEST-lokal", ortIds: [lagerOrt] },
    { ...kopf, id: "TEST-werkstatt", ortIds: [werkstattOrt] },
  ];
  vi.mocked(leseOffeneLagerInventurenAction).mockResolvedValue({ ok: true, data: ortInventuren });
  vi.mocked(leseLagerInventurZaehllisteAction).mockResolvedValue({ ok: true, data: [] });

  expect((await port.load({ kind: "inventory", ortId: lagerOrt })).view.inventory).toMatchObject({ id: "TEST-lokal" });
  expect((await port.load({ kind: "inventory", ortId: null })).view.inventory).toBeNull();
  expect((await port.load()).view.inventory).toMatchObject({ id: "TEST-lokal" });
  expect(leseLagerInventurZaehllisteAction).not.toHaveBeenCalledWith("TEST-werkstatt", undefined);
  expect(starteLagerInventurAction).not.toHaveBeenCalled();

  vi.mocked(leseOffeneLagerInventurenAction).mockResolvedValue({
    ok: true, data: [...ortInventuren, { ...kopf, id: "TEST-alle", ortIds: null }],
  });
  expect((await port.load({ kind: "inventory", ortId: null })).view.inventory).toMatchObject({ id: "TEST-alle", scope: "all" });
  expect(leseLagerInventurZaehllisteAction).toHaveBeenLastCalledWith("TEST-alle", undefined);
  expect((await port.load()).view.inventory).toMatchObject({ id: "TEST-alle", scope: "all" });
});

test("Zwei Artikel bekommen eigene Zugangsquittungen, auch wenn der erste Bestätigungsaufruf doppelt ankommt", async () => {
  const lager = await leseLagerBestandslisteAction();
  if (!lager.ok) throw Error(lager.message);
  const ersterArtikel = lager.data.artikel[0];
  const zweiterArtikel = { ...ersterArtikel, artikelId: "TEST-Zweiter-Artikel", name: "TEST Zweiter Artikel" };
  vi.mocked(leseLagerBestandslisteAction).mockResolvedValue({ ok: true, data: {
    ...lager.data,
    artikel: [ersterArtikel, { ...zweiterArtikel, ortsbestand: zweiterArtikel.ortsbestand.map(zeile => ({
      ...zeile, artikelId: zweiterArtikel.artikelId, artikelName: zweiterArtikel.name,
    })) }],
  } });
  const port = await oeffneLager();
  const snapshot = await port.load();
  const weitererBefehl = "01000000-0000-4000-8000-000000000004";
  const ersterBeleg = "01000000-0000-4000-8000-000000000005";
  const zweiterBeleg = "01000000-0000-4000-8000-000000000006";
  const zugang = (product: string, id: string, revision: string): Command => ({
    commandId: id, occurredAt: fachzeit, expectedRevision: revision,
    operations: [{ kind: "receipt", operationId: id, args: [[{ product, stock: `${product}/${lagerOrt}`, qty: "2" }], id] }],
  });
  type Buchung = Extract<Awaited<ReturnType<typeof bucheLagerAction>>, { ok: true }>;
  vi.mocked(bucheLagerAction)
    .mockResolvedValueOnce({ ok: true, data: { eventId: ersterBeleg } } as Buchung)
    .mockResolvedValueOnce({ ok: true, data: { eventId: zweiterBeleg } } as Buchung);

  const ersterZugang = zugang(artikelId, operationId, snapshot.revision);
  const [erster, doppelt] = await Promise.all([port.execute(ersterZugang), port.execute(ersterZugang)]);
  expect(doppelt).toEqual(erster);
  expect(erster).toMatchObject({ status: "saved", eventId: ersterBeleg });
  if (erster.status !== "saved") throw Error("TEST_QUITTUNG_FEHLT");
  expect(await port.execute(zugang(zweiterArtikel.artikelId, weitererBefehl, erster.snapshot.revision)))
    .toMatchObject({ status: "saved", eventId: zweiterBeleg });
  expect(bucheLagerAction).toHaveBeenCalledTimes(2);
  expect(bucheLagerAction).toHaveBeenNthCalledWith(1, expect.objectContaining({
    movementType: "stock_in", inventoryItemId: artikelId, befehlId: operationId,
  }));
  expect(bucheLagerAction).toHaveBeenNthCalledWith(2, expect.objectContaining({
    movementType: "stock_in", inventoryItemId: zweiterArtikel.artikelId, befehlId: weitererBefehl,
  }));
});

test("Unklare Quittung wird über dieselbe Buchungskennung gelesen", async () => {
  const port = await oeffneLager();
  const snapshot = await port.load();
  const command: Command = {
    commandId: "TEST-Befehl", occurredAt: fachzeit, expectedRevision: snapshot.revision,
    operations: [{ kind: "quick", operationId, args: [
      artikelId, "1", "TEST-Schlüssel", "TEST-Lauf", { stock: `${artikelId}/${lagerOrt}`, to: werkstattOrt }, null,
    ] }],
  };
  vi.mocked(bucheLagerAction).mockResolvedValue({ ok: false, error: "NETWORK_ERROR", message: "TEST Verbindung" });
  vi.mocked(leseLagerBefehlsstandAction).mockResolvedValue({ ok: true, data: [{ befehlId: operationId, gebucht: true, eventId: "TEST-Ereignis" }] });

  expect(await port.execute(command)).toMatchObject({ status: "unknown" });
  expect(await port.getCommand(command.commandId)).toMatchObject({ status: "saved", eventId: "TEST-Ereignis" });
  expect(bucheLagerAction).toHaveBeenCalledTimes(1);
  expect(bucheLagerAction).toHaveBeenCalledWith(expect.objectContaining({ befehlId: operationId, zielOrtId: werkstattOrt }));
  expect(leseLagerBefehlsstandAction).toHaveBeenCalledWith([operationId]);
});

test("Das Inventurarchiv liest die abgeschlossenen Inventuren erst beim Öffnen", async () => {
  const port = await oeffneLager();
  const archiv = [{ id: "TEST-Archiv", stichtag: "2026-11-26", abschlussZeit: fachzeit, wer: "TEST Lager" }];
  vi.mocked(leseLagerInventurOriginalAction).mockResolvedValue({ ok: true, data: archiv });

  await port.load();
  expect(leseLagerInventurOriginalAction).not.toHaveBeenCalled();
  expect(await port.external({ kind: "inventory.archive" })).toEqual({ status: "done", value: archiv });
  expect(leseLagerInventurOriginalAction).toHaveBeenCalledWith();
});

test("Inventurabschluss gibt dieselbe Sitzung an den vorhandenen Abschluss und lädt danach den Betriebsstand", async () => {
  const port = await oeffneLager();
  const sessionId = "01000000-0000-4000-8000-000000000007";
  vi.mocked(leseOffeneLagerInventurenAction)
    .mockResolvedValueOnce({ ok: true, data: [{ erstelltAm: fachzeit, stichtag: "2026-11-26", status: "offen", id: sessionId, ortIds: null }] })
    .mockResolvedValueOnce({ ok: true, data: [] });
  vi.mocked(leseLagerInventurZaehllisteAction).mockResolvedValue({ ok: true, data: [] });
  vi.mocked(schliesseLagerInventurAbAction).mockResolvedValue({ ok: true, data: {
    sessionId, csv: { dokumentId: "TEST-Original", sha256: "0".repeat(64) },
  } });
  const snapshot = await port.load({ kind: "inventory", ortId: null });
  const quittung = await port.execute({
    commandId: "TEST-Abschluss", expectedRevision: snapshot.revision, occurredAt: fachzeit,
    operations: [{ kind: "closeCount", args: [], operationId }],
  });
  expect(schliesseLagerInventurAbAction).toHaveBeenCalledExactlyOnceWith({ sessionId, befehlId: operationId });
  expect(quittung).toMatchObject({ status: "saved", snapshot: { view: { inventory: null } } });
});

test("Das Zählblatt liest Buchungen für denselben Artikel und Ort ohne Preisfelder", async () => {
  const port = await oeffneLager();
  vi.mocked(leseLagerBewegungenAction).mockResolvedValue({ ok: true, data: [{
    id: "TEST-Bewegung", inventoryItemId: artikelId, movementType: "stock_in", quantity: 2,
    unit: "kg", createdBy: "TEST", createdAt: fachzeit, kalk_ek: 1,
  }] });
  expect(await port.external({ kind: "inventory.movements", artikelId, ortId: lagerOrt })).toEqual({
    status: "done", value: [{ id: "TEST-Bewegung", menge: 2, einheit: "kg", zeit: fachzeit }],
  });
  expect(leseLagerBewegungenAction).toHaveBeenCalledExactlyOnceWith({ artikelId, ortId: lagerOrt });
});

test("Bei ausgeschalteter Inventur liefert die Ortswahl keine Zähldaten", async () => {
  const bestand = await leseLagerBestandslisteAction();
  if (!bestand.ok) throw Error(bestand.message);
  vi.mocked(leseLagerBestandslisteAction).mockResolvedValue({ ok: true, data: {
    ...bestand.data, inventur: false, capabilities: { ...bestand.data.capabilities, count: false },
  } });

  expect(await liesLagerV20Stand(quellen, lagerOrt)).toMatchObject({ ok: false, error: "FORBIDDEN" });
  expect(leseOffeneLagerInventurenAction).not.toHaveBeenCalled();
  expect(leseLagerInventurZaehllisteAction).not.toHaveBeenCalled();
});
