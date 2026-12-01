"use server";
import {observeAction,subjectForAction} from '@/modules/logging/server-public';
import {readBetriebsruheInTransaction,readLoggingSettings,readPageReadSettings} from '@/modules/fundament/server-public';
import {readCacheLoginScope} from '@/lib/server/authBootstrap';
import {openIntakePredicate} from '@/modules/eingang/server-public';


import { db } from "@/db";
import { customers } from "@/db/schema";
import { eq, or, and, sql } from "drizzle-orm";
import {foldedSqlContains} from '@/lib/server/searchTextSql';
import type { ActionResult } from "@/lib/server/authHelper";
import { Customer } from "@/lib/types/customer";
import { revalidatePath, unstable_noStore as noStore } from "next/cache";
import {
  getAuthorizationActionGrants,
  hasAuthorizationArea,
  resolveAuthorization,
} from "@/lib/server/authorization";
import { readCustomerSummary } from "@/lib/server/customerSummaryRead";
import { mapDbCustomer } from "@/lib/server/customersListRead";
import {readInvoiceVat} from "@/modules/accounting/server-public";
import { readInvoiceTruth } from "@/lib/server/invoiceTruthRead";
import {CUSTOMER_LOOKUP_COPY} from '@/ui/situationCatalog';
import { withPrivilegedTenantTransaction } from "@/lib/server/privilegedDb";
import type { CustomerAddressInput } from "@/modules/customers/public";
import {
  createCustomerCommand,
  readCustomerCreateReceiptCommand,
  updateCustomerCommand,
  saveCustomerAgreementCommand,
  revokeCustomerAgreementCommand,
  readCustomerAddress,
  type CreateCustomerInput,
  type RevokeCustomerAgreementInput,
  type SaveCustomerAgreementInput,
  type UpdateCustomerInput,
} from "@/modules/customers/server-public";

