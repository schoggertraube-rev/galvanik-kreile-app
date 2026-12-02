import 'server-only';
import { sql } from 'drizzle-orm';
import { assertPageReadBudgetActive } from '@/db/readBudget';
import { formatEuro } from '@/lib/domain/formatEuro';
import { hasAuthorizationArea, type AuthorizationSnapshot } from '@/lib/server/authorization';
import { caseActorAction } from '@/lib/server/caseActorRead';
import { readInvoiceSummary } from '@/lib/server/invoiceRead';
import { canViewOrderCard, readLiveOrderCard } from '@/lib/server/orderCardRead';
import { canReadPaymentSummary } from '@/lib/server/paymentContract';
import { withPrivilegedTenantTransaction } from '@/lib/server/privilegedDb';
import type { IntakeCaptureResult } from '@/modules/eingang/public';
import { ACTOR_COPY } from '@/ui/allgemeinCopy';

export const OBJEKT_VERLAUF_TYPEN = ['auftrag', 'eingang', 'kv', 'kunde', 'rechnung'] as const;
export type ObjektVerlaufBezug = { typ: (typeof OBJEKT_VERLAUF_TYPEN)[number]; id: string };
type Leserecht = 'OK' | 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR' | 'UNAVAILABLE';
type ObjektLeser = {
  eingang: (id: string) => Promise<Pick<IntakeCaptureResult, 'code'>>;
  kv: (id: string) => Promise<Leserecht>;
  kunde: (id: string) => Promise<Leserecht>;
};
export type ObjektVerlaufZeile = { id: string; zeit: string; akteur: string; text: string; grund: string | null };

type Verlaufsquelle = {
  id: string;
  zeit: string;
  art: string;
  login: string | null;
  name: string | null;
  grund: string | null;
  betrag: string | null;
};

async function pruefeObjekt(auth: AuthorizationSnapshot, typ: Exclude<ObjektVerlaufBezug['typ'], 'eingang'>, id: string, leser: ObjektLeser) {
  switch (typ) {
    case 'auftrag': return (await readLiveOrderCard(auth, { orderId: id })).code;
    case 'kv': return leser.kv(id);
    case 'rechnung': return (await readInvoiceSummary(auth, id)).code;
    case 'kunde': return leser.kunde(id);
  }
}

export async function leseVerlaufsquelle(auth: AuthorizationSnapshot, bezug: ObjektVerlaufBezug, leser: ObjektLeser) {
  if (bezug.typ !== 'eingang') {
    const code = await pruefeObjekt(auth, bezug.typ, bezug.id, leser);
    if (code !== 'OK') return { code };

    const auftraegeLesbar = bezug.typ === 'kunde' && canViewOrderCard(auth);
    const bezugFilter = {
      auftrag: sql`event.order_id = ${bezug.id}`,
      kv: sql`(left(event.event_type, 6) = 'QUOTE_'
          AND (event.payload->>'quoteId' = ${bezug.id} OR event.payload->'document'->>'id' = ${bezug.id}))
        OR (event.event_type IN ('COMMUNICATION_DOCUMENT_PREPARED_V1', 'COMMUNICATION_DOCUMENT_SENT_V1')
          AND event.payload->'document'->>'kind' = 'QUOTE' AND event.payload->'document'->>'id' = ${bezug.id})`,
      kunde: sql`(left(event.event_type, 9) = 'CUSTOMER_' AND event.payload->>'customerId' = ${bezug.id})
        OR (${auftraegeLesbar} AND EXISTS (
          SELECT 1 FROM public.orders customer_order
           WHERE customer_order.tenant_id = event.tenant_id AND customer_order.id = event.order_id
             AND customer_order.customer_id = ${bezug.id}
        ))`,
      rechnung: sql`event.payload->>'invoiceId' = ${bezug.id}`,
    }[bezug.typ];
    const art = bezug.typ === 'kv' ? caseActorAction : sql`event.event_type`;
    const zeilen = await withPrivilegedTenantTransaction(auth, tx => tx.execute<Verlaufsquelle>(sql`
      SELECT event.id, to_char(event.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS zeit,
             CASE WHEN ${bezug.typ === 'kunde'} AND event.event_type = 'COMPLAINT_CHANGED_V1'
               THEN ${caseActorAction} ELSE ${art} END AS art,
             event.user_id::text AS login, person.full_name AS name,
             coalesce(event.payload->>'grund', event.payload->>'reason') AS grund,
             CASE WHEN event.event_type = 'PAYMENT_CONFIRMED_V1'
               AND event.status = 'success' AND event.payload->>'currency' = 'EUR'
               THEN event.payload->>'amountCents' END AS betrag
        FROM public.events event
        LEFT JOIN public.app_users person ON person.tenant_id = event.tenant_id AND person.id = event.user_id
       WHERE event.tenant_id = ${auth.tenantId} AND (${bezugFilter})
       ORDER BY event.created_at DESC, event.id DESC
    `));
    return { code: 'OK' as const, zeilen };
  }

  const eingang = await leser.eingang(bezug.id);
  if (eingang.code !== 'OK') return { code: eingang.code };

  const rechnungsereignis = sql`event.nachher->>'command' IN ('rechnung.erfassen', 'rechnung.unklar', 'rechnung.status', 'rechnung.klaeren')`;
  const zeilen = await withPrivilegedTenantTransaction(auth, tx => tx.execute<Verlaufsquelle>(sql`
    SELECT event.id::text, to_char(event.zeit AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS zeit,
           CASE WHEN ${rechnungsereignis} THEN event.nachher->>'command' ELSE 'INTAKE:' || event.art END AS art,
           event.von AS login, person.full_name AS name,
           coalesce(CASE WHEN ${rechnungsereignis} THEN event.nachher->'intent'->>'reason' END,
             event.nachher->>'grund', event.nachher->>'reason') AS grund,
           NULL::text AS betrag
      FROM public.intake_event event
      LEFT JOIN public.app_users person ON person.tenant_id = event.tenant_id AND person.id::text = lower(event.von)
     WHERE event.tenant_id = ${auth.tenantId} AND event.item_id = ${bezug.id}::uuid
     ORDER BY event.zeit DESC, event.id DESC
  `));
  return { code: 'OK' as const, zeilen };
}

