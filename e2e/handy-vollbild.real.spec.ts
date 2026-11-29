import { expect, test, type Locator, type Page } from "@playwright/test";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { ROLE_ACCESS_AREA_TEMPLATES } from "../src/lib/auth/authorizationContract";
import { sessionLayoutDevice } from "../src/lib/auth/sessionInactivity";
import { PIN_LOGIN_COPY } from "../src/ui/allgemeinCopy";
import newsMain from "../src/content/was-ist-neu.json";
import newsBau2 from "../src/content/was-ist-neu-bau2.json";

const origin = process.env.A3_TEST_ORIGIN ?? "https://localhost:3443";
const tenant = "galvanik-kreile";
const testPin = "4097";
const longTestName = "TESTPersonenname";
const fixtures = Array.from({ length: 13 }, (_, index) => ({
  id: randomUUID(), name: index === 12 ? longTestName : `TEST-HY4-${String(index + 1).padStart(2, "0")}`,
}));
let database: ReturnType<typeof postgres> | undefined;

test.use({ baseURL: origin, ignoreHTTPSErrors: true });
test.skip(!process.env.A3_TEST_ORIGIN, "Isolierter V5-Browserweg erforderlich");

test.beforeAll(async () => {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl || ![origin, databaseUrl].every(value => ["localhost", "127.0.0.1"].includes(new URL(value).hostname))) {
    throw new Error("HY4 benötigt die isolierte Loopback-Umgebung");
  }
  const sql = database = postgres(databaseUrl, { max: 1, prepare: false });
  const pinHash = await bcrypt.hash(testPin, 12);
  await sql`INSERT INTO public.app_users ${sql(fixtures.map(({ id, name }) => ({
    id, tenant_id: tenant, email: `${id}@local.test`, full_name: name,
    bezeichnung: "TEST HY-4", role: "meister", pin_hash: pinHash, active: true,
  })))}`;
  const id = fixtures[0].id;
  await sql`INSERT INTO public.app_user_rights (tenant_id, user_id, bereich, granted_by)
    SELECT ${tenant}, ${id}::uuid, area, ${id}::uuid
    FROM unnest(${sql.array([...ROLE_ACCESS_AREA_TEMPLATES.meister])}::text[]) area`;
});

test.afterAll(async () => {
  if (!database) return;
  try {
    await database`UPDATE public.app_users SET active = false
      WHERE tenant_id = ${tenant} AND id = ANY(${database.array(fixtures.map(row => row.id))}::uuid[])`;
  } finally {
    await database.end();
  }
});

function geometry(locator: Locator) {
  return locator.evaluate(element => {
    const { top, left, width, height } = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    return {
      edge: Math.max(Math.abs(left), Math.abs(top), Math.abs(width - viewportWidth), Math.abs(height - viewportHeight)),
      width, viewportWidth, radius: parseFloat(style.borderTopLeftRadius), shadow: style.boxShadow,
      overflow: element.scrollHeight - element.clientHeight,
      pageOverflow: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    };
  });
}

async function assertFullScreen(locator: Locator) {
  await expect(locator).toBeVisible();
  await expect.poll(async () => (await geometry(locator)).edge).toBeLessThanOrEqual(1);
}

async function assertStartFits(start: Locator, control: Locator) {
  await assertFullScreen(start);
  const layout = await geometry(start);
  expect(layout).toMatchObject({ radius: 0, shadow: "none" });
  expect(Math.max(layout.overflow, layout.pageOverflow)).toBeLessThanOrEqual(0);
  await expect(control).toBeInViewport({ ratio: 1 });
}

async function assertSheetFits(dialog: Locator) {
  await assertFullScreen(dialog);
  await expect.poll(() => dialog.evaluate(element => {
    const style = getComputedStyle(element);
    const sample = document.createElement("canvas");
    sample.width = sample.height = 1;
    const pixel = sample.getContext("2d");
    if (!pixel) throw new Error("TEST_BLATTFARBE_FEHLT");
    pixel.fillStyle = style.backgroundColor;
    pixel.fillRect(0, 0, 1, 1);
    return {
      opaque: style.opacity === "1" && pixel.getImageData(0, 0, 1, 1).data[3] / 255 >= 0.98,
      settled: element.getAnimations().every(animation => animation.playState === "finished"),
    };
  })).toEqual({ opaque: true, settled: true });
  const close = dialog.locator("header").getByRole("button", { name: "Schließen", exact: true });
  await expect(close).toBeInViewport({ ratio: 1 });
  const left = await close.evaluate(button => button.getBoundingClientRect().left);
  expect(left).toBeGreaterThan((await geometry(dialog)).width / 2);
}

