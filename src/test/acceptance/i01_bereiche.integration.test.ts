// @vitest-environment node
// Isolierte TEST-PDFs. Nur Azure bleibt an der Anbietergrenze gedoppelt.
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import { beforeAll, expect, it, vi } from 'vitest';

const tenant = vi.hoisted(() => 'TEST-ablauf-' + globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant', () => ({ KREILE_TENANT_SLUG: tenant }));
vi.mock('@/lib/server/azureDocumentIntelligence', async importOriginal => ({
  ...await importOriginal<object>(),
  analyzeWithAzureDocumentIntelligence: async () => ({ code: 'IN_KLAERUNG', message: 'TEST ohne Azure' }),
}));

import { enableOutlookTestFixture, full, nativeFetch, sql, withSession } from '../../../e2e/ablauf/replayHarness';
import { finishIntakeFileAction, getIncomingInvoiceAction, prepareIntakeFileAction, saveIncomingInvoiceAction } from '@/app/actions/eingang.actions';
import { createCustomerAction } from '@/app/actions/customers.actions';
import { readRootStyle } from '@/ui/vorfinalStyle';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || databaseUrl !== process.env.H18_EXPECTED_DATABASE_URL || new URL(databaseUrl).hostname !== '127.0.0.1') {
  throw Error('TEST_RECHNUNGSBEREICHE_REPLAY_DATENBANK_FEHLT');
}

beforeAll(enableOutlookTestFixture);

async function receivePdf(pageLines: readonly string[]) {
  const pdf = await PDFDocument.create();
  pdf.setTitle('TEST Originalbereiche ' + randomUUID());
  for (const text of pageLines) pdf.addPage().drawText(text, { x: 60, y: 700 });
  const bytes = await pdf.save();
  const itemId = randomUUID();
  const fileId = randomUUID();
  const mime = 'application/pdf';
  const grant = await withSession(full, () => prepareIntakeFileAction({
    itemId, fileId, name: 'TEST-rechnungsbereiche.pdf', mime, bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'), captureOrigin: 'dokument',
  }));
  if (grant.code !== 'OK' || !grant.upload) throw Error('TEST_RECHNUNGSBEREICHE_UPLOAD_FEHLT');
  const url = new URL('/storage/v1/object/upload/sign/' + grant.upload.bucket + '/' + grant.upload.path,
    process.env.NEXT_PUBLIC_SUPABASE_URL);
  expect(url.hostname).toBe('127.0.0.1');
  url.searchParams.set('token', grant.upload.token);
  const uploaded = await nativeFetch(url, {
    method: 'PUT', headers: { 'content-type': mime, 'x-upsert': 'false' }, body: new Uint8Array(bytes),
  });
  expect(uploaded.ok).toBe(true);
  expect(await withSession(full, () => finishIntakeFileAction(fileId), true)).toMatchObject({ code: 'OK' });
  return { itemId, fileId };
}

it.each([
  {
    name: 'zwei gedruckte Rechnungen in einem PDF',
    pages: ['Rechnungsnummer: TEST-L-A', 'Rechnungsnummer: TEST-L-B'],
    expected: [
      { von: 1, bis: 1, nummer: 'TEST-L-A', erfasstAls: null },
      { von: 2, bis: 2, nummer: 'TEST-L-B', erfasstAls: null },
    ],
    capture: { code: 'VALIDATION_ERROR' },
  },
  {
    name: 'eine Rechnung mit unnummerierter Folgeseite',
    pages: ['Rechnungsnummer: TEST-L-A', 'TEST Anlage zur ersten Seite'],
    expected: [],
    capture: { code: 'OK', invoice: { seite_von: null, seite_bis: null, zahlstatus: 'unklar' } },
  },
])('liest $name und prüft die Erfassung der ganzen Datei', async ({ pages, expected, capture }) => {
  const { itemId, fileId } = await receivePdf(pages);
  const read = await withSession(full, () => getIncomingInvoiceAction({ id: itemId }));
  expect(read).toMatchObject({
    code: 'OK', view: { originals: [{ id: fileId, bereiche: expected }] },
  });
  if (read.code !== 'OK') throw Error('TEST_RECHNUNGSBEREICHE_LESEN_FEHLGESCHLAGEN');
  const input = {
    itemId, fileId, version: read.view.item.version, clientKey: randomUUID(), fields: read.view.fields,
    status: 'unklar', unclearReason: 'TEST Rechnung am Original vergleichen',
    paidDate: null, proofFileId: null, duplicateId: null, duplicateReason: null,
  };
  expect(await withSession(full, () => saveIncomingInvoiceAction(input))).toMatchObject(capture);
  if (expected.length > 0) {
    expect(await withSession(full, () => saveIncomingInvoiceAction({ ...input, pages: { from: 1, to: pages.length } })))
      .toMatchObject({ code: 'VALIDATION_ERROR' });
  }
}, 60_000);


