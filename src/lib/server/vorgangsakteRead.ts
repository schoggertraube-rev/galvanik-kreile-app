import 'server-only';
import { assertPageReadBudgetActive } from '@/db/readBudget';
import { hasAuthorizationArea, type AuthorizationSnapshot } from '@/lib/server/authorization';
import { readOrderEvidenceBatch } from '@/lib/server/evidenceRead';
import { readLiveOrderCard } from '@/lib/server/orderCardRead';
import { mapInvoiceCancellationReceipt, readCancellationInvoiceReceipts, readCreateInvoiceReceipts } from '@/lib/server/commands/immutableInvoiceCommand';
import { withPrivilegedTenantTransaction } from '@/lib/server/privilegedDb';
import { readQuoteGoodsSummaries } from '@/lib/server/quoteGoodsContextPort';
import { formatEuro } from '@/lib/domain/formatEuro';
import type { leseObjektVerlauf } from '@/lib/server/objektVerlauf';
import { AKTE_COPY } from '@/ui/loggingAkteCopy';

export type AkteVerweis = {
  art: 'auftrag' | 'kv' | 'rechnung' | 'storno' | 'mail' | 'foto' | 'original' | 'mehrarbeit';
  id: string;
  titel: string;
  zusatz: string;
  ziel: { typ: string; id: string };
};

const datum = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeZone: 'Europe/Berlin' });

type AktenLeser = {
  verlauf: () => ReturnType<typeof leseObjektVerlauf>;
  grund: () => Promise<{ code: 'OK'; grund: string | null } | { code: 'SOURCE_INCOMPLETE' }>;
  originale: () => Promise<{ code: 'OK'; originale: { id: string; itemId: string; name: string; secured: boolean }[] } | { code: 'SOURCE_INCOMPLETE' }>;
};