export async function getCustomerSummaryAction(input: { customerId: string }) {
 return observeAction('getCustomerSummaryAction',subjectForAction('getCustomerSummaryAction',input),async()=>{
  noStore();
  let authorization;
  try {
    authorization = await resolveAuthorization();
  } catch (error) {
    console.error("[CUSTOMER_SUMMARY_AUTHORIZATION_FAILED]", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return { code: "UNAVAILABLE" as const, message: "Kundenkarte ist derzeit nicht verfügbar." };
  }
  if (!authorization.ok) {
    return authorization.reason === "AUTHORIZATION_UNAVAILABLE"
      ? { code: "UNAVAILABLE" as const, message: "Kundenkarte ist derzeit nicht verfügbar." }
      : { code: "UNAUTHENTICATED" as const, message: "Sitzung oder Berechtigung ist nicht verfügbar." };
  }
  const auth=authorization.data;
  const result=await readCustomerSummary(auth, input,openIntakePredicate(),readBetriebsruheInTransaction,()=>readPageReadSettings(auth));
  return result.code==="OK"?{...result,serverReadAt:new Date().toISOString(),cacheLoginScope:await readCacheLoginScope()}:result;

 },readLoggingSettings);
}

async function customerAuthorization() {
  try { return await resolveAuthorization(); }
  catch (error) {
    console.error("[CUSTOMER_AUTHORIZATION_UNAVAILABLE]", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return null;
  }
}
function customerContext(authorization: Extract<Awaited<ReturnType<typeof resolveAuthorization>>, {ok:true}>["data"]) {
  return {
    tenantId: authorization.tenantId, userId: authorization.userId,
    capabilities: {
      canCreateCustomer: getAuthorizationActionGrants(authorization).createCustomer,
      canEditCustomer: hasAuthorizationArea(authorization,"kunden"),
      canManageMoney: hasAuthorizationArea(authorization,"zahlungen"),
      canManageSupplierBank: hasAuthorizationArea(authorization,"buchhaltung"),
      canDecide: hasAuthorizationArea(authorization,"entscheiden"),
    },
  };
}
export async function readCustomerAddressAction(input: CustomerAddressInput) {
  const authorization=await customerAuthorization();
  if(!authorization?.ok || (!hasAuthorizationArea(authorization.data,"eingang")&&!hasAuthorizationArea(authorization.data,"kunden"))) {
    return {code:"FORBIDDEN" as const,message:"Adressprüfung ist nicht erlaubt."};
  }
  if(!input || ["country","zipCode","city","street","houseNumber"].some(key=>typeof input[key as keyof CustomerAddressInput]!=="string") || Object.values(input).some(value=>value.length>254)) {
    return {code:"VALIDATION_ERROR" as const,message:"Anschrift ist ungültig."};
  }
  try { return {code:"OK" as const,data:await withPrivilegedTenantTransaction(authorization.data,tx=>readCustomerAddress(tx,input))}; }
  catch(error) {
    console.error("[CUSTOMER_ADDRESS_READ_FAILED]",{errorName:error instanceof Error?error.name:"UnknownError"});
    return {code:"UNAVAILABLE" as const,message:"Adressprüfung gerade nicht möglich. Code: CUSTOMER_ADDRESS_READ_FAILED."};
  }
}
export async function createCustomerAction(input: CreateCustomerInput) {
 return observeAction('createCustomerAction',subjectForAction('createCustomerAction',input),async()=>{
  const authorization=await customerAuthorization();
  if(!authorization?.ok)return {code:"UNAVAILABLE" as const,message:"Kunde konnte nicht sicher gespeichert werden. Code: CUSTOMER_AUTHORIZATION_UNAVAILABLE."};
  const result=await createCustomerCommand(customerContext(authorization.data),input);
  if(result.code!=="OK")return result;
  revalidatePath("/customers");
  revalidatePath(`/customers/${result.receipt.customerId}`);
  return result;

 },readLoggingSettings);
}
export async function readCustomerCreateReceiptAction(input: CreateCustomerInput) {
  noStore();
  const authorization=await customerAuthorization();
  if(!authorization?.ok)return {code:"UNAVAILABLE" as const,message:"Kundenbeleg konnte nicht sicher gelesen werden. Code: CUSTOMER_AUTHORIZATION_UNAVAILABLE."};
  return readCustomerCreateReceiptCommand(customerContext(authorization.data),input);
}
export async function updateCustomerAction(input: UpdateCustomerInput) {
 return observeAction('updateCustomerAction',subjectForAction('updateCustomerAction',input),async()=>{
  const authorization=await customerAuthorization();
  if(!authorization?.ok)return {code:"UNAVAILABLE" as const,message:"Kunde konnte nicht sicher gespeichert werden. Code: CUSTOMER_AUTHORIZATION_UNAVAILABLE."};
  const result=await updateCustomerCommand(customerContext(authorization.data),input);
  if(result.code!=="OK")return result;
  revalidatePath("/customers"); revalidatePath(`/customers/${input.customerId}`);
  return result;

 },readLoggingSettings);
}
export async function saveCustomerAgreementAction(input: SaveCustomerAgreementInput) {
 return observeAction('saveCustomerAgreementAction',subjectForAction('saveCustomerAgreementAction',input),async()=>{
  const authorization=await customerAuthorization();
  if(!authorization?.ok)return {code:"UNAVAILABLE" as const,message:"Absprache konnte nicht sicher gespeichert werden. Code: CUSTOMER_AUTHORIZATION_UNAVAILABLE."};
  const result=await saveCustomerAgreementCommand(customerContext(authorization.data),input);
  if(result.code!=="OK")return result;
  revalidatePath("/customers");
  revalidatePath(`/customers/${result.agreement.customerId}`);
  if(result.agreement.orderId)revalidatePath(`/orders/${result.agreement.orderId}`);
  revalidatePath("/");
  return result;

 },readLoggingSettings);
}
export async function revokeCustomerAgreementAction(input: RevokeCustomerAgreementInput) {
 return observeAction('revokeCustomerAgreementAction',subjectForAction('revokeCustomerAgreementAction',input),async()=>{
  const authorization=await customerAuthorization();
  if(!authorization?.ok)return {code:"UNAVAILABLE" as const,message:"Absprache konnte nicht sicher widerrufen werden. Code: CUSTOMER_AUTHORIZATION_UNAVAILABLE."};
  const result=await revokeCustomerAgreementCommand(customerContext(authorization.data),input);
  if(result.code!=="OK")return result;
  revalidatePath("/customers");
  revalidatePath(`/customers/${result.agreement.customerId}`);
  if(result.agreement.orderId)revalidatePath(`/orders/${result.agreement.orderId}`);
  revalidatePath("/");
  return result;

 },readLoggingSettings);
}

export async function getCustomerByIdDb(id: string): Promise<ActionResult<Customer | null>> {
  noStore();
  const authRes = await resolveAuthorization();
  if (!authRes.ok) return { ok: false, error: "UNAUTHORIZED", message: authRes.message };
  if (!hasAuthorizationArea(authRes.data, "kunden")) return { ok: false, error: "FORBIDDEN", message: "Kundenstamm ist für diesen Login nicht freigegeben." };
  if (typeof id !== 'string' || !id.trim() || id.trim() !== id || id.length > 128) return {ok:false,error:'VALIDATION_ERROR',message:CUSTOMER_LOOKUP_COPY.invalidId};
  const tenantId = authRes.data.tenantId;

  if (!db) return { ok: false, error: "DB_ERROR", message: "Database not available" };

  try {
    const dbCustomers = await db.select().from(customers).where(
      and(
        eq(customers.id, id),
        eq(customers.tenantId, tenantId),
        sql`coalesce(${customers.source}, '') not in ('seed', 'test', 'demo', 'integration-test')`
      )
    ).limit(1);
    if (dbCustomers.length === 0) return { ok: true, data: null };

    return { ok: true, data: mapDbCustomer(dbCustomers[0]) };
  } catch (error) {
    console.error("Failed to get customer by id from DB:", error);
    return { ok: false, error: "DB_ERROR", message: "Fehler beim Laden des Kunden", details: error instanceof Error ? error.message : "Unbekannter Fehler" };
  }
}

export async function createCustomerDb(data: Record<string, unknown>): Promise<ActionResult<Customer>> {
  void data;
  return { ok: false, error: "CONFLICT", message: "NOT_AVAILABLE: Kundenerstellung benötigt den W3-Command-Vertrag." };
}

export async function updateCustomerDb(id: string, changes: Partial<Customer>): Promise<ActionResult<Customer | null>> {
  void id;
  void changes;
  return { ok: false, error: "CONFLICT", message: "NOT_AVAILABLE: Kundenänderungen benötigen den W3-Command-Vertrag." };
}

export async function searchCustomersDb(query: string): Promise<ActionResult<Customer[]>> {
  noStore();
  const authRes = await resolveAuthorization();
  if (!authRes.ok) return { ok: false, error: "UNAUTHORIZED", message: authRes.message };
  if (!hasAuthorizationArea(authRes.data, "kunden")) return { ok: false, error: "FORBIDDEN", message: "Kundenstamm ist für diesen Login nicht freigegeben." };
  if (typeof query !== 'string') return {ok:false,error:'VALIDATION_ERROR',message:CUSTOMER_LOOKUP_COPY.invalidQuery};
  const tenantId = authRes.data.tenantId;

  if (!db) return { ok: false, error: "DB_ERROR", message: "Database not available" };

  if (!query || query.trim() === "") {
    return { ok: true, data: [] };
  }

  try {
    const dbCustomers = await db.select().from(customers).where(
      and(
        eq(customers.tenantId, tenantId),
        or(
          foldedSqlContains(customers.name, query),
          foldedSqlContains(customers.phone, query),
          foldedSqlContains(customers.email, query)
        ),
        sql`coalesce(${customers.source}, '') not in ('seed', 'test', 'demo', 'integration-test')`,
        sql`coalesce(${customers.name}, '') NOT LIKE 'Capture%'`
      )
    );

    return { ok: true, data: dbCustomers.map(mapDbCustomer) };
  } catch (error) {
    console.error("Failed to search customers in DB:", error);
    return { ok: false, error: "DB_ERROR", message: "Fehler beim Suchen der Kunden", details: error instanceof Error ? error.message : "Unbekannter Fehler" };
  }
}

export async function getTopKunden(limit = 5) {
  try {
    const authRes = await resolveAuthorization();
    if (!authRes.ok) return [];
    const tenantId = authRes.data.tenantId;
    const invoiceTruth = await readInvoiceTruth(authRes.data,{},readInvoiceVat);
    if (invoiceTruth.code !== "OK") return [];
    const revenueByCustomer = new Map<string, number>();
    for (const invoice of invoiceTruth.data) {
      if (invoice.status !== "issued") continue;
      revenueByCustomer.set(
        invoice.customerId,
        (revenueByCustomer.get(invoice.customerId) ?? 0) + invoice.grossAmountCents,
      );
    }
    const customerRows = await db.select({ id: customers.id, name: customers.name }).from(customers).where(
      and(
        eq(customers.tenantId, tenantId),
        sql`coalesce(${customers.source}, '') not in ('seed', 'test', 'demo', 'integration-test')`,
      ),
    );
    return customerRows
      .map((customer) => ({ id: customer.id, name: customer.name, wert: (revenueByCustomer.get(customer.id) ?? 0) / 100 }))
      .filter((customer) => customer.wert > 0)
      .sort((left, right) => right.wert - left.wert || left.name.localeCompare(right.name, "de"))
      .slice(0, limit);
  } catch (error) {
    console.error("Failed to get top customers:", error);
    return [];
  }
}
