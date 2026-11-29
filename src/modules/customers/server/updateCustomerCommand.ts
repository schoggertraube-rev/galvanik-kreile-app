import {FINANCIAL_ACCESS_COPY} from '@/ui/financialAccessCopy';
import "server-only";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import {type PrivilegedTenantTransaction, withPrivilegedTenantTransaction } from "@/lib/server/privilegedDb";
import { customerDatabaseFields, customerProfileForm, customerWriteDiagnostic, customerWriteObject, normaliseCustomerWrite, parseCustomerFreeTextAgreements, readCustomerProfile } from "./customerWriteContract";
import type { CustomerCommandContext } from "./types";
import { readCustomerAddress } from "./customerAddressRead";
import type { CustomerFormValue } from "../customerFormContract";
import { CUSTOMER_EDIT_COPY } from "@/ui/customersCopy";
import { ORDER_REQUEST_COPY } from "@/ui/ordersCopy";

const sortFields = (fields: Record<string, unknown>) => Object.fromEntries(Object.keys(fields).sort().map(key => [key, fields[key]]));
const intentHash = (intent: object) => createHash("sha256").update(JSON.stringify(intent), "utf8").digest("hex");
const intentConflict = { code: "CONFLICT" as const, message: ORDER_REQUEST_COPY.intentConflict };

