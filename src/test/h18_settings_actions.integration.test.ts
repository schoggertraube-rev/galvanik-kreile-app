// @vitest-environment node

import { readBetriebsruheInTransaction } from "@/modules/fundament/server-public";
import { berlinCalendarDay } from "@/lib/domain/workingDays";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomInt, randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { KREILE_TENANT_SLUG } from "@/lib/tenant";
import type { AppSession } from "@/lib/server/appSession";

(globalThis as typeof globalThis & { AsyncLocalStorage: typeof AsyncLocalStorage }).AsyncLocalStorage = AsyncLocalStorage;

const DATABASE_URL = process.env.DATABASE_URL;
const EXPECTED_DATABASE_URL = process.env.H18_EXPECTED_DATABASE_URL;
if (!DATABASE_URL || !EXPECTED_DATABASE_URL || DATABASE_URL !== EXPECTED_DATABASE_URL) {
  throw new Error("H18_LOCAL_REPLAY_REQUIRED: DATABASE_URL must equal H18_EXPECTED_DATABASE_URL");
}
const parsed = new URL(DATABASE_URL);
if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.pathname !== "/postgres" || parsed.username !== "postgres") {
  throw new Error("H18_LOCAL_REPLAY_REQUIRED: dedicated loopback Postgres expected");
}
if (process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("H18_LOCAL_REPLAY_REQUIRED: service role must be unset");

const sql = postgres(DATABASE_URL, { max: 2, prepare: false });

async function withReminderCalendar<T>(work: () => Promise<T>): Promise<T> {
  const rows = await sql<{id:string;ruhe:string|null;knapp:number|null}[]>`
    SELECT id::text,betriebsruhe::text AS ruhe,termin_knapp_arbeitstage AS knapp
    FROM public.company_settings WHERE tenant_id=${KREILE_TENANT_SLUG}`;
  if (rows.length > 1) throw Error("H18_REMINDER_COMPANY_AMBIGUOUS");
  const previous = rows[0];
  const [fixture] = previous ? await sql<{id:string}[]>`
    UPDATE public.company_settings SET betriebsruhe='[]'::jsonb,termin_knapp_arbeitstage=2
    WHERE id=${previous.id} RETURNING id::text` : await sql<{id:string}[]>`
    INSERT INTO public.company_settings (tenant_id,company_name,betriebsruhe,termin_knapp_arbeitstage)
    VALUES (${KREILE_TENANT_SLUG},'SYNTHETISCH H18 Terminkalender','[]'::jsonb,2) RETURNING id::text`;
  if (!fixture) throw Error("H18_REMINDER_COMPANY_REQUIRED");
  try {
    return await work();
  } finally {
    if (previous) await sql`UPDATE public.company_settings
      SET betriebsruhe=${previous.ruhe}::text::jsonb,termin_knapp_arbeitstage=${previous.knapp}
      WHERE id=${fixture.id}`;
    else await sql`DELETE FROM public.company_settings WHERE id=${fixture.id}`;
  }
}
const secret = "h18-settings-actions-local-only";
const originalSecret = process.env.APP_SESSION_SECRET;
process.env.APP_SESSION_SECRET = secret;

type Fixture = {
  actorId: string;
  targetId: string;
  customerId: string;
  actorIssuedAt: number;
  actorShortCode: string;
  targetShortCode: string;
  targetName: string;
};

async function availableShortCode(prefix: "R" | "Z"): Promise<string> {
  const rows = await sql<{ kuerzel: string }[]>`
    SELECT lower(kuerzel) AS kuerzel FROM public.app_users
    WHERE tenant_id = ${KREILE_TENANT_SLUG} AND kuerzel IS NOT NULL
  `;
  const existing = new Set(rows.map((row) => row.kuerzel));
  for (let index = 0; index < 36 * 36; index += 1) {
    const candidate = `${prefix}${index.toString(36).padStart(2, "0")}`.toUpperCase();
    if (!existing.has(candidate.toLowerCase())) return candidate;
  }
  throw new Error(`H18_SHORT_CODE_POOL_EXHAUSTED:${prefix}`);
}

async function withRequest<T>(cookie: string, work: () => Promise<T>): Promise<T> {
  const { NextRequest } = await import("next/server");
  const { createRequestStoreForAPI } = await import("next/dist/server/async-storage/request-store");
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external");
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external");
  const request = new NextRequest("http://127.0.0.1/h18-settings-actions", { headers: { cookie } });
  const workStore = {
    isStaticGeneration: false,
    page: "/h18-settings-actions",
    route: "/h18-settings-actions",
    afterContext: {},
    previouslyRevalidatedTags: [],
    refreshTagsByCacheKind: new Map(),
    shouldTrackFetchMetrics: false,
    deploymentId: "test",
    buildId: "test",
    incrementalCache: {},
    cacheComponentsEnabled: false,
    runInCleanSnapshot: (fn: (...args: never[]) => unknown, ...args: never[]) => fn(...args),
    reactServerErrorsByDigest: new Map(),
  } as unknown as import("next/dist/server/app-render/work-async-storage.external").WorkStore;
  const requestStore = createRequestStoreForAPI(
    request,
    { pathname: "/h18-settings-actions", search: "" },
    { tags: [], expirationsByCacheKind: new Map() },
    undefined,
    undefined as never,
  );
  return workAsyncStorage.run(workStore, () => workUnitAsyncStorage.run(requestStore, work));
}

async function withSession<T>(fixture: Fixture, work: () => Promise<T>): Promise<T> {
  const { COOKIE_NAME, getSecretKey, signAppSession } = await import("@/lib/server/appSession");
  const session: AppSession = {
    userId: fixture.actorId,
    tenantId: KREILE_TENANT_SLUG,
    role: "meister",
    displayName: "Rolf H18",
    issuedAt: fixture.actorIssuedAt,
    expiresAt: Date.now() + 5 * 60_000,
  };
  return withRequest(`${COOKIE_NAME}=${signAppSession(session, getSecretKey())}`, work);
}

async function createFixture(label: string): Promise<Fixture> {
  const actorId = randomUUID();
  const targetId = randomUUID();
  onTestFinished(async () => {
    // Belege behalten ihre Urheber. Testzugänge gehören nach dem Test nicht in die Personenauswahl.
    await sql`UPDATE public.app_users SET active = false WHERE tenant_id = ${KREILE_TENANT_SLUG}
      AND id IN (${actorId}::uuid, ${targetId}::uuid) AND active`;
  });
  const customerId = randomUUID();
  const suffix = `${label}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const updatedAt = new Date(Date.now() - 5_000).toISOString();
  const targetName = `Ziel ${suffix}`;
  const actorShortCode = await availableShortCode("R");
  const targetShortCode = await availableShortCode("Z");
  const pinHash = await bcrypt.hash("1111", 4);
  await sql`
    INSERT INTO public.app_users
      (id, tenant_id, email, full_name, kuerzel, bezeichnung, role, pin_hash, active, created_at, updated_at)
    VALUES
      (${actorId}::uuid, ${KREILE_TENANT_SLUG}, ${`rolf-${suffix}@local.invalid`}, 'Rolf H18', ${actorShortCode}, 'Firmeninhaber', 'meister', ${pinHash}, true, ${updatedAt}::timestamptz, ${updatedAt}::timestamptz),
      (${targetId}::uuid, ${KREILE_TENANT_SLUG}, ${`ziel-${suffix}@local.invalid`}, ${targetName}, ${targetShortCode}, 'Werkstatt', 'werkstatt', ${pinHash}, true, ${updatedAt}::timestamptz, ${updatedAt}::timestamptz)
  `;
  await sql`
    INSERT INTO public.customers (
        id, tenant_id, customer_number, name, company_name, type, contact_person, email, phone, street, zip_code, city, country, payment_preference, ziel_freigeschaltet, source, first_name, last_name, salutation, house_number
      ) VALUES (
        ${customerId}, ${KREILE_TENANT_SLUG}, ${`H18-${customerId.slice(0, 8)}`}, ${`H18 Kunde ${label}`}, ${`H18 ${label} GmbH`}, 'business', 'Ada H18', ${`kunde-${customerId}@local.invalid`}, '+49 711 5550100', (SELECT street FROM private.kunde_split_street('Prüfstraße 18')), '70173', 'Stuttgart', private.kunde_land_schluessel('DE'), 'vorkasse', false, 'manual', (SELECT first_name FROM private.kunde_split_name('Ada H18')), (SELECT last_name FROM private.kunde_split_name('Ada H18')), (SELECT salutation FROM private.kunde_split_name('Ada H18')), (SELECT house_number FROM private.kunde_split_street('Prüfstraße 18'))
      )
  `;
  await sql`
    INSERT INTO public.app_user_rights (tenant_id, user_id, bereich, granted_by)
    SELECT ${KREILE_TENANT_SLUG}, ${actorId}::uuid, area, ${actorId}::uuid
    FROM unnest(ARRAY['logins', 'eingang', 'auftraege', 'kunden', 'preise','zahlungen','buchhaltung']::text[]) area
  `;
  const [clock] = await sql<{ updated_at_ms: string }[]>`
    SELECT floor(extract(epoch FROM updated_at) * 1000)::bigint::text AS updated_at_ms
    FROM public.app_users WHERE id = ${actorId}::uuid
  `;
  const actorIssuedAt = Date.now();
  if (!clock || Number(clock.updated_at_ms) >= actorIssuedAt) throw new Error("H18_SESSION_ORDER_INVALID");
  return { actorId, targetId, customerId, actorIssuedAt, actorShortCode, targetShortCode, targetName };
}

beforeAll(async () => {
  const migrations = await sql<{ version: string }[]>`
    SELECT version::text FROM supabase_migrations.schema_migrations ORDER BY version
  `;
  const repositoryMigrations = readdirSync(join(process.cwd(), "supabase", "migrations"))
    .filter((file) => /^\d+_.+\.sql$/.test(file))
    .map((file) => file.slice(0, file.indexOf("_")))
    .sort();
  expect(migrations.map((row) => row.version)).toEqual(repositoryMigrations);
  const { SALES_STAGE_FEATURES } = await import("@/modules/fundament/public");
  for (const feature of SALES_STAGE_FEATURES) {
    await sql`
      INSERT INTO public.tenant_features (tenant, feature_id, enabled)
      VALUES (${KREILE_TENANT_SLUG}, ${feature.id}, ${feature.defaultEnabled})
      ON CONFLICT (tenant, feature_id) DO NOTHING
    `;
  }
});

afterAll(async () => {
  await sql.end({ timeout: 1 });
  if (originalSecret === undefined) delete process.env.APP_SESSION_SECRET;
  else process.env.APP_SESSION_SECRET = originalSecret;
});

describe("H18 settings Server Actions against the real replay database", () => {
  it("checks calendar rights, tenant readback and stale writes without calling Outlook", async () => {
    const fixture = await createFixture("calendar");
    const { readDayCalendarSettingsAction, saveDayCalendarSettingsAction } = await import("@/app/actions/settings.actions");
    const { readTodayOutlookAction } = await import("@/app/actions/today.actions");
    const disabled = { calendarId: null, showTitles: false };
    await expect(withSession(fixture, () => readDayCalendarSettingsAction())).resolves.toMatchObject({ code: "FORBIDDEN" });
    await expect(withSession(fixture, () => saveDayCalendarSettingsAction(disabled, disabled))).resolves.toMatchObject({ code: "FORBIDDEN" });
    await sql`
      INSERT INTO public.app_user_rights (tenant_id, user_id, bereich, granted_by)
      SELECT ${KREILE_TENANT_SLUG}, ${fixture.actorId}::uuid, area, ${fixture.actorId}::uuid
      FROM unnest(ARRAY['einstellungen', 'mails']::text[]) area
      ON CONFLICT (tenant_id, user_id, bereich) DO NOTHING
    `;
    await withReminderCalendar(async () => {
      const before = await withSession(fixture, () => readDayCalendarSettingsAction());
      expect(before.code).toBe("OK");
      if (before.code !== "OK") throw Error("H18_CALENDAR_SOURCE_MISSING");
      const configured = { calendarId: `synthetic-${fixture.actorId}`, showTitles: true };
      try {
        await expect(withSession(fixture, () => saveDayCalendarSettingsAction(before.source, configured))).resolves.toEqual({ code: "OK" });
        await expect(withSession(fixture, () => readDayCalendarSettingsAction())).resolves.toEqual({ code: "OK", source: configured });
        await expect(withSession(fixture, () => saveDayCalendarSettingsAction(before.source, disabled))).resolves.toEqual({ code: "CONFLICT" });
        await expect(withSession(fixture, () => saveDayCalendarSettingsAction(configured, disabled))).resolves.toEqual({ code: "OK" });
        await expect(withSession(fixture, () => readTodayOutlookAction("today"))).resolves.toEqual({ code: "UNCONFIGURED" });
      } finally {
        await sql`UPDATE public.company_settings
          SET today_calendar_id = ${before.source.calendarId}, today_calendar_titles = ${before.source.showTitles}
          WHERE tenant_id = ${KREILE_TENANT_SLUG}`;
      }
    });
  }, 60_000);

  it("accepts a unique code for a synthetic tenant user", async () => {
    const fixture = await createFixture("code-only-login");
    const { loginWithCode } = await import("@/app/actions/auth.actions");
    const activeUsers = await sql<{ pin_hash: string }[]>`
      SELECT pin_hash FROM public.app_users WHERE tenant_id = ${KREILE_TENANT_SLUG}
        AND active AND pin_hash IS NOT NULL`;
    let code: string | undefined;
    for (let attempt = 0; attempt < 8 && code === undefined; attempt++) {
      const candidate = String(randomInt(1000, 10000));
      const matches = await Promise.all(activeUsers.map(({ pin_hash }) =>
        pin_hash.startsWith("$2") ? bcrypt.compare(candidate, pin_hash) : candidate === pin_hash));
      if (!matches.some(Boolean)) code = candidate;
    }
    if (!code) throw Error("H18_UNUSED_TEST_PIN_REQUIRED");
    const testPin = code;
    const pinHash = await bcrypt.hash(code, 4);
    await sql`UPDATE public.app_users SET pin_hash = ${pinHash}
      WHERE tenant_id = ${KREILE_TENANT_SLUG} AND id = ${fixture.actorId}::uuid`;
    try {
      await expect(withRequest("", () => loginWithCode("bad"))).resolves.toMatchObject({ ok: false });
      await expect(withRequest("", () => loginWithCode(testPin))).resolves.toMatchObject({ ok: true, role: "meister" });
    } finally {
      await sql`UPDATE public.app_users SET active = false
        WHERE tenant_id = ${KREILE_TENANT_SLUG} AND id = ${fixture.actorId}::uuid`;
    }
  }, 30_000);

  it("H18.1 invokes changeOwnPinAction and persists own_pin_changed without revoking the current session", async () => {
    const fixture = await createFixture("own-pin");
    const { changeOwnPinAction, setManagedUserAreaAction } = await import("@/app/actions/settings.actions");
    await withSession(fixture, async () => {
      await expect(changeOwnPinAction({ pin: "4826" })).resolves.toMatchObject({ code: "OK" });
      await expect(setManagedUserAreaAction({ userId: fixture.targetId, area: "kunden", granted: true })).resolves.toMatchObject({ code: "OK" });
    });
    const [row] = await sql<{ pin_hash: string; event_count: number }[]>`
      SELECT users.pin_hash,
        (SELECT count(*)::integer FROM public.ui_events events
         WHERE events.tenant_id = users.tenant_id AND events.event_type = 'own_pin_changed'
           AND events.payload->>'actorId' = ${fixture.actorId}) AS event_count
      FROM public.app_users users WHERE users.id = ${fixture.actorId}::uuid
    `;
    expect(row).toBeDefined();
    expect(await bcrypt.compare("4826", row!.pin_hash)).toBe(true);
    expect(row!.event_count).toBe(1);
  }, 30_000);

  it("H18.2 invokes saveManagedUserAction and stores the new code for another login", async () => {
    const fixture = await createFixture("other-pin");
    const { saveManagedUserAction } = await import("@/app/actions/settings.actions");
    await expect(withSession(fixture, () => saveManagedUserAction({
      userId: fixture.targetId,
      fullName: fixture.targetName,
      shortCode: fixture.targetShortCode,
      designation: "Werkstatt",
      active: true,
      pin: "5937",
    }))).resolves.toMatchObject({ code: "OK" });
    const [row] = await sql<{ pin_hash: string; event_count: number }[]>`
      SELECT users.pin_hash,
        (SELECT count(*)::integer FROM public.ui_events events
         WHERE events.tenant_id = users.tenant_id AND events.event_type = 'login_updated'
           AND events.payload->>'actorId' = ${fixture.actorId}
           AND events.payload->>'userId' = ${fixture.targetId}) AS event_count
      FROM public.app_users users WHERE users.id = ${fixture.targetId}::uuid
    `;
    expect(row).toBeDefined();
    expect(await bcrypt.compare("5937", row!.pin_hash)).toBe(true);
    expect(row!.event_count).toBe(1);
  }, 30_000);

  it("H18.3 invokes setManagedUserAreaAction and stores granted_by", async () => {
    const fixture = await createFixture("right");
    const { setManagedUserAreaAction } = await import("@/app/actions/settings.actions");
    await expect(withSession(fixture, () => setManagedUserAreaAction({
      userId: fixture.targetId,
      area: "auftraege",
      granted: true,
    }))).resolves.toMatchObject({ code: "OK" });
    const [row] = await sql<{ granted_by: string }[]>`
      SELECT granted_by::text FROM public.app_user_rights
      WHERE tenant_id = ${KREILE_TENANT_SLUG} AND user_id = ${fixture.targetId}::uuid AND bereich = 'auftraege'
    `;
    expect(row).toEqual({ granted_by: fixture.actorId });
  }, 30_000);

  it("C1a.2 invokes setManagedUserAreaAction and keeps maintenance developer-only", async () => {
    const fixture = await createFixture("maintenance-right");
    const { setManagedUserAreaAction } = await import("@/app/actions/settings.actions");
    await expect(withSession(fixture, () => setManagedUserAreaAction({
      userId: fixture.actorId,
      area: "wartung",
      granted: true,
    }))).resolves.toEqual({
      code: "CONFLICT",
      message: "Wartung, Stufen & Anbindungen ist nur für den Entwickler verfügbar.",
    });
    const [row] = await sql<{ right_count: number; event_count: number }[]>`
      SELECT
        (SELECT count(*)::integer FROM public.app_user_rights
         WHERE tenant_id = ${KREILE_TENANT_SLUG}
           AND user_id = ${fixture.actorId}::uuid
           AND bereich = 'wartung') AS right_count,
        (SELECT count(*)::integer FROM public.ui_events
         WHERE tenant_id = ${KREILE_TENANT_SLUG}
           AND event_type = 'login_right_changed'
           AND payload->>'actorId' = ${fixture.actorId}
           AND payload->>'area' = 'wartung') AS event_count
    `;
    expect(row).toEqual({ right_count: 0, event_count: 0 });
  }, 30_000);

  it("H18.4 invokes saveManagedUserAction, changes a name, and keeps the actor session usable", async () => {
    const fixture = await createFixture("name");
    const { saveManagedUserAction, setManagedUserAreaAction } = await import("@/app/actions/settings.actions");
    await withSession(fixture, async () => {
      await expect(saveManagedUserAction({
        userId: fixture.actorId,
        fullName: "Rolf Neuer Name",
        shortCode: fixture.actorShortCode,
        designation: "Firmeninhaber",
        active: true,
        pin: null,
      })).resolves.toMatchObject({ code: "OK" });
      await expect(setManagedUserAreaAction({ userId: fixture.targetId, area: "kunden", granted: true })).resolves.toMatchObject({ code: "OK" });
    });
    const [row] = await sql<{ full_name: string; granted_by: string | null }[]>`
      SELECT users.full_name,
        (SELECT granted_by::text FROM public.app_user_rights
         WHERE tenant_id = users.tenant_id AND user_id = ${fixture.targetId}::uuid AND bereich = 'kunden') AS granted_by
      FROM public.app_users users WHERE users.id = ${fixture.actorId}::uuid
    `;
    expect(row).toEqual({ full_name: "Rolf Neuer Name", granted_by: fixture.actorId });
  }, 30_000);

  it("H18.8 invokes createManagedUserAction and reloads the persisted login with event", async () => {
    const fixture = await createFixture("create-login");
    const { createManagedUserAction, readSettingsAction } = await import("@/app/actions/settings.actions");
    const created = await withSession(fixture, () => createManagedUserAction({
      fullName: "Phillip H18 Neu",
      shortCode: "HN",
      designation: "Werkstatt",
      template: "werkstatt",
      pin: "6842",
    }));
    expect(created.code).toBe("OK");
    if (created.code !== "OK") throw new Error(`H18_CREATE_LOGIN_FAILED:${created.code}:${created.message}`);
    onTestFinished(async () => {
      await sql`UPDATE public.app_users SET active = false WHERE tenant_id = ${KREILE_TENANT_SLUG}
        AND id = ${created.user.id}::uuid AND active`;
    });
    const [row] = await sql<{
      full_name: string;
      role: string;
      rights_count: number;
      event_type: string;
      actor_id: string;
    }[]>`
      SELECT users.full_name, users.role,
        (SELECT count(*)::integer FROM public.app_user_rights rights
         WHERE rights.tenant_id=users.tenant_id AND rights.user_id=users.id) AS rights_count,
        event.event_type, event.payload->>'actorId' AS actor_id
      FROM public.app_users users
      JOIN public.ui_events event ON event.tenant_id=users.tenant_id
        AND event.event_type='login_created'
        AND event.payload->>'userId'=users.id::text
      WHERE users.id=${created.user.id}::uuid AND users.tenant_id=${KREILE_TENANT_SLUG}
    `;
    expect(row).toEqual({
      full_name: "Phillip H18 Neu",
      role: "werkstatt",
      rights_count: created.user.areas.length,
      event_type: "login_created",
      actor_id: fixture.actorId,
    });
    const view = await withSession(fixture, () => readSettingsAction());
    expect(view).toMatchObject({
      code: "OK",
      snapshot: { users: expect.arrayContaining([expect.objectContaining({ id: created.user.id, fullName: "Phillip H18 Neu" })]) },
    });
  }, 30_000);

  it("H18.8 invokes notifyAdminPinReset with the public UI handle and persists the reset event", async () => {
    const fixture = await createFixture("pin-reset-request");
    const { createPinLoginHandle } = await import("@/lib/server/pinLoginHandle");
    const { notifyAdminPinReset } = await import("@/app/actions/start.actions");
    const result = await notifyAdminPinReset(createPinLoginHandle(fixture.targetId));
    expect(result).toEqual({ success: true });
    const [row] = await sql<{ event_type: string; user_id: string; user_name: string }[]>`
      SELECT event_type, payload->>'userId' AS user_id, payload->>'userName' AS user_name
      FROM public.ui_events
      WHERE tenant_id=${KREILE_TENANT_SLUG}
        AND event_type='pin_reset_requested'
        AND payload->>'userId'=${fixture.targetId}
      ORDER BY created_at DESC
      LIMIT 1
    `;
    expect(row).toEqual({
      event_type: "pin_reset_requested",
      user_id: fixture.targetId,
      user_name: fixture.targetName,
    });
  }, 30_000);

  it("C1a.4 invokes saveManagedUserAction and advances updated_at when renaming a login", async () => {
    const fixture = await createFixture("rename-updated-at");
    const [before] = await sql<{ updated_at: Date }[]>`
      SELECT updated_at FROM public.app_users WHERE id = ${fixture.targetId}::uuid
    `;
    expect(before).toBeDefined();

    const { saveManagedUserAction } = await import("@/app/actions/settings.actions");
    await expect(withSession(fixture, () => saveManagedUserAction({
      userId: fixture.targetId,
      fullName: "Phillip Umbenannt",
      shortCode: fixture.targetShortCode,
      designation: "Werkstatt",
      active: true,
      pin: null,
    }))).resolves.toMatchObject({ code: "OK" });

    const [row] = await sql<{ full_name: string; updated_at: Date; event_count: number }[]>`
      SELECT users.full_name, users.updated_at,
        (SELECT count(*)::integer FROM public.ui_events events
         WHERE events.tenant_id = users.tenant_id
           AND events.event_type = 'login_updated'
           AND events.payload->>'actorId' = ${fixture.actorId}
           AND events.payload->>'userId' = ${fixture.targetId}) AS event_count
      FROM public.app_users users WHERE users.id = ${fixture.targetId}::uuid
    `;
    expect(row).toBeDefined();
    expect(row!.full_name).toBe("Phillip Umbenannt");
    expect(row!.updated_at.getTime()).toBeGreaterThan(before!.updated_at.getTime());
    expect(row!.event_count).toBe(1);
  }, 30_000);

  it("H18.5 invokes readSettingsAction for the account return path and proves the current login row", async () => {
    const fixture = await createFixture("return-path");
    const { readSettingsAction } = await import("@/app/actions/settings.actions");
    const result = await withSession(fixture, () => readSettingsAction());
    expect(result).toMatchObject({ code: "OK" });
    if (result.code !== "OK") throw new Error(`H18_SETTINGS_READ_FAILED:${result.code}`);
    expect(result.snapshot.users.some((user) => user.id === fixture.actorId && user.isCurrent)).toBe(true);
    const [row] = await sql<{ id: string; active: boolean }[]>`
      SELECT id::text, active FROM public.app_users
      WHERE tenant_id = ${KREILE_TENANT_SLUG} AND id = ${fixture.actorId}::uuid
    `;
    expect(row).toEqual({ id: fixture.actorId, active: true });
  }, 30_000);

  it("H18.6 changes the promised due date through the action and still opens the order card", async () => {
    const fixture = await createFixture("due-date");
    const { createOrderIntakeAction } = await import("@/app/actions/eingang.actions");
    const { changeOrderPromisedDueDateAction, getLiveOrderCardAction } = await import("@/app/actions/orders.actions");
    const intake = await withSession(fixture, () => createOrderIntakeAction({ geprueft: true,
      clientEventId: randomUUID(),
      customer: { mode: "EXISTING", customerId: fixture.customerId },
      dueDate: "2026-12-08",
      termStatus: "bestaetigt",
      intakeSource: "persoenlich",
      handoverMode: "pickup",
      paymentMode: "vorkasse",
      note: "H18 Terminänderung",
      items: [{
        catalogServiceId: null,
        name: "H18 Prüfkörper",
        quantity: 1,
        material: "Stahl",
        surfaceRequested: "Verchromen",
        executionRequested: "offen",
        unit: null,
        unitPriceCents: null,
        vatRateBasisPoints: null,
      }],
    }));
    if (intake.code !== "OK") throw new Error(`H18_INTAKE_FAILED:${intake.code}:${intake.message}`);
    expect(intake.code).toBe("OK");

    const changed = await withSession(fixture, () => changeOrderPromisedDueDateAction({
      orderId: intake.receipt.orderId,
      expectedVersion: 1,
      dueDate: "2026-12-15",
      reason: "Kundenwunsch bestätigt",
      clientEventId: randomUUID(),
    }));
    expect(changed.code).toBe("OK");
    const card = await withSession(fixture, () => getLiveOrderCardAction({ orderId: intake.receipt.orderId }));
    expect(card.code).toBe("OK");
    if (card.code === "OK") {
      expect(card.data.card.dueAt?.slice(0, 10)).toBe("2026-12-15");
      expect(card.data.card.dueDateChanges[0]).toMatchObject({ changedTo: "2026-12-15", reason: "Kundenwunsch bestätigt" });
    }
    const [row] = await sql<{ due_date: string; version: number; event_count: number }[]>`
      SELECT orders.due_date::date::text AS due_date, orders.version,
        (SELECT count(*)::integer FROM public.events events
         WHERE events.tenant_id = orders.tenant_id AND events.order_id = orders.id
           AND events.event_type = 'ORDER_PROMISED_DUE_DATE_CHANGED_V1'
           AND events.payload->>'promisedDueDate' = '2026-12-15') AS event_count
      FROM public.orders orders WHERE orders.id = ${intake.receipt.orderId}
    `;
    expect(row).toEqual({ due_date: "2026-12-15", version: 2, event_count: 1 });
  }, 30_000);

  it("H18.7 keeps an order with a card read error in getOrdersDb and exposes its code", async () => {
    const fixture = await createFixture("read-error");
    const { createOrderIntakeAction } = await import("@/app/actions/eingang.actions");
    const intake = await withSession(fixture, () => createOrderIntakeAction({ geprueft: true,
      clientEventId: randomUUID(),
      customer: { mode: "EXISTING", customerId: fixture.customerId },
      dueDate: "2026-12-09",
      termStatus: "bestaetigt",
      intakeSource: "persoenlich",
      handoverMode: "pickup",
      paymentMode: "vorkasse",
      note: "H18 sichtbarer Lesefehler",
      items: [{
        catalogServiceId: null,
        name: "H18 Lesefehlerteil",
        quantity: 1,
        material: "Stahl",
        surfaceRequested: "Verzinken",
        executionRequested: "offen",
        unit: null,
        unitPriceCents: null,
        vatRateBasisPoints: null,
      }],
    }));
    if (intake.code !== "OK") throw new Error(`H18_INTAKE_FAILED:${intake.code}:${intake.message}`);
    expect(intake.code).toBe("OK");
    await sql`UPDATE public.orders SET intake_term_status = 'verschoben' WHERE id = ${intake.receipt.orderId}`;

    const { getOrdersDb } = await import("@/app/actions/orders.actions");
    const listed = await withSession(fixture, () => getOrdersDb());
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.data).toContainEqual(expect.objectContaining({
        id: intake.receipt.orderId,
        cardReadErrorCode: "ORDER_CARD_INTAKE_RECEIPT_INVALID",
      }));
    }
    const [row] = await sql<{ id: string; intake_term_status: string }[]>`
      SELECT id, intake_term_status FROM public.orders WHERE id = ${intake.receipt.orderId}
    `;
    expect(row).toEqual({ id: intake.receipt.orderId, intake_term_status: "verschoben" });
  }, 30_000);

  it("C1a.3 invokes getOrdersDb and distinguishes an existing order without a current action", async () => {
    const fixture = await createFixture("today-no-action");
    const { createOrderIntakeAction } = await import("@/app/actions/eingang.actions");
    const intake = await withSession(fixture, () => createOrderIntakeAction({ geprueft: true,
      clientEventId: randomUUID(),
      customer: { mode: "EXISTING", customerId: fixture.customerId },
      dueDate: "2027-03-31",
      termStatus: "bestaetigt",
      intakeSource: "persoenlich",
      handoverMode: "pickup",
      paymentMode: "vorkasse",
      note: "C1a vorhandener Auftrag ohne heutige Handlung",
      items: [{
        catalogServiceId: null,
        name: "C1a ruhender Prüfkörper",
        quantity: 1,
        material: "Stahl",
        surfaceRequested: "Verchromen",
        executionRequested: "offen",
        unit: null,
        unitPriceCents: null,
        vatRateBasisPoints: null,
      }],
    }));
    if (intake.code !== "OK") throw new Error(`C1A_INTAKE_FAILED:${intake.code}:${intake.message}`);

    const { getOrdersDb } = await import("@/app/actions/orders.actions");
    const listed = await withSession(fixture, () => getOrdersDb());
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.data).toContainEqual(expect.objectContaining({ id: intake.receipt.orderId }));

    const dashboard = await withSession(fixture, async () => {
      const { resolveAuthorization } = await import("@/lib/server/authorization");
      const authorization = await resolveAuthorization();
      if (!authorization.ok) throw new Error(`C1A_AUTH_FAILED:${authorization.reason}`);
      const { readTodayDashboard } = await import("@/lib/server/todayDashboard");
      return readTodayDashboard(authorization.data,async()=>{const{getComplaints}=await import('@/app/actions/complaints.actions');return getComplaints();},async()=>{const{getQuoteFollowupsForTodayAction}=await import('@/app/actions/quotes.actions');return getQuoteFollowupsForTodayAction();}, readBetriebsruheInTransaction);
    });
    expect(dashboard.items.some((item) => item.orderId === intake.receipt.orderId)).toBe(false);

    const [row] = await sql<{ id: string; order_number: string; due_date: string }[]>`
      SELECT id, order_number, due_date::date::text AS due_date
      FROM public.orders WHERE id = ${intake.receipt.orderId}
    `;
    expect(row).toEqual({
      id: intake.receipt.orderId,
      order_number: intake.receipt.orderNumber,
      due_date: "2027-03-31",
    });
  }, 30_000);

  it("C1a.5 invokes confirmPaymentAction and exposes the persisted payment event for the order timeline", async () => {
    const fixture = await createFixture("payment-timeline");
    const invoiceId = randomUUID();
    const clientEventId = randomUUID();
    const invoiceSerial = 10_000 + Number.parseInt(invoiceId.slice(0, 7), 16);
    const invoiceNumber = `R-2099-${invoiceSerial}`;
    const { createOrderIntakeAction } = await import("@/app/actions/eingang.actions");
    const intake = await withSession(fixture, () => createOrderIntakeAction({ geprueft: true,
      clientEventId: randomUUID(),
      customer: { mode: "EXISTING", customerId: fixture.customerId },
      dueDate: "2026-12-18",
      termStatus: "bestaetigt",
      intakeSource: "persoenlich",
      handoverMode: "pickup",
      paymentMode: "vorkasse",
      note: "C1a Zahlungsbeleg",
      items: [{
        catalogServiceId: null,
        name: "C1a Zahlungsteil",
        quantity: 1,
        material: "Stahl",
        surfaceRequested: "Vernickeln",
        executionRequested: "offen",
        unit: null,
        unitPriceCents: null,
        vatRateBasisPoints: null,
      }],
    }));
    if (intake.code !== "OK") throw new Error(`C1A_INTAKE_FAILED:${intake.code}:${intake.message}`);

    await sql`
      UPDATE public.orders
      SET station = 'fertig', current_station = 'fertig', current_station_id = 'fertig',
          status = 'fertig', version = 2
      WHERE id = ${intake.receipt.orderId} AND tenant_id = ${KREILE_TENANT_SLUG}
    `;
    await sql`
      INSERT INTO public.invoices (
        id, tenant_id, customer_id, order_id, invoice_number, amount_total,
        status, due_date, gross_amount_cents, payment_contract_version,
        payment_mode, payment_status, payment_open_amount_cents,
        payment_paid_amount_cents, payment_currency, payment_version
      ) VALUES (
        ${invoiceId}::uuid, ${KREILE_TENANT_SLUG}, ${fixture.customerId},
        ${intake.receipt.orderId}, ${invoiceNumber}, 125.00, 'issued',
        '2026-12-18'::date, 12500, 1, 'vorkasse', 'offen', 12500, 0, 'EUR', 0
      )
    `;

    const { confirmPaymentAction, getOrderPaymentStateAction } = await import("@/app/actions/payments.actions");
    const confirmed = await withSession(fixture, () => confirmPaymentAction({
      invoiceId,
      amount: 12_500,
      method: "bar",
      expectedVersion: 0,
      clientEventId,
    }));
    expect(confirmed.code).toBe("OK");
    if (confirmed.code !== "OK") throw new Error(`C1A_PAYMENT_FAILED:${confirmed.code}`);

    const readback = await withSession(fixture, () => getOrderPaymentStateAction({
      orderId: intake.receipt.orderId,
    }));
    expect(readback.code).toBe("OK");
    if (readback.code === "OK") {
      expect(readback.data.payment).toMatchObject({
        invoiceId,
        status: "bezahlt",
        openAmountCents: 0,
        method: "bar",
        eventId: confirmed.receipt.eventId,
        paidAt: confirmed.receipt.confirmedAt,
      });
      expect(readback.data.paymentActorId).toBe(fixture.actorId);
    }

    const [row] = await sql<{
      payment_status: string;
      payment_open_amount_cents: number;
      payment_method: string;
      payment_event_id: string;
      actor_id: string;
      event_count: number;
    }[]>`
      SELECT invoice.payment_status, invoice.payment_open_amount_cents,
        invoice.payment_method, invoice.payment_event_id,
        events.user_id::text AS actor_id,
        (SELECT count(*)::integer FROM public.events counted
         WHERE counted.tenant_id = invoice.tenant_id
           AND counted.order_id = invoice.order_id
           AND counted.event_type = 'PAYMENT_CONFIRMED_V1'
           AND counted.id = invoice.payment_event_id) AS event_count
      FROM public.invoices invoice
      JOIN public.events events ON events.id = invoice.payment_event_id
      WHERE invoice.id = ${invoiceId}::uuid
    `;
    expect(row).toEqual({
      payment_status: "bezahlt",
      payment_open_amount_cents: 0,
      payment_method: "bar",
      payment_event_id: confirmed.receipt.eventId,
      actor_id: fixture.actorId,
      event_count: 1,
    });
  }, 30_000);

  it("C1a.6 invokes getLiveOrderCardAction and reads a legacy scan from its real database row", async () => {
    const fixture = await createFixture("legacy-evidence-label");
    const scanId = `c1a-legacy-${randomUUID()}`;
    const uploadedAt = new Date().toISOString();
    const { createOrderIntakeAction } = await import("@/app/actions/eingang.actions");
    const intake = await withSession(fixture, () => createOrderIntakeAction({ geprueft: true,
      clientEventId: randomUUID(),
      customer: { mode: "EXISTING", customerId: fixture.customerId },
      dueDate: "2026-12-19",
      termStatus: "bestaetigt",
      intakeSource: "persoenlich",
      handoverMode: "pickup",
      paymentMode: "vorkasse",
      note: "C1a übernommener Scan",
      items: [{
        catalogServiceId: null,
        name: "C1a Scanteil",
        quantity: 1,
        material: "Stahl",
        surfaceRequested: "Verzinken",
        executionRequested: "offen",
        unit: null,
        unitPriceCents: null,
        vatRateBasisPoints: null,
      }],
    }));
    if (intake.code !== "OK") throw new Error(`C1A_INTAKE_FAILED:${intake.code}:${intake.message}`);

    await sql`
      INSERT INTO public.scan_uploads (
        id, tenant_id, file_url, file_type, uploaded_by, uploaded_at,
        detected_type, detection_confidence, extracted_data, linked_order_id,
        linked_customer_id, ocr_provider, original_hash, original_storage_path,
        original_size_bytes, original_secured_at, field_confidence
      ) VALUES (
        ${scanId}, ${KREILE_TENANT_SLUG}, 'legacy://c1a/order-scan.pdf',
        'application/pdf', ${fixture.actorId}::uuid, ${uploadedAt}::timestamptz,
        'Lieferschein', 0.91, ${sql.json({ documentType: "Lieferschein" })},
        ${intake.receipt.orderId}, ${fixture.customerId}, 'legacy-ocr',
        ${"a".repeat(64)}, 'legacy/private/c1a-order-scan.pdf', 321,
        ${uploadedAt}::timestamptz, ${sql.json({ documentType: 0.91 })}
      )
    `;

    const { getLiveOrderCardAction } = await import("@/app/actions/orders.actions");
    const card = await withSession(fixture, () => getLiveOrderCardAction({
      orderId: intake.receipt.orderId,
    }));
    expect(card.code).toBe("OK");
    if (card.code === "OK") {
      expect(card.data.evidence).toContainEqual(expect.objectContaining({
        evidenceKey: `legacy-scan-upload:${scanId}`,
        source: "LEGACY_SCAN_UPLOAD",
        original: expect.objectContaining({ state: "LEGACY_RECORDED" }),
      }));
    }

    const [row] = await sql<{
      id: string;
      linked_order_id: string;
      original_storage_path: string;
      original_hash: string;
      original_size_bytes: string;
    }[]>`
      SELECT id, linked_order_id, original_storage_path, original_hash,
        original_size_bytes::text
      FROM public.scan_uploads WHERE id = ${scanId}
    `;
    expect(row).toEqual({
      id: scanId,
      linked_order_id: intake.receipt.orderId,
      original_storage_path: "legacy/private/c1a-order-scan.pdf",
      original_hash: "a".repeat(64),
      original_size_bytes: "321",
    });
  }, 30_000);

  it("C1a.7 invokes listOutlookInboxAction and returns only the mail assigned to the requested order", async () => {
    const fixture = await createFixture("linked-order-mail");
    await sql`
      INSERT INTO public.app_user_rights (tenant_id, user_id, bereich, granted_by)
      VALUES (${KREILE_TENANT_SLUG}, ${fixture.actorId}::uuid, 'mails', ${fixture.actorId}::uuid)
      ON CONFLICT (tenant_id, user_id, bereich) DO NOTHING
    `;
    const { createOrderIntakeAction } = await import("@/app/actions/eingang.actions");
    const createOrder = (label: string) => withSession(fixture, () => createOrderIntakeAction({ geprueft: true,
      clientEventId: randomUUID(),
      customer: { mode: "EXISTING" as const, customerId: fixture.customerId },
      dueDate: "2026-12-20",
      termStatus: "bestaetigt" as const,
      intakeSource: "persoenlich" as const,
      handoverMode: "pickup" as const,
      paymentMode: "vorkasse" as const,
      note: `C1a Mail ${label}`,
      items: [{
        catalogServiceId: null,
        name: `C1a Mailteil ${label}`,
        quantity: 1,
        material: "Stahl",
        surfaceRequested: "Vernickeln",
        executionRequested: "offen",
        unit: null,
        unitPriceCents: null,
        vatRateBasisPoints: null,
      }],
    }));
    const requestedOrder = await createOrder("angefordert");
    const foreignOrder = await createOrder("fremd");
    if (requestedOrder.code !== "OK" || foreignOrder.code !== "OK") {
      throw new Error("C1A_MAIL_ORDER_INTAKE_FAILED");
    }
    const requestedThreadId = randomUUID();
    const foreignThreadId = randomUUID();
    await sql`
      INSERT INTO public.communication_threads (
        id, tenant_id, customer_id, order_id, source, subject, status,
        priority, category, created_by
      ) VALUES
        (${requestedThreadId}::uuid, ${KREILE_TENANT_SLUG}, ${fixture.customerId},
         ${requestedOrder.receipt.orderId}, 'MS_GRAPH_IN:graph-requested',
         'Anfrage zum Auftrag', 'received', 'normal', 'email', ${fixture.actorId}::uuid),
        (${foreignThreadId}::uuid, ${KREILE_TENANT_SLUG}, ${fixture.customerId},
         ${foreignOrder.receipt.orderId}, 'MS_GRAPH_IN:graph-foreign-bounce',
         'Unzustellbar fremder Auftrag', 'received', 'normal', 'email', ${fixture.actorId}::uuid)
    `;
    await sql`
      INSERT INTO public.communication_messages (
        id, tenant_id, thread_id, direction, channel, body, summary, created_by
      ) VALUES
        (${randomUUID()}::uuid, ${KREILE_TENANT_SLUG}, ${requestedThreadId}::uuid,
         'incoming', 'email', 'Bitte Auftrag prüfen.', 'Kunde A <kunde-a@example.test>', ${fixture.actorId}::uuid),
        (${randomUUID()}::uuid, ${KREILE_TENANT_SLUG}, ${foreignThreadId}::uuid,
         'incoming', 'email', 'Fremder Rückläufer.', 'Outlook <mailer@example.test>', ${fixture.actorId}::uuid)
    `;

    const { listOutlookInboxAction } = await import("@/app/actions/communications.actions");
    const result = await withSession(fixture, () => listOutlookInboxAction({
      targetType: "ORDER",
      targetId: requestedOrder.receipt.orderId,
    }));
    expect(result).toEqual({
      code: "OK",
      data: [expect.objectContaining({
        id: "graph-requested",
        subject: "Anfrage zum Auftrag",
        body: "Bitte Auftrag prüfen.",
        senderName: "Kunde A",
        senderAddress: "kunde-a@example.test",
        hasAttachments: null,
      })],
    });

    const rows = await sql<{ id: string; order_id: string; source: string }[]>`
      SELECT id::text, order_id, source FROM public.communication_threads
      WHERE id IN (${requestedThreadId}::uuid, ${foreignThreadId}::uuid)
      ORDER BY id
    `;
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({
      id: requestedThreadId,
      order_id: requestedOrder.receipt.orderId,
      source: "MS_GRAPH_IN:graph-requested",
    });
    expect(rows).toContainEqual({
      id: foreignThreadId,
      order_id: foreignOrder.receipt.orderId,
      source: "MS_GRAPH_IN:graph-foreign-bounce",
    });
  }, 30_000);

  it("H18.8 saves Der-Tag preferences through the UI action with DB, event and dashboard readback", async () => {
    const fixture = await createFixture("today-preferences");
    const layout = [
      { field: "action" as const, column: "left" as const, order: 0 },
      { field: "today" as const, column: "right" as const, order: 1 },
      { field: "money" as const, column: "right" as const, order: 2 },
    ];
    const { saveTodayPreferencesAction } = await import("@/app/actions/today.actions");
    await expect(withSession(fixture, () => saveTodayPreferencesAction(layout))).resolves.toMatchObject({ code: "OK" });
    const [row] = await sql<{ layout: unknown; event_type: string; actor_id: string }[]>`
      SELECT preference.layout, event.event_type, event.payload->>'actorId' AS actor_id
      FROM private.today_preferences preference
      JOIN public.ui_events event ON event.tenant_id=preference.tenant_id
        AND event.event_type='today_preferences_saved'
        AND event.payload->>'actorId'=preference.actor_id::text
      WHERE preference.tenant_id=${KREILE_TENANT_SLUG} AND preference.actor_id=${fixture.actorId}::uuid
    `;
    expect(row).toEqual({ layout, event_type: "today_preferences_saved", actor_id: fixture.actorId });
    const dashboard = await withSession(fixture, async () => {
      const { resolveAuthorization } = await import("@/lib/server/authorization");
      const authorization = await resolveAuthorization();
      if (!authorization.ok) throw new Error(`H18_TODAY_PREFERENCES_AUTH_FAILED:${authorization.reason}`);
      const { readTodayDashboard } = await import("@/lib/server/todayDashboard");
      return readTodayDashboard(authorization.data,async()=>{const{getComplaints}=await import('@/app/actions/complaints.actions');return getComplaints();},async()=>{const{getQuoteFollowupsForTodayAction}=await import('@/app/actions/quotes.actions');return getQuoteFollowupsForTodayAction();}, readBetriebsruheInTransaction);
    });
    expect(dashboard.layout).toEqual(layout);
  }, 30_000);

  it('FZ-11 liest die gespeicherte Reihenfolge und filtert Geld ohne Zahlungsrecht', async () => {
    const fixture = await createFixture('TEST-kacheln-anordnen');
    await sql`INSERT INTO public.app_user_rights (tenant_id, user_id, bereich, granted_by)
      VALUES (${KREILE_TENANT_SLUG}, ${fixture.actorId}::uuid, 'mails', ${fixture.actorId}::uuid)`;
    const layout = [
      { field: 'action', column: 'left', order: 0 }, { field: 'today', column: 'right', order: 1 },
      { field: 'money', column: 'left', order: 2 }, { field: 'assign', column: 'right', order: 3 },
    ] as const;
    const { saveTodayPreferencesAction } = await import('@/app/actions/today.actions');
    await expect(withSession(fixture, () => saveTodayPreferencesAction([...layout]))).resolves.toMatchObject({ code: 'OK' });
    const lese = () => withSession(fixture, async () => {
      const { resolveAuthorization } = await import('@/lib/server/authorization');
      const auth = await resolveAuthorization();
      if (!auth.ok) throw new Error('TEST Anmeldung fehlt');
      const { readTodayDashboard } = await import('@/lib/server/todayDashboard');
      const { getComplaints } = await import('@/app/actions/complaints.actions');
      const { getQuoteFollowupsForTodayAction } = await import('@/app/actions/quotes.actions');
      return (await readTodayDashboard(auth.data, getComplaints, getQuoteFollowupsForTodayAction, readBetriebsruheInTransaction)).layout.map(item => item.field);
    });
    await expect(lese()).resolves.toEqual(['action', 'today', 'money', 'assign']);
    await sql`DELETE FROM public.app_user_rights WHERE tenant_id = ${KREILE_TENANT_SLUG} AND user_id = ${fixture.actorId}::uuid AND bereich = 'zahlungen'`;
    await expect(lese()).resolves.toEqual(['action', 'today', 'assign']);
  }, 30_000);

  it("H18.8 saves a Der-Tag reminder through the UI action with DB, event and dashboard readback", async () => withReminderCalendar(async () => {
    const fixture = await createFixture("today-reminder");
    const dueDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Berlin",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
    const { createOrderIntakeAction } = await import("@/app/actions/eingang.actions");
    const intake = await withSession(fixture, () => createOrderIntakeAction({
      clientEventId: randomUUID(),
      customer: { mode: "EXISTING", customerId: fixture.customerId },
      dueDate: berlinCalendarDay(),
      geprueft: true,
      termStatus: "bestaetigt",
      intakeSource: "persoenlich",
      handoverMode: "pickup",
      paymentMode: "vorkasse",
      note: "H18 Der Tag Erinnerung",
      items: [{
        catalogServiceId: null,
        name: "H18 Erinnerungsteil",
        quantity: 1,
        material: "Stahl",
        surfaceRequested: "Verchromen",
        executionRequested: "offen",
        unit: null,
        unitPriceCents: null,
        vatRateBasisPoints: null,
      }],
    }));
    if (intake.code !== "OK") throw new Error(`H18_TODAY_REMINDER_INTAKE_FAILED:${intake.code}:${intake.message}`);
    const readDashboard = () => withSession(fixture, async () => {
      const { resolveAuthorization } = await import("@/lib/server/authorization");
      const authorization = await resolveAuthorization();
      if (!authorization.ok) throw new Error(`H18_TODAY_REMINDER_AUTH_FAILED:${authorization.reason}`);
      const { readTodayDashboard } = await import("@/lib/server/todayDashboard");
      return readTodayDashboard(authorization.data,async()=>{const{getComplaints}=await import('@/app/actions/complaints.actions');return getComplaints();},async()=>{const{getQuoteFollowupsForTodayAction}=await import('@/app/actions/quotes.actions');return getQuoteFollowupsForTodayAction();}, readBetriebsruheInTransaction);
    });
    const before = await readDashboard();
    const item = before.items.find((entry) => entry.orderId === intake.receipt.orderId);
    expect(item).toBeDefined();
    if (!item) throw new Error("H18_TODAY_REMINDER_ITEM_MISSING");

    const { saveTodayReminderAction } = await import("@/app/actions/today.actions");
    const saved = await withSession(fixture, () => saveTodayReminderAction({
      itemKey: item.key,
      mode: "tomorrow",
      dueDate,
    }));
    expect(saved.code).toBe("OK");
    if (saved.code !== "OK") throw new Error(`H18_TODAY_REMINDER_SAVE_FAILED:${saved.code}:${saved.message}`);
    const [row] = await sql<{ item_key: string; reminder_mode: string; event_type: string; actor_id: string }[]>`
      SELECT reminder.item_key, reminder.reminder_mode, event.event_type,
        event.payload->>'actorId' AS actor_id
      FROM private.today_reminders reminder
      JOIN public.ui_events event ON event.tenant_id=reminder.tenant_id
        AND event.event_type='today_reminder_saved'
        AND event.payload->>'actorId'=reminder.actor_id::text
        AND event.payload->>'itemKey'=reminder.item_key
      WHERE reminder.tenant_id=${KREILE_TENANT_SLUG}
        AND reminder.actor_id=${fixture.actorId}::uuid
        AND reminder.item_key=${item.key}
    `;
    expect(row).toEqual({
      item_key: item.key,
      reminder_mode: "tomorrow",
      event_type: "today_reminder_saved",
      actor_id: fixture.actorId,
    });
    const after = await readDashboard();
    expect(after.items).toContainEqual(expect.objectContaining({ key: item.key, snoozedUntil: saved.data.reminderUntil }));
  }), 30_000);
});

it('4c persists editable email_templates through the real settings action, event, replay and reread',async()=>{
 const fixture=await createFixture('TEST-mail-template'),id=randomUUID();
 await sql`INSERT INTO public.app_user_rights(tenant_id,user_id,bereich,granted_by) VALUES(${KREILE_TENANT_SLUG},${fixture.actorId}::uuid,'einstellungen',${fixture.actorId}::uuid)`;
 await sql`INSERT INTO public.email_templates(id,tenant_id,template_key,name,subject_template,body_html_template,body_text_template) VALUES(${id}::uuid,${KREILE_TENANT_SLUG},${'TEST-'+id+':reklamation_ergebnis'},'TEST Reklamation Ergebnis','TEST alt','TEST alt','TEST alt')`;
 const {readEmailTemplatesAction,saveEmailTemplateAction}=await import('@/app/actions/settings.actions');
 const read=await withSession(fixture,()=>readEmailTemplatesAction());
 expect(read.code).toBe('OK');if(read.code!=='OK')throw Error(read.message);
 const template=read.templates.find(row=>row.id===id);expect(template).toBeDefined();if(!template)throw Error('TEST_TEMPLATE_MISSING');
 const input={id,clientKey:randomUUID(),updatedAt:template.updatedAt,subject:'TEST {RK-Nummer}',body:'TEST {Kunde}: {Ergebnis} {Begründung} <sicher>'};
 const result=await withSession(fixture,()=>saveEmailTemplateAction(input));
 expect(result).toMatchObject({code:'OK',template:{id,subject:input.subject,body:input.body},replayed:false});
 const [row]=await sql`SELECT template.subject_template,template.body_text_template,template.body_html_template,event.payload,event.user_id::text FROM public.email_templates template JOIN public.events event ON event.tenant_id=template.tenant_id AND event.client_event_id=${input.clientKey}::uuid WHERE template.tenant_id=${KREILE_TENANT_SLUG} AND template.id=${id}::uuid`;
 expect(row).toMatchObject({subject_template:input.subject,body_text_template:input.body,user_id:fixture.actorId,payload:{templateId:id,before:{subject:'TEST alt'},after:{body:input.body}}});
 expect(row.body_html_template).toContain('&lt;sicher&gt;');
 expect(await withSession(fixture,()=>saveEmailTemplateAction(input))).toMatchObject({code:'OK',replayed:true});
 expect(await withSession(fixture,()=>saveEmailTemplateAction({...input,body:'TEST anderer Inhalt'}))).toMatchObject({code:'CONFLICT'});
 expect(await withSession(fixture,()=>readEmailTemplatesAction())).toMatchObject({code:'OK',templates:expect.arrayContaining([expect.objectContaining({id,body:input.body})])});
 const denied=await createFixture('TEST-mail-denied');
 expect(await withSession(denied,()=>saveEmailTemplateAction(input))).toMatchObject({code:'FORBIDDEN'});
});
