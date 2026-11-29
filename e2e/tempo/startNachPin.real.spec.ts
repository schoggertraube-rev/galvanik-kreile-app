import { expect, test } from '@playwright/test';
import { measureLadezeit } from '../../scripts/quality/ladezeit.mjs';

test.skip(!process.env.KREILE_TEMPO_ORIGIN, 'Isolierte Umgebung mit TEST-Anmeldung erforderlich');

test('Der Tag nach der PIN und Wechsel zu Aufträgen', async () => {
  test.setTimeout(240_000);
  const result = await measureLadezeit();
  console.log(JSON.stringify(result));
  expect(result.medians.dayMs).toBeLessThanOrEqual(2_000);
  expect(result.medians.ordersMs).toBeLessThanOrEqual(1_000);
  expect(Math.max(...result.samples.map(sample => sample.startBytes))).toBeLessThan(250_000);
});
