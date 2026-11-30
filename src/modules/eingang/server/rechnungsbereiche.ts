import 'server-only';
import { sql } from 'drizzle-orm';
import { recordObservedFailure } from '@/lib/server/actionObservation';
import { withTenantSavepoint, type PrivilegedTenantTransaction } from '@/lib/server/privilegedDb';
import type { IncomingInvoice, InvoiceOriginal } from '../invoiceContract';

type Seitenhinweis = { fileId: string; feld: string; wert: unknown; seite: unknown };
type NummernJeSeite = Map<number, Set<string>>;

function takePageNumber(pages: NummernJeSeite, nummer: unknown, seite: unknown) {
  if (typeof nummer !== 'string' || !nummer.trim() || typeof seite !== 'number' ||
      !Number.isSafeInteger(seite) || seite < 1) return;
  const numbers = pages.get(seite) ?? new Set<string>();
  numbers.add(nummer.trim());
  pages.set(seite, numbers);
}

function readPrintedNumbers(pages: NummernJeSeite, value: unknown) {
  if (!Array.isArray(value)) return;
  for (const entry of value) {
    if (entry && typeof entry === 'object' && entry.field === 'rechnung.nummer') {
      takePageNumber(pages, entry.value, entry.page);
    }
  }
}

/** Der vorhandene Original-Zugriff liefert die zugelassenen Dateien und deren echte Seitenzahl. */
export async function liesRechnungsbereiche(
  tx: PrivilegedTenantTransaction,
  tenantId: string,
  itemId: string,
  originals: InvoiceOriginal[],
  invoices: readonly IncomingInvoice[],
  countPdfPages: (fileId: string) => Promise<number>,
): Promise<InvoiceOriginal[]> {
  const pdfIds = originals.filter(original => original.mime === 'application/pdf').map(original => original.id);
  if (pdfIds.length === 0) return originals;

  let hints: readonly Seitenhinweis[];
  try {
    hints = await withTenantSavepoint(tx, read => read.execute<Seitenhinweis>(sql`
      SELECT file_id::text AS "fileId", feld, wert, fundstelle->'page' AS seite
      FROM public.intake_suggestion
      WHERE tenant_id=${tenantId} AND item_id=${itemId}::uuid
        AND file_id IN (${sql.join(pdfIds.map(id => sql`${id}::uuid`), sql`, `)})
        AND feld IN ('rechnung.druckbild', 'rechnung.nummer') AND status IN ('offen','uebernommen')
    `));
  } catch {
    recordObservedFailure('INTAKE_INVOICE_PAGE_HINTS_UNAVAILABLE');
    return originals;
  }

  const hintsByFile = new Map<string, { printed: NummernJeSeite; recognized: NummernJeSeite }>();
  for (const { fileId, feld, wert, seite } of hints) {
    const pages = hintsByFile.get(fileId) ?? { printed: new Map(), recognized: new Map() };
    if (feld === 'rechnung.druckbild') readPrintedNumbers(pages.printed, wert);
    else takePageNumber(pages.recognized, wert, seite);
    hintsByFile.set(fileId, pages);
  }

  return Promise.all(originals.map(async original => {
    if (original.mime !== 'application/pdf') return original;
    const hintsForFile = hintsByFile.get(original.id);
    if (!hintsForFile) return { ...original, bereiche: [] };
    const pages = hintsForFile.printed.size > 0 ? hintsForFile.printed : hintsForFile.recognized;
    const labelledPages = [...pages].sort(([left], [right]) => left - right).map(([page, numbers]) =>
      ({ page, number: numbers.size === 1 ? [...numbers][0] : null }));
    const distinct = new Set(labelledPages.flatMap(page => page.number === null ? [] : [page.number]));
    if (distinct.size < 2) return { ...original, bereiche: [] };
    const boundaries = labelledPages.filter((page, index) => index === 0 || page.number !== labelledPages[index - 1].number);

    let lastPage: number;
    try {
      lastPage = await countPdfPages(original.id);
    } catch {
      recordObservedFailure('INTAKE_INVOICE_PDF_PAGE_COUNT_UNAVAILABLE');
      return original;
    }
    if (lastPage < labelledPages[labelledPages.length - 1].page) return original;

    const bereiche = boundaries.flatMap(({number: nummer, page: von}, index) => {
      if (nummer === null) return [];
      const next = boundaries[index + 1];
      const bis = next ? next.page - 1 : lastPage;
      const saved = invoices.find(invoice =>
        invoice.file_id === original.id && invoice.seite_von === von && invoice.seite_bis === bis);
      return [{ von, bis, nummer, erfasstAls: saved ? { id: saved.id, nummerIntern: saved.nummer_intern } : null }];
    });
    return { ...original, bereiche };
  }));
}
