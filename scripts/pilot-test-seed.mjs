import { randomUUID } from "node:crypto";
import postgres from "postgres";
import bcrypt from "bcryptjs";
import { loadPilotTestEnv } from "./pilot-test-start.mjs";

const testLogins = [
  { name: "TEST Pilot Büro", email: "pilot-buero@kreile-test.invalid", role: "meister",
    pinEnv: "KREILE_PILOT_BUERO_PIN", rights: ["eingang", "auftraege", "preise", "buchhaltung", "zahlungen", "kassieren", "entscheiden"] },
  { name: "TEST Pilot Werkstatt", email: "pilot-werkstatt@kreile-test.invalid", role: "werkstatt",
    pinEnv: "KREILE_PILOT_WERKSTATT_PIN", rights: ["auftraege"] },
];

async function seedPilotLogins(tx, tenant) {
  const pins = testLogins.map(login => process.env[login.pinEnv]);
  if (pins.every(pin => pin === undefined)) return;
  if (!pins.every(pin => /^\d{4}$/.test(pin ?? "")) || pins[0] === pins[1]) {
    throw Error("TEST_PRUEFDATEN_PIN · Zwei unterschiedliche vierstellige TEST-PINs in den Pilot-Variablen setzen.");
  }
  for (const [index, login] of testLogins.entries()) {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${login.email}))`;
    const [existing] = await tx`SELECT id, role, full_name FROM public.app_users
      WHERE tenant_id=${tenant} AND email=${login.email} FOR UPDATE`;
    if (existing && (existing.role !== login.role || existing.full_name !== login.name)) {
      throw Error("TEST_PRUEFDATEN_KONTOKOLLISION");
    }
    const id = existing?.id ?? randomUUID();
    const extra = await tx`SELECT 1 FROM public.app_user_rights WHERE tenant_id=${tenant}
      AND user_id=${id}::uuid AND NOT (bereich=ANY(${login.rights}::text[]))`;
    if (extra.length) throw Error("TEST_PRUEFDATEN_RECHTEKOLLISION");
    const hash = await bcrypt.hash(pins[index], 12);
    if (existing) {
      await tx`UPDATE public.app_users SET pin_hash=${hash}, active=true, updated_at=statement_timestamp()
        WHERE tenant_id=${tenant} AND id=${id}::uuid`;
    } else {
      await tx`INSERT INTO public.app_users (id,tenant_id,email,full_name,role,active,pin_hash)
        VALUES(${id}::uuid,${tenant},${login.email},${login.name},${login.role},true,${hash})`;
    }
    await tx`INSERT INTO public.app_user_rights(tenant_id,user_id,bereich,granted_by)
      SELECT ${tenant},${id}::uuid,area,${id}::uuid FROM unnest(${login.rights}::text[]) area ON CONFLICT DO NOTHING`;
  }
}

async function seed() {
  const env = loadPilotTestEnv();
  const sql = postgres(env.DATABASE_URL, { prepare: false, onnotice: () => {}, max: 1 });
  try {
    const orderNumber = await sql.begin(async tx => {
      const tenant = "galvanik-kreile";
      await seedPilotLogins(tx, tenant);
      const [actor] = await tx.unsafe(
        "SELECT id FROM public.app_users WHERE tenant_id=$1 AND active AND pin_hash IS NOT NULL AND full_name ILIKE 'TEST%' LIMIT 1",
        [tenant],
      );
      if (!actor) throw Error("TEST_PRUEFDATEN_MITARBEITER_FEHLT");
      const order = await tx.unsafe(
        "SELECT o.order_number FROM public.orders o JOIN private.order_intake_receipts r ON r.order_id=o.id AND r.tenant_id=o.tenant_id " +
        "JOIN public.items i ON i.order_id=o.id AND i.tenant_id=o.tenant_id " +
        "WHERE o.tenant_id=$1 AND o.title ILIKE '%TEST%' AND o.station IN ('angenommen','galvanik','abgeholt') " +
        "AND o.handover_mode='pickup' GROUP BY o.order_number,o.station HAVING count(DISTINCT i.id)>=2 AND bool_and(i.preis_netto IS NOT NULL) " +
        "ORDER BY (o.station='abgeholt'),o.order_number LIMIT 1",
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