export async function updateCustomerInTransaction(tx:PrivilegedTenantTransaction,context: CustomerCommandContext, input: unknown) {
  if (!context.capabilities.canEditCustomer) return { code: "FORBIDDEN" as const, message: "Kunden bearbeiten ist nicht erlaubt." };
  const raw = customerWriteObject(input, true);
  if (!raw) return { code: "VALIDATION_ERROR" as const, message: "Kundendaten sind ungültig." };
  const hasAgreements = Object.hasOwn(raw, "agreements");
  const agreements = hasAgreements ? parseCustomerFreeTextAgreements(raw.agreements) : undefined;
  if (hasAgreements && !agreements) return { code: "VALIDATION_ERROR" as const, message: "Absprachen sind ungültig." };
  if (!context.capabilities.canManageMoney && ["paymentPreference", "paymentTermDays"].some(key => raw[key] != null)) {
    return { code: "FORBIDDEN" as const, message: FINANCIAL_ACCESS_COPY.paymentsMissing };
  }
  if (!context.capabilities.canManageMoney && agreements?.some((agreement) => agreement.geld)) {
    return { code: "FORBIDDEN" as const, message: FINANCIAL_ACCESS_COPY.paymentsMissing };
  }
  const { customerId: rawCustomerId, clientEventId: rawClientEventId, expected: rawExpected, ...changes } = raw;
  const customerId = String(rawCustomerId);
  const clientEventId = String(rawClientEventId).toLowerCase();
  const expected = rawExpected ? sortFields(rawExpected as Record<string, unknown>) : null;
  const intentSha256 = intentHash({ customerId, changes: sortFields(changes), expected });
  // Use the same request lock as private.update_customer_v1 before checking the receipt.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(
    's1:customer-update:' || ${context.tenantId} || ':' || ${context.userId}::uuid::text || ':' || ${clientEventId}, 0
  ))`);
  const [receipt] = await tx.execute<{ customer_id: string; intent_sha: string }>(sql`
    SELECT payload->>'customerId' AS customer_id, payload->>'intentSha256' AS intent_sha
    FROM public.events WHERE tenant_id=${context.tenantId} AND user_id=${context.userId}::uuid
      AND client_event_id=${clientEventId}::uuid AND event_type='CUSTOMER_UPDATED_V1'
      AND event_schema_version=1 AND status='success'
  `);
  if (receipt && receipt.customer_id !== customerId) return intentConflict;
  const replayed = receipt?.intent_sha === intentSha256;
  if (receipt && expected && !replayed) return intentConflict;

  const writable = { ...changes };
  delete writable.agreements;
  if (expected && !Object.hasOwn(expected, "customerType")) delete writable.customerType;
  if (!context.capabilities.canManageMoney) for (const field of ["paymentPreference", "paymentTermDays"]) delete writable[field];

      const current = await readCustomerProfile(tx, context.tenantId, customerId, !replayed);
      if (!current) return { code: "NOT_FOUND" as const, message: "Kunde ist nicht verfügbar." };
      const supplierBank=context.capabilities.canManageSupplierBank===true&&current.customerType==="lieferant"&&(writable.customerType==null||writable.customerType==="lieferant");
      if(!context.capabilities.canManageMoney&&Object.hasOwn(raw,"iban")&&!supplierBank)return {code:"FORBIDDEN" as const,message:FINANCIAL_ACCESS_COPY.paymentsMissing};
      if(!context.capabilities.canManageMoney&&!supplierBank)delete writable.iban;
      if (typeof raw.vorrang === "boolean" && raw.vorrang !== current.vorrang && !context.capabilities.canDecide) return { code: "FORBIDDEN" as const, message: "Vorrang benötigt das Recht Entscheiden." };
      if (replayed) return { code: "OK" as const, customer: current, replayed: true };
      if (expected) {
        const keys = Object.keys(expected) as Array<keyof CustomerFormValue>;
        const original = await normaliseCustomerWrite(tx, expected, current);
        const currentForm = await normaliseCustomerWrite(tx, customerProfileForm(current), current);
        const fields = keys.filter(key => original.value[key] !== currentForm.value[key]);
        if (fields.length) {
          const canReadIban = context.capabilities.canManageMoney ||
            (context.capabilities.canManageSupplierBank && current.customerType === "lieferant");
          return { code: "CONFLICT" as const, message: CUSTOMER_EDIT_COPY.kundeFeldGeaendert(fields), fields,
            current: canReadIban ? current : { ...current, iban: null } };
        }
      }
      const normalized = await normaliseCustomerWrite(tx, writable, current);
      const error = Object.values(normalized.errors)[0];
      if (error) return { code: "VALIDATION_ERROR" as const, message: error, fields: normalized.errors };
      const addressChanged = (["country","zipCode","city","street","houseNumber"] as const).some(key => (current[key] ?? "") !== normalized.value[key]);
      const address = addressChanged ? await readCustomerAddress(tx,normalized.value) : null;
      if(address?.blocked)return {code:"VALIDATION_ERROR" as const,message:address.message};
      const fields = {
        ...customerDatabaseFields(normalized.value),
        address_status: address ? address.status : current.addressStatus,
        ...(agreements ? { agreements } : {}),
      };
      if (fields.payment_preference === "rechnung" && !current.invoiceTermsEnabled) return { code: "VALIDATION_ERROR" as const, message: "Ziel nicht freigeschaltet." };
      if (receipt) {
        // A request stored before NS-3 can still have the previous checksum.
        if (receipt.intent_sha !== intentHash({ customerId, fields })) return intentConflict;
        return { code: "OK" as const, customer: current, replayed: true };
      }
      // The existing RPC can reject a later list entry after updating earlier entries.
      // Keep its non-OK result atomic also when this port shares a caller's transaction.
      await tx.execute(sql`SAVEPOINT kreile_customer_update_command`);
      const rows = await tx.execute<{ result_code: string; replayed: boolean }>(sql`
        SELECT * FROM private.update_customer_v1(${context.tenantId},${context.userId}::uuid,${clientEventId}::uuid,
          ${customerId},${intentSha256},${JSON.stringify(fields)}::jsonb)
      `);
      const result = rows.length === 1 ? rows[0] : null;
      if (!result || result.result_code !== 'OK') await tx.execute(sql`ROLLBACK TO SAVEPOINT kreile_customer_update_command`);
      await tx.execute(sql`RELEASE SAVEPOINT kreile_customer_update_command`);
      if (!result) throw new Error("CUSTOMER_UPDATE_RESULT_INVALID");
      if (result.result_code === "FORBIDDEN") return { code: "FORBIDDEN" as const, message: "Diese Änderung ist nicht erlaubt." };
      if (result.result_code === "CONFLICT") return intentConflict;
      if (result.result_code === "VALIDATION_ERROR") return { code: "VALIDATION_ERROR" as const, message: "Kundendaten sind ungültig." };
      if (result.result_code === "NOT_FOUND") return { code: "NOT_FOUND" as const, message: "Kunde ist nicht verfügbar." };
      if (result.result_code !== "OK") throw new Error("CUSTOMER_UPDATE_RESULT_INVALID");
      const customer = await readCustomerProfile(tx, context.tenantId, customerId);
      if (!customer) throw new Error("CUSTOMER_UPDATE_READBACK_INVALID");
      return { code: "OK" as const, customer, replayed: result.replayed };
}

export async function updateLinkedCustomerInTransaction(tx: PrivilegedTenantTransaction, context: CustomerCommandContext, input: unknown) {
  const result = await updateCustomerInTransaction(tx, context, input);
  if (result.code === "CONFLICT") return { code: result.code, message: result.message };
  return result;
}

export async function updateCustomerCommand(context: CustomerCommandContext, input: unknown) {
  try {return await withPrivilegedTenantTransaction(context,tx=>updateCustomerInTransaction(tx,context,input));}
  catch (error) {
    console.error("[CUSTOMER_UPDATE_FAILED]", customerWriteDiagnostic(error));
    return { code: "UNAVAILABLE" as const, message: "Kunde konnte nicht sicher gespeichert werden. Code: CUSTOMER_UPDATE_FAILED." };
  }
}
