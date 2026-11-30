// @vitest-environment node
// Byte-identical TEST originals. Only Graph and document recognition are doubled.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, expect, test, vi } from "vitest";

const tenant = vi.hoisted(() => "TEST-ablauf-" + globalThis.crypto.randomUUID());
vi.mock("@/lib/tenant", () => ({ KREILE_TENANT_SLUG: tenant }));
vi.mock("@/lib/server/azureDocumentIntelligence", async importOriginal => ({
  ...await importOriginal<object>(),
  analyzeWithAzureDocumentIntelligence: async () => ({ code: "IN_KLAERUNG", message: "TEST ohne Texterkennung" }),
}));

import {
  createFixture, enableOutlookTestFixture, full, nativeFetch, sql, withSession,
} from "../../../e2e/ablauf/replayHarness";
import { importOutlookMailAction } from "@/app/actions/communications.actions";
import { createCustomerAction } from "@/app/actions/customers.actions";
import {
  clarifyIncomingInvoiceAction, confirmIntakeOriginalAction, finishIntakeFileAction, getIncomingInvoiceAction, openIntakeOriginalAction,
  prepareIntakeFileAction, saveIncomingInvoiceAction, selectIntakeConcernAction,
} from "@/app/actions/eingang.actions";
import { resolveAuthorization } from "@/lib/server/authorization";
import { withPrivilegedTenantTransaction } from "@/lib/server/privilegedDb";
import type { InvoiceSaveInput } from "@/modules/eingang/public";
import { sperreLieferantenrechnungFuerGeldInTransaction } from "@/modules/eingang/server-public";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || databaseUrl !== process.env.H18_EXPECTED_DATABASE_URL || new URL(databaseUrl).hostname !== "127.0.0.1") {
  throw Error("TEST_ORIGINAL_REPLAY_DATENBANK_FEHLT");
}

beforeAll(enableOutlookTestFixture);

const fixtures = new URL("../../../e2e/fixtures/unternehmercockpit/", import.meta.url);
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function original(name: string, mime = "application/pdf") {
  const bytes = readFileSync(new URL(name, fixtures));
  return { name, bytes, mime, sha256: hash(bytes) };
}

type Original = ReturnType<typeof original>;
type Source = { itemId: string; fileId: string };

async function supplier(name: string) {
  const saved = await withSession(full, () => createCustomerAction({
    clientEventId: randomUUID(), customerType: "lieferant", companyName: name, country: "DE",
  }));
  if (saved.code !== "OK") throw Error("TEST_LIEFERANT_FEHLT:" + saved.code);
  return saved.receipt.customerId;
}

async function receive(original: Original): Promise<Source> {
  const itemId = randomUUID();
  const fileId = randomUUID();
  const { name, mime, bytes, sha256 } = original;
  const grant = await withSession(full, () => prepareIntakeFileAction({
    itemId, fileId, name, mime, bytes: bytes.length, sha256, captureOrigin: "dokument",
  }));
  if (grant.code !== "OK") throw Error("TEST_ORIGINAL_UPLOAD:" + grant.code);
  if (grant.upload) {
    const url = new URL("/storage/v1/object/upload/sign/" + grant.upload.bucket + "/" + grant.upload.path,
      process.env.NEXT_PUBLIC_SUPABASE_URL);
    expect(url.hostname).toBe("127.0.0.1");
    url.searchParams.set("token", grant.upload.token);
    const uploaded = await nativeFetch(url, {
      method: "PUT", headers: { "content-type": mime, "x-upsert": "false" }, body: new Uint8Array(bytes),
    });
    expect(uploaded.ok).toBe(true);
  }
  expect(await withSession(full, () => finishIntakeFileAction(fileId), true)).toMatchObject({ code: "OK" });
  return { itemId, fileId };
}

async function invoiceInput(source: Source, lieferantId: string, nummer: string, brutto: string,
  pages?: InvoiceSaveInput["pages"]): Promise<InvoiceSaveInput> {
  const read = await withSession(full, () => getIncomingInvoiceAction({ id: source.itemId, fileId: source.fileId }));
  if (read.code !== "OK") throw Error("TEST_RECHNUNGSFORMULAR:" + read.code);
  return {
    ...source, version: read.view.item.version, clientKey: randomUUID(), ...(pages ? { pages } : {}),
    fields: { lieferantId, nummer, datum: "2026-11-03", netto: brutto, ust: brutto ? "0,00" : "",
      brutto, faelligAm: brutto ? "2026-11-30" : "", iban: "", ibanGeprueft: false },
    status: "offen", paidDate: null, proofFileId: null, duplicateId: null, duplicateReason: null, unclearReason: null,
  };
}

