import { expect, test, type Locator, type Page } from "@playwright/test";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { ROLE_ACCESS_AREA_TEMPLATES } from "../src/lib/auth/authorizationContract";
import { PIN_LOGIN_COPY } from "../src/ui/allgemeinCopy";

const origin = process.env.A3_TEST_ORIGIN ?? "https://localhost:3443";
const tenant = "galvanik-kreile";
const testPin = "4097";
const fixtures = Array.from({ length: 13 }, (_, index) => ({
  id: randomUUID(), name: `TEST-HY4-${String(index + 1).padStart(2, "0")}`,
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
  if (page.viewportSize()?.width !== 390 || !process.env.A3_EVIDENCE_OUTPUT_DIR) return;
  const directory = process.env.A3_EVIDENCE_OUTPUT_DIR;
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: path.join(directory, `hy4-${name}.png`) });
}

for (const [width, height, mobile] of [[390, 844, true], [360, 740, true], [844, 390, true], [1024, 768, false]] as const) {
  test(`Start und Blätter bei ${width} × ${height}`, async ({ browser }) => {
    test.setTimeout(75_000);
    const context = await browser.newContext({ baseURL: origin, ignoreHTTPSErrors: true,
      viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
      reducedMotion: width === 390 ? "no-preference" : "reduce" });
    try {
      const page = await context.newPage();
      await page.goto("/start", { waitUntil: "domcontentloaded" });
      const start = page.locator('[aria-labelledby="login-title"]');
      if (!mobile) {
        await expect(page.getByRole("group", { name: PIN_LOGIN_COPY.personenleiste })).toBeVisible();
        const layout = await geometry(start);
        expect(layout.width).toBeLessThan(layout.viewportWidth);
        expect(layout.radius).toBeGreaterThan(0);
        return;
      }

      const choose = page.getByRole("button", { name: PIN_LOGIN_COPY.personWaehlen, exact: true });
      await assertStartFits(start, choose);
      await capture(page, "start");
      await choose.click();
      const picker = page.getByRole("dialog", { name: PIN_LOGIN_COPY.personenblatt });
      await assertSheetFits(picker);
      await capture(page, "personenwahl");
      if (width === 360) {
        const last = picker.getByRole("button", { name: fixtures[12].name, exact: true });
        const before = await last.evaluate(node => node.getBoundingClientRect().top);
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport({ ratio: 1 });
        expect(await last.evaluate(node => node.getBoundingClientRect().top)).toBeLessThan(before);
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
      }
      await picker.getByRole("button", { name: fixtures[0].name, exact: true }).click();
      const keypad = page.locator('[data-spec-id="login.anmelden"]');
      await assertStartFits(start, keypad);
      for (const digit of "0123456789") await expect(keypad.getByRole("button", { name: digit, exact: true })).toBeInViewport({ ratio: 1 });
      if (width === 844) return;

      const home = page.waitForURL(url => url.pathname === "/", { waitUntil: "commit" });
      for (const digit of testPin) await keypad.getByRole("button", { name: digit, exact: true }).click();
      await home;
      expect((await context.cookies()).find(cookie => cookie.name === "kreile_app_session")?.httpOnly).toBe(true);
      await page.getByRole("button", { name: "Mehr", exact: true }).click();
      const menu = page.getByRole("dialog", { name: "Mehr", exact: true });
      await menu.getByRole("button", { name: /^Was ist neu/ }).click();
      const sheet = page.getByRole("dialog", { name: "Was ist neu", exact: true });
      await expect(sheet).toHaveAttribute("data-r53-form", "blatt");
      await assertSheetFits(sheet);
      await assertLowerSheetsCovered(sheet);
      await capture(page, "was-ist-neu");
    } finally {
      await context.close();
    }
  });
}
