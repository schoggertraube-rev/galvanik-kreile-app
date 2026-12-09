import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { loadPilotTestEnv } from "./pilot-test-start.mjs";

async function seed() {
  const env = loadPilotTestEnv();
  const sql = postgres(env.DATABASE_URL, { prepare: false, onnotice: () => {}, max: 1 });
  try {
    const orderNumber = await sql.begin(async tx => {
      const tenant = "galvanik-kreile";
      const [actor] = await tx.unsafe(
        "SELECT id FROM public.app_users WHERE tenant_id=$1 AND active AND pin_hash IS NOT NULL AND full_name ILIKE 'TEST%' LIMIT 1",
        [tenant],
      );
      if (!actor) throw Error("TEST_PRUEFDATEN_MITARBEITER_FEHLT");
      const order = await tx.unsafe(
        "SELECT o.order_number FROM public.orders o JOIN private.order_intake_receipts r ON r.order_id=o.id AND r.tenant_id=o.tenant_id " +
        "JOIN public.items i ON i.order_id=o.id AND i.tenant_id=o.tenant_id " +
        "WHERE o.tenant_id=$1 AND o.title ILIKE '%TEST%' AND o.station IN ('angenommen','galvanik') " +
        "AND o.handover_mode='pickup' GROUP BY o.order_number HAVING count(DISTINCT i.id)>=2 AND bool_and(i.preis_netto IS NOT NULL) " +
        "ORDER BY o.order_number LIMIT 1",
        [tenant],
      );
      if (!order.length) throw Error("TEST_PRUEFDATEN_AUFTRAG_FEHLT");
      const settings = await tx.unsafe(
        "UPDATE public.company_settings SET termin_knapp_arbeitstage=COALESCE(termin_knapp_arbeitstage,2), " +
        "betriebsruhe=COALESCE(betriebsruhe,'[]'::jsonb) WHERE tenant_id=$1 AND company_name ILIKE 'TEST%' RETURNING id",
        [tenant],
      );
      if (settings.length !== 1) throw Error("TEST_PRUEFDATEN_FIRMENEINSTELLUNGEN_FEHLEN");
      for (const [surface, name] of [["verzinken", "TEST Verzinken"], ["verchromen", "TEST Verchromen"]]) {
        await tx.unsafe(
          "INSERT INTO public.catalog_services (id, tenant_id, name, surface, unit, net_price_cents, vat_rate_basis_points, active) " +
          "SELECT $1::uuid,$2,$3,$4,'Stück',1000,1900,true " +
          "WHERE NOT EXISTS (SELECT 1 FROM public.catalog_services WHERE tenant_id=$2 AND surface=$4 AND active)",
          [randomUUID(), tenant, name, surface],
        );
      }
      return order[0].order_number;
    });
    console.log("TEST-Prüfdaten bereit · " + orderNumber + " mit mindestens zwei Positionen");
  } finally {
    await sql.end();
  }
}
try {
  await seed();
} catch (error) {
  console.error(/^(TEST_PRUEFDATEN_|TEST_ZIEL_FALSCH)/.test(error.message)
    ? error.message : "TEST_PRUEFDATEN_FEHLER (" + (error.code ?? "DB") + ")");
  process.exitCode = 1;
}
