import { expect, test, vi } from 'vitest';

vi.mock('@/db', () => ({ db: {} }));

import { createCustomerDb } from '@/app/actions/customers.actions';

test('Customer creation denies without a W3 command contract', async () => {

  const payload = {
    firstName: "Max",
    lastName: "Mustermann",
    email: "max@test.de",
    phone: "01511234567",
    street: "Musterstraße",
    houseNumber: "1",
    postalCode: "12345",
    city: "Musterstadt",
    country: "DE",
    type: "privat"
  };

  await expect(createCustomerDb(payload)).resolves.toEqual({
    ok: false,
    error: "CONFLICT",
    message: "NOT_AVAILABLE: Kundenerstellung benötigt den W3-Command-Vertrag.",
  });
});
