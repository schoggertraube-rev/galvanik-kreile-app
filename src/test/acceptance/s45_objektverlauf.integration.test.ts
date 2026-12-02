// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';

const tenant = vi.hoisted(() => 'TEST-ablauf-' + globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant', () => ({ KREILE_TENANT_SLUG: tenant }));

import { createFixture, full, sql, withSession } from '../../../e2e/ablauf/replayHarness';
import { readyInvoiceOrder } from '../../../e2e/ablauf/orderFixture';
import { leseObjektVerlaufAction, leseVorgangsakteAction } from '@/app/actions/logging.actions';
import { createCustomerAction } from '@/app/actions/customers.actions';
import { confirmPaymentAction, setPaymentModeAction } from '@/app/actions/payments.actions';
import { createQuoteAction } from '@/app/actions/quotes.actions';
import { formatEuro } from '@/lib/domain/formatEuro';
import { ACTOR_COPY } from '@/ui/allgemeinCopy';

const database = process.env.DATABASE_URL;
if (!database || database !== process.env.H18_EXPECTED_DATABASE_URL || new URL(database).hostname !== '127.0.0.1') {
  throw Error('S45_DEDICATED_LOCAL_REPLAY_REQUIRED');
}

it('S45 zeigt die Zahlungszeile ohne Geldrecht neutral und ohne Betrag', async () => {
  const auftrag = await readyInvoiceOrder('TEST S45 Objektverlauf');
  const zahlung = await withSession(full, () => confirmPaymentAction({
    invoiceId: auftrag.invoice.invoiceId, amount: auftrag.invoice.grossAmountCents,
    expectedVersion: 0, method: 'bar', clientEventId: randomUUID(),
  }));
  if (zahlung.code !== 'OK') throw Error(`TEST S45 Zahlung: ${zahlung.code}`);
  const modus = await withSession(full, () => setPaymentModeAction({
    orderId: auftrag.orderId, paymentMode: 'abholung', expectedVersion: 0, clientEventId: randomUUID(),
  }));
  if (modus.code !== 'OK') throw Error(`TEST S45 Zahlungsmodus: ${modus.code}`);
  const ausnahmeId = randomUUID(), grund = 'TEST Offene Rechnung über 350 Euro';
  // Das synthetische Ereignis im isolierten TEST-Mandanten prüft nur den Leser.
  await sql`INSERT INTO public.events (id,tenant_id,order_id,event_type,payload) VALUES
    (${ausnahmeId},${tenant},${auftrag.orderId},'ORDER_GOODS_OUT_DEBT_OVERRIDE_V1',${sql.json({ reason: grund })}::jsonb)`;

  const bezug = { typ: 'auftrag', id: auftrag.orderId } as const;
  const mitGeldrecht = await createFixture(['auftraege', 'zahlungen']);
  const ohneGeldrecht = await createFixture(['auftraege']);
  const betrag = formatEuro(auftrag.invoice.grossAmountCents);
  const mitBetrag = await withSession(mitGeldrecht, () => leseObjektVerlaufAction(bezug));
  const neutral = await withSession(ohneGeldrecht, () => leseObjektVerlaufAction(bezug));

  expect(mitBetrag).toMatchObject({ code: 'OK', zeilen: expect.arrayContaining([
    expect.objectContaining({ id: zahlung.receipt.eventId, text: `Zahlung erfasst · ${betrag}` }),
    expect.objectContaining({ id: modus.receipt.eventId, text: 'Zahlungsmodus geändert' }),
    expect.objectContaining({ id: ausnahmeId, grund }),
  ]) });
  expect(neutral).toMatchObject({ code: 'OK', zeilen: expect.arrayContaining([
    expect.objectContaining({ id: zahlung.receipt.eventId, text: ACTOR_COPY.objektVerlaufNeutral, grund: null }),
    expect.objectContaining({ id: ausnahmeId, text: ACTOR_COPY.objektVerlaufNeutral, grund: null }),
  ]) });
  expect(JSON.stringify(neutral)).not.toContain(betrag);
  if (neutral.code !== 'OK') throw Error(`TEST S45 neutraler Verlauf: ${neutral.code}`);
  const kundenLogin = await createFixture(['auftraege', 'kunden']);
  const kundenverlauf = await withSession(kundenLogin, () => leseObjektVerlaufAction({ typ: 'kunde', id: auftrag.customerId }));
  expect(kundenverlauf).toMatchObject({ code: 'OK', zeilen: expect.arrayContaining(neutral.zeilen) });
  expect(JSON.stringify(kundenverlauf)).not.toContain(betrag);
});

it('liest den Verlauf von Kunde, KV und Rechnung nur mit dem jeweiligen Leserecht', async () => {
  const kunde = await withSession(full, () => createCustomerAction({
    clientEventId: randomUUID(), customerType: 'business', companyName: 'TEST S45 Kundenverlauf', phone: '+49 711 5550190',
  }));
  if (kunde.code !== 'OK') throw Error(`TEST S45 Kunde: ${kunde.code}`);

  const auftrag = await readyInvoiceOrder('TEST S45 Rechnungsverlauf');
  const kv = await withSession(full, () => createQuoteAction({
    clientEventId: randomUUID(), customerId: auftrag.customerId, dueDate: '2027-05-15', note: 'TEST S45 KV-Verlauf',
    positions: [{ name: 'TEST Teil', quantity: 1, material: 'Messing', surfaceRequested: 'verchromen', unitPriceCents: 2500, lineTotalCents: 2500 }],
  }));
  if (kv.code !== 'OK') throw Error(`TEST S45 KV: ${kv.code}`);

  const kvGesendet = randomUUID(), kvVorbereitet = randomUUID(), anderesDokument = randomUUID();
  // Isolierte Ereignis-Fixtures für den Dokumentbezug, kein Test des Versands.
  await sql`INSERT INTO public.events (id,tenant_id,event_type,payload) VALUES
    (${kvGesendet},${tenant},'QUOTE_LIFECYCLE_V04',${sql.json({document:{id:kv.quote.quoteId},action:'sent'})}::jsonb),
    (${kvVorbereitet},${tenant},'COMMUNICATION_DOCUMENT_PREPARED_V1',${sql.json({document:{id:kv.quote.quoteId,kind:'QUOTE'}})}::jsonb),
    (${anderesDokument},${tenant},'COMMUNICATION_DOCUMENT_SENT_V1',${sql.json({document:{id:kv.quote.quoteId,kind:'INVOICE'}})}::jsonb)`;
  const kvVerlauf = await withSession(full, () => leseObjektVerlaufAction({ typ: 'kv', id: kv.quote.quoteId }));
  expect(kvVerlauf).toMatchObject({ code: 'OK', zeilen: expect.arrayContaining([
    expect.objectContaining({ id: kvGesendet, text: 'KV gesendet' }),
    expect.objectContaining({ id: kvVorbereitet, text: 'KV zum Versand vorbereitet' }),
  ]) });
  if (kvVerlauf.code !== 'OK') throw Error(`TEST S45 KV-Verlauf: ${kvVerlauf.code}`);
  expect(kvVerlauf.zeilen.map(row => row.id)).not.toContain(anderesDokument);

  const ohneFachrechte = await createFixture(['auftraege']);
  const faelle = [
    [{ typ: 'kunde', id: kunde.receipt.customerId }, 'Kunde angelegt'],
    [{ typ: 'kv', id: kv.quote.quoteId }, 'KV angelegt'],
    [{ typ: 'rechnung', id: auftrag.invoice.invoiceId }, 'Rechnung erstellt'],
  ] as const;

  for (const [bezug, text] of faelle) {
    expect(await withSession(full, () => leseObjektVerlaufAction(bezug))).toMatchObject({
      code: 'OK', zeilen: expect.arrayContaining([expect.objectContaining({ text })]),
    });
    expect(await withSession(ohneFachrechte, () => leseObjektVerlaufAction(bezug))).toEqual({ code: 'FORBIDDEN' });
    expect(await withSession(full, () => leseObjektVerlaufAction({ ...bezug, id: randomUUID() }))).toEqual({ code: 'NOT_FOUND' });
  }
});

it('FZ-1a liest die Auftragsakte und meldet einen fehlenden Auftrag ohne Metadaten', async () => {
  const auftrag = await readyInvoiceOrder('TEST FZ-1a Auftragsakte');
  const mitBelegrecht = await createFixture(['auftraege', 'preise', 'zahlungen']);
  const bezug = { typ: 'auftrag', id: auftrag.orderId } as const;
  const akte = await withSession(mitBelegrecht, () => leseVorgangsakteAction(bezug));
  expect(akte).toMatchObject({ code: 'OK', unterlagen: expect.arrayContaining([
    expect.objectContaining({ art: 'auftrag', id: auftrag.orderId }),
    expect.objectContaining({ art: 'rechnung', id: auftrag.invoice.invoiceId }),
  ]) });
  const fremd = await withSession(mitBelegrecht, () => leseVorgangsakteAction({ ...bezug, id: randomUUID() }));
  expect(fremd).toEqual({ code: 'NOT_FOUND' });
});
