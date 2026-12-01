import "server-only";
import { unstable_noStore as noStore } from "next/cache";
import { and, eq, sql, type InferSelectModel } from "drizzle-orm";
import { db } from "@/db";
import { customers } from "@/db/schema";
import { readCacheLoginScope } from "@/lib/server/authBootstrap";
import type { ActionResult } from "@/lib/server/authHelper";
import { hasAuthorizationArea, resolveAuthorization } from "@/lib/server/authorization";
import { readCustomerListSignals } from "@/lib/server/customerSummaryRead";
import type { Customer } from "@/lib/types/customer";
import { customerContactLabel, customerSortKey, kundeVollstaendigkeit, type CustomerListSignals, type CustomerStoredProfile } from "@/modules/customers/public";
import { openIntakePredicate } from "@/modules/eingang/server-public";
import { readBetriebsruheInTransaction } from "@/modules/fundament/server-public";

export function mapDbCustomer(c: InferSelectModel<typeof customers>): Customer {
  return {
    id: c.id,
    customerNumber: c.customerNumber ?? "",
    name: c.name,
    companyName: c.companyName || undefined,
    type: c.type as import("@/lib/types/customer").CustomerType,
    contactPerson: customerContactLabel({customerType:c.type,salutation:c.salutation,firstName:c.firstName,lastName:c.lastName,contactRole:c.contactRole}) ?? undefined,
    salutation:c.salutation as Customer["salutation"],firstName:c.firstName,lastName:c.lastName,contactRole:c.contactRole,houseNumber:c.houseNumber,billingEmail:c.billingEmail,website:c.website,
    handoverPreference:c.handoverPreference as Customer["handoverPreference"],invoiceTermsEnabled:c.invoiceTermsEnabled,invoiceTermDays:c.invoiceTermDays,autoInfo:c.autoInfo,vorrang:c.vorrang,
    email: c.email || undefined,
    phone: c.phone || undefined,
    paymentProfile: c.paymentProfile || undefined,
    paymentPreference: c.paymentPreference || undefined,
    vatId: c.vatId || undefined,
    approvalProfile: c.approvalProfile || undefined,
    expectationProfile: c.expectationProfile || undefined,
    technicalProfile: c.technicalProfile || undefined,
    trustLevel: c.trustLevel as import("@/lib/types/customer").Customer["trustLevel"] || undefined,
    internalWarning: c.internalWarning || undefined,
    tags: (c.tags as string[]) || [],
    creditRating: c.creditRating || undefined,
    imageUrls: (c.imageUrls as string[]) || [],
    address: [c.street,c.houseNumber].filter(Boolean).join(" ") || undefined,
    street: c.street || undefined,
    city: c.city || undefined,
    zipCode: c.zipCode || undefined,
    country: c.country || undefined,
    createdAt: c.createdAt ? c.createdAt.toISOString() : new Date().toISOString(),
    updatedAt: c.updatedAt?.toISOString(),
  };
}

export type CustomerListResponse=Customer & {activeOrderCount:number;activeQuoteCount:number;hints:CustomerListSignals['hints'];complete:boolean};
export type CustomersListRead = ActionResult<CustomerListResponse[]> & {serverReadAt?:string;cacheLoginScope?:string};

export async function getCustomersDb(): Promise<CustomersListRead> {
  noStore();
  const authRes = await resolveAuthorization();
  if (!authRes.ok) return { ok: false, error: "UNAUTHORIZED", message: authRes.message,...(authRes.reason==='AUTHORIZATION_UNAVAILABLE'?{}:{serverReadAt:new Date().toISOString(),cacheLoginScope:await readCacheLoginScope()}) };
  if (!hasAuthorizationArea(authRes.data, "kunden")) {
    return { ok: false, error: "FORBIDDEN", message: "Kundenstamm ist für diesen Login nicht freigegeben.",serverReadAt:new Date().toISOString(),cacheLoginScope:await readCacheLoginScope() };
  }
  const tenantId = authRes.data.tenantId;
  if (!db) return { ok: false, error: "DB_ERROR", message: "Database not available" };

  try {
    const dbCustomers = await db.select().from(customers).where(
      and(
        eq(customers.tenantId, tenantId),
        // eslint-disable-next-line h16/no-placeholder-text -- Excludes historical source tags from customer reads.
        sql`coalesce(${customers.source}, '') not in ('seed', 'test', 'demo', 'integration-test')`,
        sql`coalesce(${customers.name}, '') NOT LIKE 'Capture%'`
      )
    ).orderBy(customers.createdAt);
    const signals=await readCustomerListSignals(authRes.data,dbCustomers.map(customer=>customer.id),openIntakePredicate(),readBetriebsruheInTransaction);
    const data = dbCustomers.map((record) => {
      const customer=mapDbCustomer(record),signal=signals.get(record.id);if(!signal)throw Error('CUSTOMER_SIGNALS_MISSING');
      const readiness=kundeVollstaendigkeit({...customer,customerType:customer.type as CustomerStoredProfile['customerType']},{geld:hasAuthorizationArea(authRes.data,'zahlungen')});
      const hints=[...signal.hints,...(!readiness.vollstaendig?[{kind:'incomplete' as const,text:readiness.text.replace('Unvollständig – für Auftrag fehlt:','Für Auftrag fehlt:').replace('Unvollständig – ',''),urgent:false}]:[])];
      return {...customer,...signal,hints,complete:readiness.vollstaendig};
    }).sort((a,b)=>Number(b.hints.length>0)-Number(a.hints.length>0)||customerSortKey({...a,customerType:a.type}).localeCompare(customerSortKey({...b,customerType:b.type}),"de")||a.id.localeCompare(b.id));
    return { ok: true, data,serverReadAt:new Date().toISOString(),cacheLoginScope:await readCacheLoginScope() };
  } catch (error) {
    console.error("Failed to get customers from DB:", error);
    return { ok: false, error: "DB_ERROR", message: "Fehler beim Laden der Kunden", details: error instanceof Error ? error.message : "Unbekannter Fehler" };
  }
}