it('öffnet Seite 2 mit zwei Klicks und erfasst beide Bereiche über den echten Rechnungsdialog', async () => {
  const { itemId, fileId } = await receivePdf(['Rechnungsnummer: TEST-L-A', 'Rechnungsnummer: TEST-L-B']);
  const supplierName = 'TEST UC-E4 Lieferant';
  expect(await withSession(full, () => createCustomerAction({
    clientEventId: randomUUID(), customerType: 'lieferant', companyName: supplierName, country: 'DE',
  }))).toMatchObject({ code: 'OK' });
  for (const { page, nummer, betrag } of [
    { page: 1, nummer: 'TEST-L-A', betrag: '95,00' },
    { page: 2, nummer: 'TEST-L-B', betrag: '55,00' },
  ]) {
    // Synthetische, seitenbezogene Werte an der Erkennungsgrenze, wie in I01.
    for (const [feld, wert] of [
      ['rechnung.nummer', nummer],
      ['rechnung.betrag', { netto: betrag, ust: '0,00', brutto: betrag }],
      ['rechnung.datum', '2026-11-27'],
      ['rechnung.faellig', '2026-12-15'],
      ['rechnung.absender', { name: supplierName }],
    ] as const) {
      await sql`INSERT INTO public.intake_suggestion(tenant_id,item_id,file_id,feld,wert,sicherheit,fundstelle,status)
        VALUES(${tenant},${itemId}::uuid,${fileId}::uuid,${feld},${sql.json(wert)},'sicher',${sql.json({page})},'offen')`;
    }
  }
  const pages = { from: 2, to: 2 };
  expect(await withSession(full, () => getIncomingInvoiceAction({ id: itemId, fileId, pages }))).toMatchObject({
    code: 'OK', view: { pages, fields: { nummer: 'TEST-L-B', brutto: '55,00' } },
  });
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), sourcefile: 'client.tsx', loader: 'tsx', contents: `
      import {useEffect} from 'react';
      import {createRoot} from 'react-dom/client';
      import './src/ui/kr/design-final/tokens.css';
      import {IncomingInvoiceDialogs} from './src/modules/eingang/ui/IncomingInvoiceDialogs';
      import type {InvoicePorts} from './src/modules/eingang/invoiceContract';
      const request = async (path, body) => {
        const response = await fetch('/' + path, { method: 'POST', body: JSON.stringify(body) });
        if (!response.ok) throw new Error('TEST_UC_E4_HTTP:' + response.status);
        return response.json();
      };
      const unused = () => { throw new Error('TEST_UC_E4_UNEXPECTED_ACTION'); };
      const ports: InvoicePorts = {
        read: input => request('read',input), save: input => request('save',input),
        openOriginal: unused, status: unused, clarify: unused, searchSuppliers: unused,
        createSupplier: unused, prepareFile: unused, finishFile: unused, openTask: unused,
      };
      document.querySelector('#open').addEventListener('click', () =>
        window.dispatchEvent(new CustomEvent('kreile:oeffne', { detail: { ziel: 'rechnungein', arg: ${JSON.stringify(itemId)} } })));
      function TestApp() {
        useEffect(() => { document.querySelector('#open').disabled = false; }, []);
        return <IncomingInvoiceDialogs ports={ports} allowed onRefresh={() => {}}/>;
      }
      createRoot(document.querySelector('#dialogs')).render(<TestApp/>);
    ` },
    bundle: true, write: false, format: 'esm', platform: 'browser', jsx: 'automatic',
    outdir: 'TEST-UC-E4', external: ['/design/*'],
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  });
  const scripts = bundle.outputFiles.find(file => file.path.endsWith('.js'));
  const styles = bundle.outputFiles.find(file => file.path.endsWith('.css'));
  if (!scripts || !styles) throw Error('TEST_UC_E4_BUNDLE_MISSING');
  const server = createServer(async (request, response) => {
    response.setHeader('Connection', 'close');
    try {
      if (request.url === '/client.js') {
        response.setHeader('Content-Type', 'text/javascript');
        response.end(scripts.text);
        return;
      }
      if (request.url === '/client.css') {
        response.setHeader('Content-Type', 'text/css');
        response.end(styles.text + '\n' + readRootStyle('authenticated').css);
        return;
      }
      if (request.method === 'POST' && (request.url === '/read' || request.url === '/save')) {
        const body: Buffer[] = [];
        for await (const chunk of request) body.push(chunk);
        const input: unknown = JSON.parse(Buffer.concat(body).toString('utf8'));
        const result = await withSession(full, async () =>
          request.url === '/read' ? getIncomingInvoiceAction(input) : saveIncomingInvoiceAction(input));
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(result));
        return;
      }
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end('<!doctype html><link rel="stylesheet" href="/client.css"><button id="open" disabled>Rechnung prüfen</button><main id="dialogs"></main><script type="module" src="/client.js"></script>');
    } catch {
      response.writeHead(500).end();
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('TEST_UC_E4_LOOPBACK_REQUIRED');
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto('http://127.0.0.1:' + address.port);
    await page.evaluate(() => {
      const root = document.documentElement;
      root.setAttribute('data-test-klicks', '0');
      document.addEventListener('click', () => {
        root.setAttribute('data-test-klicks', String(Number(root.getAttribute('data-test-klicks')) + 1));
      });
    });
    await page.getByRole('button', { name: 'Rechnung prüfen' }).click();
    const area = page.getByRole('button', { name: 'Rechnung TEST-L-B · Seite 2–2' });
    const erfassen = page.getByRole('button', { name: /^Erfassen/ });
    await area.waitFor();
    expect(await erfassen.isDisabled()).toBe(true);
    await area.click();
    await expect.poll(() => area.getAttribute('aria-current')).toBe('true');
    const number = page.locator('[data-invoice-field="nummer"]');
    const gross = page.locator('[data-invoice-field="brutto"]');
    await expect.poll(() => number.inputValue()).toBe('TEST-L-B');
    expect(await gross.inputValue()).toBe('55,00');
    expect(await page.locator('[data-invoice-field="lieferantId"]').inputValue()).toBe(supplierName);
    expect(await page.locator('html').getAttribute('data-test-klicks')).toBe('2');
    await erfassen.click();
    await expect.poll(() => page.getByRole('button', { name: 'Rechnung TEST-L-A · Seite 1–1' }).getAttribute('aria-current')).toBe('true');
    expect(await number.inputValue()).toBe('TEST-L-A');
    await erfassen.click();
    await expect.poll(async () => await sql`SELECT nummer,brutto::text,seite_von,seite_bis,zahlstatus FROM public.supplier_invoice
      WHERE tenant_id=${tenant} AND item_id=${itemId}::uuid AND file_id=${fileId}::uuid ORDER BY seite_von`).toEqual([
      { nummer: 'TEST-L-A', brutto: '95.00', seite_von: 1, seite_bis: 1, zahlstatus: 'offen' },
      { nummer: 'TEST-L-B', brutto: '55.00', seite_von: 2, seite_bis: 2, zahlstatus: 'offen' },
    ]);
  } finally {
    await browser?.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}, 60_000);