export async function leseObjektVerlauf(auth: AuthorizationSnapshot, bezug: ObjektVerlaufBezug, leser: ObjektLeser) {
  try {
    const quelle = await leseVerlaufsquelle(auth, bezug, leser);
    assertPageReadBudgetActive();
    if (quelle.code !== 'OK') return { code: quelle.code === 'UNAVAILABLE' ? 'SOURCE_INCOMPLETE' as const : quelle.code };

    const betragLesbar = canReadPaymentSummary(auth);
    const buchhaltungLesbar = auth.active && hasAuthorizationArea(auth, 'buchhaltung');
    const geldrecht = betragLesbar || buchhaltungLesbar;
    return { code: 'OK' as const, zeilen: quelle.zeilen.map((zeile): ObjektVerlaufZeile => {
      const geld = /^(?:PAYMENT_|INVOICE_|CUSTOMER_CREDIT_)/.test(zeile.art)
        || zeile.art === 'COSTS_BOOKED' || zeile.art === 'ORDER_INVOICE_PRICES_SET_V1'
        || zeile.art === 'ORDER_GOODS_OUT_DEBT_OVERRIDE_V1';
      const neutral = zeile.art.startsWith('rechnung.') ? !buchhaltungLesbar : geld && !geldrecht;
      const cents = Number(zeile.betrag);
      const betrag = betragLesbar && zeile.betrag !== null && Number.isSafeInteger(cents) ? formatEuro(cents) : null;
      const kundenArt = zeile.art.startsWith('COMPLAINT_') ? 'complaint' : zeile.art.startsWith('CUSTOMER_') ? 'customer' : 'order';
      const objektArt = bezug.typ === 'kv' ? 'quote' : bezug.typ === 'rechnung' ? 'invoice' : bezug.typ === 'kunde' ? kundenArt : 'order';
      const text = neutral ? ACTOR_COPY.objektVerlaufNeutral : ACTOR_COPY.action(zeile.art, objektArt);
      const akteur = !zeile.login?.trim() || zeile.login === 'system' ? ACTOR_COPY.app : zeile.name?.trim() || ACTOR_COPY.unknownLogin;
      return { id: zeile.id, zeit: zeile.zeit, akteur, text: betrag ? `${text} · ${betrag}` : text, grund: neutral ? null : zeile.grund };
    }) };
  } catch {
    return { code: 'SOURCE_INCOMPLETE' as const };
  }
}
