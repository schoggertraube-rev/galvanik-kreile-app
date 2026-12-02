"use server";

import { resolveAuthorization } from "@/lib/server/authorization";
import {canSearchTenant} from '@/lib/auth/authorizationContract';
import {TENANT_SEARCH_COPY} from '@/ui/situationCatalog';
import { searchOrderIntakeCustomers } from "@/lib/server/orderIntakeRead";
import { readTenantOperationalOrders } from "@/lib/server/orderStationRead";
import { readBetriebsruheInTransaction } from "@/modules/fundament/server-public";
import {
  SEARCH_MAX_HITS_PER_TYPE,
  normalizeSearchQuery,
  customerMatchField,
  searchTenant,
  type SearchTenantResult,
} from "@/modules/suche/public";
import { readIntakeSearchRecords } from "@/modules/eingang/server-public";
import { listOpenQuotesCommand, type QuoteCommandContext } from "@/modules/quotes/server-public";
import {readInvoiceVat} from "@/modules/accounting/server-public";
import { readInvoiceSummaries } from "@/lib/server/invoiceRead";
import { readAuxiliarySearchRecords } from "@/lib/server/searchAuxiliaryRead";
import { buildSearchProviders } from "./search.providers";

const UNAVAILABLE_MESSAGE = TENANT_SEARCH_COPY.unavailable;
const DENIAL_MESSAGE = TENANT_SEARCH_COPY.denied;
const CUSTOMER_READ_PORT_LIMIT = 10;

function diagnosticFields(error: unknown): { message?: string; details?: string; hint?: string } {
  if (!error || typeof error !== "object") return {};
  const candidate = error as Record<string, unknown>;
  const result: { message?: string; details?: string; hint?: string } = {};
  if (typeof candidate.message === "string") result.message = candidate.message;
  if (typeof candidate.details === "string") result.details = candidate.details;
  if (typeof candidate.hint === "string") result.hint = candidate.hint;
  return result;
}

function logPortFailure(port: "orders" | "customers", error: unknown): void {
  console.error("searchTenantAction read-port failure", { port, ...diagnosticFields(error) });
}

export async function searchTenantAction(query: string): Promise<SearchTenantResult> {
  const normalized = normalizeSearchQuery(query);
  if (normalized.code === "INVALID") {
    return { code: "VALIDATION_ERROR", message: "Suchbegriff ist ungültig oder zu lang." };
  }

  let authorization;
  try {
    authorization = await resolveAuthorization();
  } catch (error) {
    console.error("[SEARCH_TENANT_AUTHORIZATION_FAILED]", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return { code: "UNAVAILABLE", message: UNAVAILABLE_MESSAGE };
  }
  if (!authorization.ok) {
    return authorization.reason === "AUTHORIZATION_UNAVAILABLE"
      ? { code: "UNAVAILABLE", message: UNAVAILABLE_MESSAGE }
      : { code: "UNAUTHENTICATED", message: DENIAL_MESSAGE };
  }
  if (!canSearchTenant(authorization.data)) {
    return { code: "FORBIDDEN", message: DENIAL_MESSAGE };
  }

  return searchTenant(query, {
    readOrders: async () => {
      try {
        return await readTenantOperationalOrders(authorization.data, readBetriebsruheInTransaction);
      } catch (error) {
        logPortFailure("orders", error);
        throw error;
      }
    },
    searchCustomers: async (customerQuery) => {
      try {
        const records = await searchOrderIntakeCustomers(authorization.data, { query: customerQuery },{nameAlternatives:true});
        return {
          records: records.filter(customer => customerMatchField(customer, customerQuery) !== null),
          // The existing read port intentionally caps at 10. Reaching that cap
          // cannot prove completeness, so the reusable core must mark coverage.
          exhaustive: records.length < CUSTOMER_READ_PORT_LIMIT,
        };
      } catch (error) {
        logPortFailure("customers", error);
        throw error;
      }
    },
    providers: buildSearchProviders(authorization.data, {
      readIntake: (term) => readIntakeSearchRecords(authorization.data, term, SEARCH_MAX_HITS_PER_TYPE + 1),
      readQuotes: () => listOpenQuotesCommand({
        tenantId: authorization.data.tenantId,
        userId: authorization.data.userId,
        capabilities: {
          canCreateQuote: false,
          canReadQuote: authorization.data.permissions.includes("perm_view_leitstand"),
          canUpdateQuote: false,
          canConvertQuote: false,
        },
      } satisfies QuoteCommandContext),
      readInvoices: () => readInvoiceSummaries(authorization.data,readInvoiceVat),
      readAuxiliary: () => readAuxiliarySearchRecords(authorization.data),
    }),
    readTimestamp: () => new Date().toISOString(),
  });
}