export async function leseVorgangsakte(auth: AuthorizationSnapshot, id: string, leser: AktenLeser) {
  const auftrag = await readLiveOrderCard(auth, { orderId: id });
  assertPageReadBudgetActive();
  if (auftrag.code !== 'OK') return { code: auftrag.code };

  const karte = auftrag.data;
  const preise = hasAuthorizationArea(auth, 'preise');
  const darfRechnungenLesen = hasAuthorizationArea(auth, 'zahlungen') || hasAuthorizationArea(auth, 'buchhaltung');
  const [verlauf, fotos, originale, grund, rechnungen] = await Promise.all([
    leser.verlauf(), leseAktenFotos(auth, id),
    leser.originale().catch(() => ({ code: 'SOURCE_INCOMPLETE' as const })),
    leser.grund().catch(() => ({ code: 'SOURCE_INCOMPLETE' as const })),
    darfRechnungenLesen
      ? withPrivilegedTenantTransaction(auth, tx => readCreateInvoiceReceipts(tx, { orderId: id }))
        .then(daten => ({ code: 'OK' as const, daten }))
        .catch(() => ({ code: 'SOURCE_INCOMPLETE' as const }))
      : Promise.resolve({ code: 'OK' as const, daten: [] }),
  ]);
  assertPageReadBudgetActive();

  const unterlagen: AkteVerweis[] = [{ art: 'auftrag', id, titel: AKTE_COPY.auftrag, zusatz: karte.orderNumber, ziel: { typ: 'auftrag', id } }];
  const quellenFehlen: string[] = [...fotos.quellenFehlen];
  if (verlauf.code !== 'OK') quellenFehlen.push(AKTE_COPY.historienTitel);
  if (preise && karte.commercialQuote) {
    const { quoteId, quoteNumber } = karte.commercialQuote;
    unterlagen.push({ art: 'kv', id: quoteId, titel: AKTE_COPY.kostenvoranschlag, zusatz: quoteNumber, ziel: { typ: 'kv', id: quoteId } });
  }
  if (rechnungen.code !== 'OK' || rechnungen.daten.some(rechnung => !rechnung.integrity_ok || rechnung.tenant_id !== auth.tenantId)) {
    quellenFehlen.push(AKTE_COPY.rechnungen);
  } else {
    for (const { invoice_id, invoice_number, current_status } of rechnungen.daten) {
      unterlagen.push({ art: 'rechnung', id: invoice_id, titel: AKTE_COPY.rechnungsbeleg, zusatz: invoice_number, ziel: { typ: 'rechnung', id: invoice_id } });
      if (current_status === 'cancelled') {
        const nummer = await withPrivilegedTenantTransaction(auth, async tx => {
          const belege = await readCancellationInvoiceReceipts(tx, { invoiceId: invoice_id });
          if (belege.length !== 1 || belege[0].invoice_id !== invoice_id) return undefined;
          return mapInvoiceCancellationReceipt(belege[0], auth.tenantId, belege[0].actor_id).cancellationNumber;
        }).catch(() => undefined);
        assertPageReadBudgetActive();
        if (nummer) unterlagen.push({ art: 'storno', id: invoice_id, titel: AKTE_COPY.storno, zusatz: nummer, ziel: { typ: 'storno', id: invoice_id } });
        else if (!quellenFehlen.includes(AKTE_COPY.rechnungen)) quellenFehlen.push(AKTE_COPY.rechnungen);
      }
    }
  }
  unterlagen.push(...fotos.unterlagen);
  if (originale.code === 'OK') {
    for (const original of originale.originale) {
      if (original.secured) unterlagen.push({ art: 'original', id: original.id, titel: original.name, zusatz: '', ziel: { typ: 'original', id: `${original.itemId}#${original.id}` } });
    }
  } else quellenFehlen.push(AKTE_COPY.originale);
  for (const position of karte.items) {
    for (const zeile of position.extraWork) {
      const betrag = preise && zeile.amountCents !== null ? formatEuro(zeile.amountCents) : undefined;
      unterlagen.push({ art: 'mehrarbeit', id: zeile.lineId, titel: zeile.catalogPositionName, zusatz: AKTE_COPY.mehrarbeit(zeile.minutes, betrag), ziel: { typ: 'mehrarbeit', id: position.id } });
    }
  }
  if (grund.code === 'SOURCE_INCOMPLETE') quellenFehlen.push(AKTE_COPY.tag);
  const teile = karte.items.map(teil => teil.name).join(' · ');
  const offenerGrund = grund.code === 'OK' ? grund.grund?.trim() || null : null;
  const quoteId = karte.commercialQuote?.quoteId;
  const wareneingaenge = offenerGrund || !quoteId ? { code: 'OK' as const, daten: [] } : await withPrivilegedTenantTransaction(
    auth, tx => readQuoteGoodsSummaries(tx, auth.tenantId, quoteId),
  ).then(daten => ({ code: 'OK' as const, daten })).catch(() => ({ code: 'SOURCE_INCOMPLETE' as const }));
  assertPageReadBudgetActive();
  if (wareneingaenge.code !== 'OK') quellenFehlen.push(AKTE_COPY.lagerortQuelle);
  const orte = [...new Set((wareneingaenge.code === 'OK' ? wareneingaenge.daten : [])
    .filter(zeile => zeile.orderId === id).map(zeile => zeile.location?.trim()).filter(Boolean))];
  const lagerort = orte.length === 1 ? AKTE_COPY.lagerort(orte[0]) : AKTE_COPY.lagerortUnbekannt;
  return {
    code: 'OK' as const,
    kopf: { titel: AKTE_COPY.titel, untertitel: `${karte.customerName} · ${teile}`, nummer: karte.orderNumber, satz: offenerGrund ?? AKTE_COPY.grund(teile, lagerort) },
    unterlagen,
    verlauf: verlauf.code === 'OK' ? verlauf.zeilen : [],
    quellenFehlen,
  };
}

export async function leseAktenFotos(auth: AuthorizationSnapshot, auftragId: string) {
  try {
    const fotos = (await readOrderEvidenceBatch(auth, [auftragId])).get(auftragId);
    assertPageReadBudgetActive();
    if (fotos?.code !== 'OK') return { unterlagen: [], quellenFehlen: [AKTE_COPY.fotos] };

    const unterlagen: AkteVerweis[] = [];
    for (const foto of fotos.data) {
      if (foto.source === 'LEGACY_SCAN_UPLOAD') continue;
      const position = foto.targets.find(ziel => ziel.targetType === 'ORDER_ITEM');
      if (!position) continue;
      unterlagen.push({
        art: 'foto',
        id: foto.sourceId,
        titel: foto.source === 'ORDER_STATION_ATTACHMENT' ? AKTE_COPY.teilebild : AKTE_COPY.eingangsfoto,
        zusatz: datum.format(new Date(foto.recordedAt)),
        ziel: { typ: 'original', id: `${position.targetId}#${foto.sourceId}` },
      });
    }
    return { unterlagen, quellenFehlen: fotos.intakePhotoParts === null ? [AKTE_COPY.fotos] : [] };
  } catch {
    assertPageReadBudgetActive();
    return { unterlagen: [], quellenFehlen: [AKTE_COPY.fotos] };
  }
}