async function save(input: InvoiceSaveInput) {
  const saved = await withSession(full, () => saveIncomingInvoiceAction(input));
  if (saved.code !== "OK") throw Error("TEST_RECHNUNG:" + saved.code + " " + saved.message);
  return saved.invoice;
}

async function openOriginal(input: { fileId: string; invoiceId?: string }, bytes: Uint8Array,
  actor = full) {
  const opened = await withSession(actor, () => openIntakeOriginalAction({ ...input, clientEventId: randomUUID() }));
  if (opened.code !== "OK" || !opened.original.downloadUrl) throw Error("TEST_ORIGINAL_LESEN:" + opened.code);
  const download = await nativeFetch(opened.original.downloadUrl);
  expect(download.ok).toBe(true);
  expect(Buffer.from(await download.arrayBuffer())).toEqual(bytes);
  return opened.original;
}

async function deliverTwice(mail: Original, files: readonly Original[]) {
  const id = "TEST-MAIL-1";
  const message = {
    id, internetMessageId: "<TEST-MAIL-1@example.invalid>", receivedDateTime: "2026-11-03T08:00:00Z",
    subject: "TEST | Zwei Lieferantenrechnungen", hasAttachments: true,
    from: { emailAddress: { address: "lieferant@example.invalid" } },
    body: { contentType: "text", content: "TEST zwei Lieferantenrechnungen" },
  };
  const attachments = files.map(({ name, mime, bytes }) => ({
    id: name, name, contentType: mime, size: bytes.length, isInline: false, contentBytes: bytes.toString("base64"),
  }));
  let graphCalls = 0;
  const graph = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname === "login.microsoftonline.com") return Response.json({ access_token: "TEST-Graph-Token".repeat(3) });
    if (url.hostname !== "graph.microsoft.com") return nativeFetch(input, init);
    graphCalls++;
    if (url.pathname.endsWith("/$value")) return new Response(new Uint8Array(mail.bytes));
    if (url.pathname.endsWith("/attachments")) return Response.json({ value: attachments });
    return Response.json(message);
  });
  try {
    const received = await withSession(full, () => importOutlookMailAction(id, { deferDispatchReply: true }));
    if (received.code !== "OK") throw Error("TEST_MAIL_ORIGINAL:" + received.code);
    const calls = graphCalls;
    expect(calls).toBeGreaterThan(0);
    expect(await withSession(full, () => importOutlookMailAction(id, { deferDispatchReply: true })))
      .toMatchObject({ code: "OK", itemId: received.itemId, replayed: true });
    expect(graphCalls).toBe(calls);
    return received.itemId;
  } finally {
    graph.mockRestore();
  }
}

