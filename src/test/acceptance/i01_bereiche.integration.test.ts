// @vitest-environment node
// Isolierte TEST-PDFs. Nur Azure bleibt an der Anbietergrenze gedoppelt.
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { beforeAll, expect, it, vi } from 'vitest';

const tenant = vi.hoisted(() => 'TEST-ablauf-' + globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant', () => ({ KREILE_TENANT_SLUG: tenant }));
vi.mock('@/lib/server/azureDocumentIntelligence', async importOriginal => ({
  ...await importOriginal<object>(),
  analyzeWithAzureDocumentIntelligence: async () => ({ code: 'IN_KLAERUNG', message: 'TEST ohne Azure' }),
}));

import { enableOutlookTestFixture, full, nativeFetch, withSession } from '../../../e2e/ablauf/replayHarness';
import { finishIntakeFileAction, getIncomingInvoiceAction, prepareIntakeFileAction } from '@/app/actions/eingang.actions';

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
  },
  {
    name: 'eine Rechnung mit unnummerierter Folgeseite',
    pages: ['Rechnungsnummer: TEST-L-A', 'TEST Anlage zur ersten Seite'],
    expected: [],
  },
])('liest $name aus dem gesicherten Original', async ({ pages, expected }) => {
  const { itemId, fileId } = await receivePdf(pages);
  const read = await withSession(full, () => getIncomingInvoiceAction({ id: itemId }));
  expect(read).toMatchObject({
    code: 'OK', view: { originals: [{ id: fileId, bereiche: expected }] },
  });
}, 60_000);
