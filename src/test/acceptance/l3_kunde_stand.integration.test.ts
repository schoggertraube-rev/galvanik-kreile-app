// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";

const restoreAsyncLocalStorage = await vi.hoisted(async () => {
  // Next.js erstellt seinen Request-Kontext beim Import der Kundenbefehle.
  const previous = Object.getOwnPropertyDescriptor(globalThis, "AsyncLocalStorage");
  if (typeof Reflect.get(globalThis, "AsyncLocalStorage") === "undefined") {
    const { AsyncLocalStorage } = await import("node:async_hooks");
    Object.defineProperty(globalThis, "AsyncLocalStorage", {
      configurable: true,
      writable: true,
      value: AsyncLocalStorage,
    });
  }

  return () => {
    if (previous) {
      Object.defineProperty(globalThis, "AsyncLocalStorage", previous);
    } else {
      Reflect.deleteProperty(globalThis, "AsyncLocalStorage");
    }
  };
});

const tenant = vi.hoisted(() => `TEST-ablauf-${globalThis.crypto.randomUUID()}`);
vi.mock("@/lib/tenant", () => ({ KREILE_TENANT_SLUG: tenant }));

import { updateCustomerAction } from "@/app/actions/customers.actions";
import { customerFixture } from "../../../e2e/ablauf/orderFixture";
import { createFixture, full, sql, withSession } from "../../../e2e/ablauf/replayHarness";

afterAll(restoreAsyncLocalStorage);

it("NS-3 erhält fremde Kundenänderungen und erkennt eine wiederholte Anfrage vor dem Standvergleich", async () => {
  const customerId = await customerFixture("Stand");
  const other = await createFixture(["kunden"]);
  const [original] = await sql`SELECT phone, street FROM public.customers WHERE tenant_id=${tenant} AND id=${customerId}`;
  const street = "TEST Weg geändert";
  const changedByOther = await withSession(other, () => updateCustomerAction({
    customerId, clientEventId: randomUUID(), customerType: "business", street, expected: { street: original.street },
  }));
  expect(changedByOther).toMatchObject({ code: "OK", customer: { street } });

  const phone = "+49 711 5550199";
  const request = { customerId, clientEventId: randomUUID(), customerType: "business" as const, phone, expected: { phone: original.phone } };
  const send = () => withSession(full, () => updateCustomerAction({ ...request }));
  expect(await send()).toMatchObject({ code: "OK", replayed: false, customer: { phone, street } });
  expect(await send()).toMatchObject({ code: "OK", replayed: true, customer: { phone, street } });
  expect(await withSession(full, () => updateCustomerAction({ ...request, phone: "+49 711 5550179" }))).toMatchObject({ code: "CONFLICT" });
  expect(await withSession(full, () => updateCustomerAction({
    customerId, clientEventId: randomUUID(), customerType: "business", street: "TEST Weg 3", expected: { street: original.street },
  }))).toMatchObject({ code: "CONFLICT", fields: ["street"], current: { street, phone } });

  const nextPhone = "+49 711 5550179";
  expect(await withSession(full, () => updateCustomerAction({
    ...request, clientEventId: randomUUID(), expected: { phone }, phone: nextPhone,
  }))).toMatchObject({ code: "OK", replayed: false, customer: { phone: nextPhone, street } });
  expect(await sql`SELECT phone, street FROM public.customers WHERE tenant_id=${tenant} AND id=${customerId}`).toEqual([{ phone: nextPhone, street }]);
  expect(await sql`SELECT count(*)::int AS n FROM public.events WHERE tenant_id=${tenant} AND client_event_id=${request.clientEventId}`).toEqual([{ n: 1 }]);
});