async function assertLowerSheetsCovered(dialog: Locator) {
  expect(await dialog.evaluate(sheet => Array.from(document.querySelectorAll("dialog[open]")).every(below => {
    if (below === sheet || below.hasAttribute("inert") || below.getClientRects().length === 0) return true;
    const { top, left, right, bottom } = below.getBoundingClientRect();
    const x = (Math.max(0, left) + Math.min(window.innerWidth, right)) / 2;
    const y = (Math.max(0, top) + Math.min(window.innerHeight, bottom)) / 2;
    return sheet.contains(document.elementFromPoint(x, y));
  }))).toBe(true);
}

async function capture(page: Page, name: string) {
  const viewport = page.viewportSize();
  if (!viewport || !process.env.A3_EVIDENCE_OUTPUT_DIR) return;
  const directory = process.env.A3_EVIDENCE_OUTPUT_DIR;
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: path.join(directory, `hy4-${viewport.width}x${viewport.height}-${name}.png`) });
}

async function showDesktopPerson(picker: Locator, name: string) {
  const person = picker.getByRole("button", { name, exact: true });
  for (let index = 0; index < fixtures.length && !(await person.isVisible()); index++) {
    await picker.locator('button[tabindex="0"]').press("ArrowRight");
  }
  await expect(person).toBeVisible();
}

async function openNews(page: Page, mobile: boolean) {
  if (mobile) await page.getByRole("button", { name: "Mehr", exact: true }).click();
  const surface = mobile ? page.getByRole("dialog", { name: "Mehr", exact: true }) : page;
  await surface.getByRole("button", { name: /^Was ist neu/ }).click();
  const sheet = page.getByRole("dialog", { name: "Was ist neu", exact: true });
  await expect(sheet).toBeVisible();
  return sheet;
}

async function captureEmptyNews(page: Page) {
  const latest = Math.max(...[...newsMain, ...newsBau2].map(item => Date.parse(item.datum)));
  await page.clock.setFixedTime(latest + 8 * 86_400_000);
  await page.addInitScript(() => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key.startsWith("kreile:was-ist-neu:")) throw new DOMException("TEST storage blocked", "SecurityError");
      return read.call(this, key);
    };
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  const sheet = await openNews(page, true);
  await expect(sheet.getByText("In den letzten sieben Tagen gibt es keine neuen Einträge.")).toBeVisible();
  await capture(page, "neuigkeiten-leer");
}

const viewports = [
  [390, 844, true], [360, 740, true], [844, 390, true],
  [768, 1024, false], [1024, 768, false], [1440, 900, false], [1440, 600, false],
] as const;

