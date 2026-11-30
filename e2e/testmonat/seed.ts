import postgres from 'postgres';

const mandantA = 'TEST-ablauf-testmonat';
const mandantB = 'TEST-ablauf-testmonat-b';
const werkstatt = '54002611-0000-4000-8000-000000000001';
const bueroA = '54002611-0000-4000-8000-000000000002';
const bueroB = '54002611-0000-4000-8000-000000000003';

export function testmonatReplay() {
  const database = process.env.DATABASE_URL;
  if (!database || database !== process.env.H18_EXPECTED_DATABASE_URL) {
    throw new Error('Der TEST-Monat braucht die lokale Replay-Datenbank.');
  }
  const url = new URL(database);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
      || url.hostname !== '127.0.0.1' || url.pathname !== '/postgres') {
    throw new Error('Der TEST-Monat braucht die lokale Replay-Datenbank.');
  }
  return postgres(database, { max: 1, prepare: false });
}

export async function seedTestmonat(tx: postgres.TransactionSql) {
  await tx`
    INSERT INTO public.app_users (id, tenant_id, email, full_name, role)
    VALUES
      (${werkstatt}, ${mandantA}, 'testmonat-werkstatt@example.invalid', 'TEST Mitarbeiter', 'werkstatt'),
      (${bueroA}, ${mandantA}, 'testmonat-buero-a@example.invalid', 'TEST Büro A', 'meister'),
      (${bueroB}, ${mandantB}, 'testmonat-buero-b@example.invalid', 'TEST Büro B', 'meister')
    ON CONFLICT (id) DO NOTHING
  `;
  await tx`
    INSERT INTO public.app_user_rights (tenant_id, user_id, bereich)
    SELECT ${mandantA}, ${werkstatt}::uuid, unnest(ARRAY['auftraege', 'eingang'])
    UNION ALL
    SELECT actors.tenant, actors.id, unnest(ARRAY['auftraege', 'eingang', 'mails', 'kunden',
      'preise', 'zahlungen', 'buchhaltung', 'einstellungen'])
    FROM (VALUES (${mandantA}, ${bueroA}::uuid), (${mandantB}, ${bueroB}::uuid)) AS actors(tenant, id)
    ON CONFLICT (tenant_id, user_id, bereich) DO NOTHING
  `;
  await tx`
    INSERT INTO public.customers (id, tenant_id, name, company_name, type, street,
      house_number, zip_code, city, country, payment_preference, handover_preference, source)
    SELECT 'TEST-testmonat-' || partner.id, ${mandantA}, partner.name, partner.name, partner.type,
      'TEST-Weg', '1', '00000', 'Musterort', 'DE', NULL, NULL, 'manual'
    FROM (VALUES ('P-A', 'TEST Kunde A', 'business'), ('P-B', 'TEST Kunde B', 'business'),
      ('P-D', 'TEST Kunde D', 'business'), ('P-E', 'TEST Kunde E', 'business'),
      ('P-LIEF', 'TEST Lieferant', 'lieferant')) AS partner(id, name, type)
    ON CONFLICT (id) DO NOTHING
  `;

  return { mandantA, mandantB, werkstatt, bueroA, bueroB, quellen: 'Baustein fehlt: I07a-1' };
}
