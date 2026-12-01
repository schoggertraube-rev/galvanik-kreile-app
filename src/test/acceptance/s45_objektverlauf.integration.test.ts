// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';

const tenant = vi.hoisted(() => 'TEST-ablauf-' + globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant', () => ({ KREILE_TENANT_SLUG: tenant }));

import { createFixture, full, withSession } from '../../../e2e/ablauf/replayHarness';
import { readyInvoiceOrder } from '../../../e2e/ablauf/orderFixture';
import { leseObjektVerlaufAction } from '@/app/actions/logging.actions';
import { confirmPaymentAction } from '@/app/actions/payments.actions';
import { formatEuro } from '@/lib/domain/formatEuro';
import { timelineRepository } from '@/lib/repositories/timelineRepository';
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

  const bezug = { typ: 'auftrag', id: auftrag.orderId } as const;
  const mitGeldrecht = await createFixture(['auftraege', 'zahlungen']);
  const ohneGeldrecht = await createFixture(['auftraege']);
  const betrag = formatEuro(auftrag.invoice.grossAmountCents);
  const mitBetrag = await withSession(mitGeldrecht, () => leseObjektVerlaufAction(bezug));
  const neutral = await withSession(ohneGeldrecht, () => leseObjektVerlaufAction(bezug));

  expect(mitBetrag).toMatchObject({ code: 'OK', zeilen: expect.arrayContaining([
    expect.objectContaining({ id: zahlung.receipt.eventId, text: expect.stringContaining(betrag) }),
  ]) });
  expect(neutral).toMatchObject({ code: 'OK', zeilen: expect.arrayContaining([
    expect.objectContaining({ id: zahlung.receipt.eventId, text: ACTOR_COPY.objektVerlaufNeutral, grund: null }),
  ]) });
  expect(JSON.stringify(neutral)).not.toContain(betrag);
  if (neutral.code !== 'OK') throw Error(`TEST S45 neutraler Verlauf: ${neutral.code}`);
  expect(await withSession(ohneGeldrecht, () => timelineRepository.getForOrder(auftrag.orderId))).toEqual(neutral.zeilen);
});