for (const [width, height, mobile] of viewports) {
  test(`Start und Blätter bei ${width} × ${height}`, async ({ browser }) => {
    test.setTimeout(75_000);
    const context = await browser.newContext({ baseURL: origin, ignoreHTTPSErrors: true,
      viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
      reducedMotion: width === 390 ? "no-preference" : "reduce" });
    try {
      const page = await context.newPage();
      await page.goto("/start", { waitUntil: "domcontentloaded" });
      const start = page.locator('[aria-labelledby="login-title"]');
      const choose = page.getByRole("button", { name: PIN_LOGIN_COPY.personWaehlen, exact: true });
      const picker = mobile
        ? page.getByRole("dialog", { name: PIN_LOGIN_COPY.personenblatt })
        : page.getByRole("group", { name: PIN_LOGIN_COPY.personenleiste });
      if (mobile) {
        await assertStartFits(start, choose);
        const controlHeight = await choose.evaluate(button => button.getBoundingClientRect().height);
        test.info().annotations.push({ type: "Hauptknopf CSS-Pixel", description: String(controlHeight) });
      } else {
        await expect(picker).toBeVisible();
        const layout = await geometry(start);
        expect(layout.width).toBeLessThan(layout.viewportWidth);
        expect(layout.radius).toBeGreaterThan(0);
      }
      await capture(page, "start");
      if (mobile) {
        await choose.click();
        await assertSheetFits(picker);
        const longName = picker.getByRole("button", { name: longTestName, exact: true });
        if (width === 360) {
          const before = await longName.evaluate(node => node.getBoundingClientRect().top);
          await longName.scrollIntoViewIfNeeded();
          expect(await longName.evaluate(node => node.getBoundingClientRect().top)).toBeLessThan(before);
          expect(await page.evaluate(() => window.scrollY)).toBe(0);
        } else await longName.scrollIntoViewIfNeeded();
        await expect(longName).toBeInViewport({ ratio: 1 });
      } else {
        await showDesktopPerson(picker, longTestName);
      }
      await capture(page, "personenwahl");
      if (!mobile) await showDesktopPerson(picker, fixtures[0].name);
      await picker.getByRole("button", { name: fixtures[0].name, exact: true }).click();
      const keypad = page.locator('[data-spec-id="login.anmelden"]');
      if (mobile) {
        await assertStartFits(start, keypad);
        for (const digit of "0123456789") await expect(keypad.getByRole("button", { name: digit, exact: true })).toBeInViewport({ ratio: 1 });
      }

      const home = page.waitForURL(url => url.pathname === "/", { waitUntil: "commit" });
      for (const digit of testPin) await keypad.getByRole("button", { name: digit, exact: true }).click();
      await home;
      expect((await context.cookies()).find(cookie => cookie.name === "kreile_app_session")?.httpOnly).toBe(true);
      const phoneShell = sessionLayoutDevice(width) === "handy";
      const sheet = await openNews(page, phoneShell);
      if (phoneShell) {
        await expect(sheet).toHaveAttribute("data-r53-form", "blatt");
        await assertSheetFits(sheet);
        await assertLowerSheetsCovered(sheet);
        await expect(sheet.getByRole("button", { name: "Schließen", exact: true })).toHaveCount(1);
      }
      await capture(page, "was-ist-neu");
      if (width === 390) await captureEmptyNews(page);
    } finally {
      await context.close();
    }
  });
}

test.describe("Startzustände auf der isolierten Datenbank", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("Leere Personenliste zeigt die E-Mail-Anmeldung", async ({ page }) => {
    const sql = database;
    if (!sql) throw new Error("HY4_TESTDATENBANK_FEHLT");
    const active = await sql<{ id: string; designation: string | null }[]>`
      SELECT id::text, bezeichnung AS designation FROM public.app_users WHERE tenant_id = ${tenant} AND active
    `;
    if (active.some(row => !row.designation?.startsWith("TEST "))) {
      throw new Error("Der leere Startzustand benötigt ausschließlich gekennzeichnete TEST-Logins.");
    }
    const ids = sql.array(active.map(row => row.id));
    await sql`UPDATE public.app_users SET active = false WHERE tenant_id = ${tenant} AND id = ANY(${ids}::uuid[])`;
    try {
      await page.goto("/start", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: PIN_LOGIN_COPY.personWaehlen, exact: true }).click();
      const picker = page.getByRole("dialog", { name: PIN_LOGIN_COPY.personenblatt });
      await expect(picker.getByText(PIN_LOGIN_COPY.wartungAusgeblendet(0))).toBeVisible();
      await expect(picker.getByRole("button", { name: PIN_LOGIN_COPY.mitEmail })).toBeEnabled();
      await capture(page, "startliste-leer");
    } finally {
      await sql`UPDATE public.app_users SET active = true WHERE tenant_id = ${tenant} AND id = ANY(${ids}::uuid[])`;
    }
  });

  test("Die Anmeldung meldet einen Ausfall ihres Datenlesers", async ({ page }) => {
    const sql = database;
    if (!sql) throw new Error("HY4_TESTDATENBANK_FEHLT");
    await sql.begin(async tx => {
      await tx`LOCK TABLE public.app_users IN ACCESS EXCLUSIVE MODE`;
      await Promise.all([
        page.goto("/start", { waitUntil: "domcontentloaded", timeout: 10_000 }),
        expect.poll(async () => {
          await tx`SELECT pg_stat_clear_snapshot()`;
          const blockedReads = await tx<{ canceled: boolean }[]>`
            SELECT pg_cancel_backend(pid) AS canceled FROM pg_stat_activity
             WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))
               AND query ILIKE 'select %'
               AND query LIKE '%"app_users"%' AND query LIKE '%"active"%'
          `;
          return blockedReads.some(row => row.canceled);
        }, { timeout: 7500 }).toBe(true),
      ]);
    });
    await expect(page.getByText(PIN_LOGIN_COPY.nichtVerfuegbar)).toBeVisible();
    await capture(page, "anmeldung-nicht-erreichbar");
  });
});