test("I01: dieselbe Mail bleibt ein Eingang, Misch-PDF bewahrt die Dublette und beide Originale", async () => {
  const mail = original("TEST-MAIL-1.eml", "message/rfc822");
  const pdfA = original("TEST-L-A.pdf");
  const pdfB = original("TEST-L-B.pdf");
  expect([mail.sha256, pdfA.sha256, pdfB.sha256]).toEqual([
    "55bfbcbda1f09fe4f16e9a9d114effd5cead10d5e2d57491b3023bbf5866252a",
    "036cd4e9089b44a8c53d58704e253815cb34d72624aabba4fa148d0d8a7376a9",
    "ead82b7d5ff07dc5ee4b905aaa32d0eb1438cea4527e02141c875eba16f4ae4d",
  ]);
  const itemId = await deliverTwice(mail, [pdfA, pdfB]);
  const files = await sql<{ id: string; sha256: string }[]>`
    SELECT id::text, sha256 FROM public.intake_file WHERE tenant_id=${tenant} AND item_id=${itemId}::uuid
  `;
  expect(files.map(file => file.sha256).sort()).toEqual([mail.sha256, pdfA.sha256, pdfB.sha256].sort());
  expect(await sql`SELECT item_id::text FROM public.intake_file
    WHERE tenant_id=${tenant} AND sha256=${mail.sha256}`).toEqual([{ item_id: itemId }]);
  const fileId = (document: Original) => {
    const matched = files.find(file => file.sha256 === document.sha256);
    if (!matched) throw Error("TEST_DATEI_FEHLT:" + document.name);
    return matched.id;
  };
  const [supplierA, supplierB] = await Promise.all([supplier("TEST Lieferant A"), supplier("TEST Lieferant B")]);
  const first = await save(await invoiceInput({ itemId, fileId: fileId(pdfA) }, supplierA, "TEST-L-A", "95,00"));
  const second = await save(await invoiceInput({ itemId, fileId: fileId(pdfB) }, supplierB, "TEST-L-B", "55,00"));
  expect(second.id).not.toBe(first.id);
  for (const [invoice, document, amount] of [[first, pdfA, "95.00"], [second, pdfB, "55.00"]] as const) {
    expect(await withSession(full, () => getIncomingInvoiceAction({ id: invoice.id }))).toMatchObject({
      code: "OK", view: { invoice: { item_id: itemId, file_id: fileId(document), brutto: amount },
        originals: expect.arrayContaining([expect.objectContaining({ id: fileId(mail), sha256: mail.sha256 })]) },
    });
    expect(await openOriginal({ fileId: fileId(document), invoiceId: invoice.id }, document.bytes))
      .toMatchObject({ itemId, invoiceId: invoice.id, invoicePages: null });
  }
  await openOriginal({ fileId: fileId(mail) }, mail.bytes);

  const mixed = original("TEST-M03-Zwei-Rechnungen-in-einer-Datei.pdf");
  const source = await receive(mixed);
  const input = await invoiceInput(source, supplierA, "TEST-L-A", "95,00", { from: 1, to: 1 });
  expect(await withSession(full, () => saveIncomingInvoiceAction(input)))
    .toMatchObject({ code: "DUPLICATE", duplicate: { id: first.id, exact: true } });
  const duplicate = await save({ ...input, clientKey: randomUUID(), status: "doppelt", duplicateId: first.id,
    duplicateReason: "TEST dieselbe Rechnung im zweiten Original" });
  expect(duplicate).toMatchObject({ zahlstatus: "doppelt", verweis_id: first.id });
  const otherInput = await invoiceInput(source, supplierB, "TEST-L-B", "55,00", { from: 2, to: 2 });
  const otherPage = await save({ ...otherInput, status: "doppelt", duplicateId: second.id,
    duplicateReason: "TEST dieselbe Rechnung im zweiten Original" });
  expect(otherPage.id).not.toBe(duplicate.id);
  const office = await createFixture(["buchhaltung"]);
  expect(await openOriginal({ fileId: source.fileId, invoiceId: duplicate.id }, mixed.bytes, office))
    .toMatchObject({ invoiceId: duplicate.id, invoicePages: { from: 1, to: 1 } });
  expect(await openOriginal({ fileId: source.fileId, invoiceId: otherPage.id }, mixed.bytes, office))
    .toMatchObject({ invoiceId: otherPage.id, invoicePages: { from: 2, to: 2 }, url: expect.stringMatching(/#page=2$/) });
  const confirm = { fileId: source.fileId, invoiceId: otherPage.id, clientEventId: randomUUID() };
  // Neither call changes page two, which has no recognized suggestions to confirm.
  const withoutSuggestions = { code: "OK", count: 0, replayed: true };
  expect(await withSession(office, () => confirmIntakeOriginalAction(confirm))).toEqual(withoutSuggestions);
  expect(await withSession(office, () => confirmIntakeOriginalAction({ ...confirm }))).toEqual(withoutSuggestions);
});

test("I02: eine Rechnung auf zwei Seiten bleibt als Ganzdatei wie ein Altbeleg lesbar", async () => {
  const document = original("TEST-M03-Eine-Rechnung-auf-zwei-Seiten.pdf");
  const source = await receive(document);
  const supplierId = await supplier("TEST Lieferant Ganzdatei");
  const invoice = await save(await invoiceInput(source, supplierId, "TEST-L-A", "95,00"));
  expect(invoice).toMatchObject({ file_id: source.fileId, seite_von: null, seite_bis: null });
  expect(await withSession(full, () => getIncomingInvoiceAction({ id: source.itemId })))
    .toMatchObject({ code: "OK", view: { invoice: { id: invoice.id, seite_von: null, seite_bis: null } } });
  const overlap = await invoiceInput(source, supplierId, "TEST andere Nummer", "5,00", { from: 2, to: 2 });
  expect(await withSession(full, () => saveIncomingInvoiceAction(overlap))).toMatchObject({ code: "CONFLICT" });
  expect(await openOriginal({ fileId: source.fileId }, document.bytes))
    .toMatchObject({ invoiceId: invoice.id, invoicePages: null });
});

test("KS-3: schützt Auswahl und Zuordnung am Original und liest nur berechtigten Altbeleg-Text", async () => {
  const document = original("TEST-L-A.pdf");
  const source = await receive(document);
  const supplierId = await supplier("TEST KS-3 Lieferant");
  const [received] = await sql`SELECT version FROM public.intake_item WHERE tenant_id=${tenant} AND id=${source.itemId}::uuid`;
  expect(await withSession(full, () => selectIntakeConcernAction({
    itemId: source.itemId, version: Number(received.version), clientEventId: randomUUID(), concern: "rechnung",
  }))).toMatchObject({ code: "OK" });
  const input = await invoiceInput(source, supplierId, "TEST-KS3", "95,00");
  const office = await createFixture(["buchhaltung"]);
  const denied = { code: "FORBIDDEN", message: "Dafür fehlt dir das Recht Original" };

  expect(await withSession(office, () => getIncomingInvoiceAction({ id: source.itemId, fileId: source.fileId }))).toEqual(denied);
  expect(await withSession(office, () => getIncomingInvoiceAction({ id: source.itemId }))).toEqual(denied);
  expect(await withSession(office, () => saveIncomingInvoiceAction(input))).toEqual(denied);
  expect(await withSession(office, () => saveIncomingInvoiceAction({ ...input, pages: { from: 1, to: 1 } }))).toEqual(denied);
  expect(await sql`SELECT id FROM public.supplier_invoice WHERE tenant_id=${tenant} AND item_id=${source.itemId}::uuid`).toEqual([]);
  expect(await sql`SELECT version,vorgang_id FROM public.intake_item WHERE tenant_id=${tenant} AND id=${source.itemId}::uuid`)
    .toEqual([{version:input.version,vorgang_id:null}]);
  expect(await withSession(full, () => getIncomingInvoiceAction({ id: source.itemId, fileId: source.fileId }))).toMatchObject({
    code: "OK", view: { originals: [{ id: source.fileId, name: document.name, mime: document.mime, sha256: document.sha256 }] },
  });

  // Synthetisches Erkennungsergebnis für die erfasste Datei. Öffnen und Rechtsentscheidung laufen über die echten Wege.
  const text = "TEST Altbeleg aus genau dieser Datei";
  await sql`UPDATE public.intake_file SET erkannter_text=${text} WHERE tenant_id=${tenant} AND id=${source.fileId}::uuid`;
  const saved = await save(input);
  expect(await openOriginal({fileId:source.fileId,invoiceId:saved.id},document.bytes))
    .toMatchObject({invoicePages:null,recognizedText:text});
  const readOnly = await openOriginal({fileId:source.fileId,invoiceId:saved.id},document.bytes,office);
  expect(readOnly).toMatchObject({invoiceId:saved.id,invoiceOnly:true});
  expect(readOnly).not.toHaveProperty("recognizedText");
  expect(await withSession(office, () => getIncomingInvoiceAction({id:saved.id}))).toEqual(denied);
});

test("M18: unlesbarer Scan bleibt ohne Betrag für das Büro am Original", async () => {
  const document = original("TEST-Scan-X.png", "image/png");
  const source = await receive(document);
  const input = await invoiceInput(source, "", "", "");
  const saved = await save({ ...input, status: "unklar", unclearReason: "Betrag ist nicht lesbar" });
  expect(saved).toMatchObject({ zahlstatus: "unklar", brutto: null, file_id: source.fileId });
  const [office, workshop] = await Promise.all([createFixture(["buchhaltung"]), createFixture(["eingang"], "werkstatt")]);
  expect(await openOriginal({ fileId: source.fileId, invoiceId: saved.id }, document.bytes, office))
    .toMatchObject({ invoiceId: saved.id, sha256: document.sha256 });
  expect(await withSession(workshop, () => openIntakeOriginalAction({
    fileId: source.fileId, invoiceId: saved.id, clientEventId: randomUUID(),
  }))).toMatchObject({ code: "FORBIDDEN" });
  expect(await withSession(workshop, () => getIncomingInvoiceAction({ id: saved.id }))).toMatchObject({ code: "FORBIDDEN" });

  // A real row in a second TEST tenant provides the foreign-id boundary without swapping the active tenant.
  const secondTenant = "TEST-ablauf-" + randomUUID();
  const foreignActor = randomUUID();
  const foreignId = randomUUID();
  await sql.begin(async tx => {
    await tx`INSERT INTO public.app_users (id,tenant_id,email,full_name,role,active)
      VALUES (${foreignActor}::uuid,${secondTenant},${foreignActor + "@local.invalid"},'TEST zweiter Mandant','meister',true)`;
    await tx`INSERT INTO public.intake_item (id,tenant_id,client_key,kanal,quelle,erstellt_von,anliegen)
      SELECT ${foreignId}::uuid,${secondTenant},${foreignId}::uuid,kanal,quelle,${foreignActor}::uuid,anliegen
      FROM public.intake_item WHERE tenant_id=${tenant} AND id=${source.itemId}::uuid`;
  });
  expect(await sql`SELECT tenant_id FROM public.intake_item WHERE id=${foreignId}::uuid`).toEqual([{ tenant_id: secondTenant }]);
  expect(await withSession(office, () => getIncomingInvoiceAction({ id: foreignId }))).toMatchObject({ code: "NOT_FOUND" });
});

test("DF-4: Nur gültige Rechnungen mit Bruttobetrag gelangen in den Bankabgleich", async () => {
  const supplierId = await supplier("TEST DF-4 Lieferant");
  const firstSource = await receive(original("TEST-L-A.pdf"));
  const first = await save(await invoiceInput(firstSource, supplierId, "TEST-DF4-95", "95,00"));
  const duplicateSource = await receive(original("TEST-L-B.pdf"));
  const repeatedInput = await invoiceInput(duplicateSource, supplierId, "TEST-DF4-95", "95,00");
  const duplicate = await save({ ...repeatedInput, status: "doppelt", duplicateId: first.id,
    duplicateReason: "TEST dieselbe Lieferantenrechnung" });
  const unclearSource = await receive(original("TEST-Scan-X.png", "image/png"));
  const unclearInput = await invoiceInput(unclearSource, supplierId, "TEST-DF4-OHNE-BETRAG", "");
  const unclear = await save({ ...unclearInput, status: "unklar", unclearReason: "TEST Betrag fehlt" });

  const cashier = await createFixture(["zahlungen"]);
  const authorized = await withSession(cashier, resolveAuthorization);
  if (!authorized.ok) throw Error("TEST_DF4_CASHIER_REQUIRED");
  const lock = (id: string) => withPrivilegedTenantTransaction(authorized.data,
    tx => sperreLieferantenrechnungFuerGeldInTransaction(tx, authorized.data, id));
  expect(await lock(first.id)).toEqual({ code: "OK", data: {
    id: first.id, version: first.version, bruttoCents: 9500, zahlstatus: "offen",
  } });
  expect(await lock(duplicate.id)).toEqual({ code: "CONFLICT", grund: "rechnung_ungueltig" });
  expect(await lock(unclear.id)).toEqual({ code: "CONFLICT", grund: "betrag_fehlt" });

  expect(await withSession(full, () => clarifyIncomingInvoiceAction({
    invoiceId: unclear.id, version: unclear.version, clientKey: randomUUID(), result: "ungueltig",
    paidDate: null, proofFileId: null, duplicateId: null, reason: "TEST ist keine Rechnung", fields: null,
  }))).toMatchObject({ code: "OK", invoice: { zahlstatus: "ungueltig" } });
  expect(await lock(unclear.id)).toEqual({ code: "CONFLICT", grund: "rechnung_ungueltig" });
});
