import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { expect } from "@playwright/test";
import postgres from "postgres";

const app = "http://127.0.0.1:3100";
const storage = "http://127.0.0.1:54321";
const protectedRoute = "/warendurchlauf/wareneingang";
const db = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const tenant = "galvanik-kreile";
const actorId = "00000000-f0be-4006-a000-000000000001";
const artifacts = process.env.BF006_BROWSER_ARTIFACTS;
const rawTrace = process.env.BF006_BROWSER_RAW_TRACE;
if (process.env.GITHUB_ACTIONS !== "true" || process.env.DATABASE_URL !== db || !artifacts || !rawTrace) {
  throw new Error("BF-006 isolated replay job required.");
}

const customerId = randomUUID();
const customerName = "TEST BF-006 Werkstatt GmbH";
const partName = "TEST Stahlbolzen";
const fileName = "TEST-bf006-original.png";
const note = "TEST BF-006: Stahlbolzen verzinken und zur Abholung bereitstellen.";
const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const dueDate = new Date(Date.now() + 42 * 86_400_000).toISOString().slice(0, 10);
const sql = postgres(db, { max: 1, connect_timeout: 5 });
const checks = [];
let browser, context, page, order, current;
const fileTransfer = { uiCodes: [], storageHttp: [] };

async function step(action, expected, run) {
  current = { action, expected };
  await run();
  checks.push(current);
}

try {
  await mkdir(artifacts, { recursive: true });
  await step("Isolierte BF-006-Testdaten prüfen", "Synthetischer Meister und lokaler scans-Bucket", async () => {
    await sql.begin(async tx => {
      const [fixture] = await tx`
        SELECT EXISTS (SELECT 1 FROM public.app_users WHERE id = ${actorId}::uuid
          AND tenant_id = ${tenant} AND role = 'meister' AND active
          AND email = 'f0-verify-writer@example.invalid') AS actor,
          EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'scans') AS bucket
      `;
      expect(fixture).toEqual({ actor: true, bucket: true });
      await tx`
        INSERT INTO public.app_user_rights (tenant_id, user_id, bereich, granted_by)
        SELECT ${tenant}, ${actorId}::uuid, area, ${actorId}::uuid
        FROM unnest(ARRAY['eingang','kunden','auftraege']) AS areas(area)
        ON CONFLICT (tenant_id, user_id, bereich) DO NOTHING
      `;
      await tx`
        INSERT INTO public.customers (id, tenant_id, customer_number, name, company_name, type,
          contact_person, first_name, last_name, email, phone, street, house_number, zip_code, city, country, payment_preference)
        VALUES (${customerId}, ${tenant}, 'TEST-BF006', ${customerName}, ${customerName}, 'business',
          'TEST Meister', 'TEST', 'Meister', 'bf006-kunde@example.invalid', '+49 69 000000', 'Teststraße', '1',
          '60311', 'Frankfurt', 'DE', 'bar')
      `;
      await tx`
        INSERT INTO public.catalog_services
          (tenant_id, name, surface, unit, net_price_cents, standard_lead_time_working_days)
        VALUES (${tenant}, ${partName}, 'verzinken', 'stueck', 1000, 5)
      `;
    });
  });

  await step("Browser öffnen", "Chromium am isolierten BF-006-App-Server", async () => {
    browser = await chromium.launch();
    context = await browser.newContext({
      baseURL: app, viewport: { width: 1440, height: 1000 }, serviceWorkers: "block", acceptDownloads: true,
    });
    await context.route("**/*", route =>
      [app, storage].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
    await context.tracing.start({ screenshots: false, snapshots: false, sources: false });
    page = await context.newPage();
    page.setDefaultTimeout(20_000);
  });
  const spec = name => page.locator(`[data-spec-id="${name}"]`);
  const captureNarrow = async (view, ready) => {
    const desktop = page.viewportSize();
    try {
      for (const size of [{ width: 375, height: 812 }, { width: 768, height: 600 }]) {
        await page.setViewportSize(size);
        await expect(ready).toBeVisible();
        await ready.scrollIntoViewIfNeeded();
        await expect(ready).toBeInViewport();
        await page.screenshot({ path: path.join(artifacts, `${view}-${size.width}.png`), animations: "disabled" });
      }
    } finally {
      await page.setViewportSize(desktop);
    }
  };
  const orderCard = () => page.getByRole("dialog", { name: `Auftragskarte ${order.order_number}`, exact: true });
  const openOriginal = () => orderCard().getByRole("region", { name: "Fotos und Dokumente", exact: true })
    .getByRole("listitem").filter({ hasText: fileName })
    .getByRole("button", { name: "Öffnen", exact: true });
  const createIntake = page.getByRole("button", { name: /Wareneingang anlegen/ });
  await step("Geschützte Route vor der Anmeldung aufrufen", "Weiterleitung auf /start und keine Eingangsaktion", async () => {
    await page.goto(protectedRoute);
    await expect(page).toHaveURL(url => url.origin === app && url.pathname === "/start");
    await expect(createIntake).toHaveCount(0);
  });
  await step("TEST-Meister anmelden", "PIN-Eingabe und angemeldete Startseite", async () => {
    await page.locator('button[title="F0 Verify Writer"]').click();
    // Existing synthetic BF-006 fixture. No login data is published in the trace.
    await page.locator('input[type="password"]').fill("4711");
    await page.waitForURL(url => url.origin === app && url.pathname === "/");
    // Playwright's URL filter hides Secure cookies on the HTTP loopback IP.
    // Inspect the browser's stored cookie, scoped to this test server.
    const hostname = new URL(app).hostname;
    await expect.poll(async () => (await context.cookies()).some(cookie =>
      cookie.name === "kreile_app_session" && cookie.domain === hostname && cookie.httpOnly && cookie.secure,
    )).toBe(true);
  });
  await step("Geschützte Route nach der Anmeldung öffnen", "HTTP 200 und sichtbare Eingangsaktion ohne erneuten Login", async () => {
    const response = await page.goto(protectedRoute);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(url => url.origin === app && url.pathname === protectedRoute);
    await expect(createIntake).toBeVisible();
  });
  await step("Wareneingang anlegen", "Eingangsdialog mit Notizfeld", async () => {
    await createIntake.click();
    await expect(spec("rein.notiz")).toBeVisible();
  });
  await step("Auftrag ohne Vorlage erfassen", "Vorhandenes Formular mit Kundensuche", async () => {
    await page.locator("summary").filter({ hasText: /^Ohne Vorlage$/ }).click();
    await spec("rein.auftrag-erfassen").click();
    await expect(spec("eingang.kundensuche")).toBeVisible();
  });
  await step("TEST-Kunde wählen", "Kundentreffer wird in den Auftrag übernommen", async () => {
    await spec("eingang.kundensuche").fill(customerName);
    await spec("eingang.kundensuche.treffer").filter({ hasText: customerName }).click();
    await expect(spec("eingang.kundenzeile")).toContainText(customerName);
  });
  await step("TEST-Artikel und Auftragsangaben erfassen", "Ein Stahlbolzen, verzinken, Abholung und bestätigter Termin", async () => {
    await expect(page.locator(`#kr-service-catalog option[value="${partName}"]`)).toHaveCount(1);
    await spec("eingang.bezeichnung").fill(partName);
    await spec("eingang.menge").fill("1");
    await spec("eingang.einheit").selectOption("stueck");
    await spec("eingang.oberflaeche").selectOption("verzinken");
    await spec("eingang.material").fill("Stahl");
    await spec("eingang.eingangsart").selectOption("persoenlich");
    await spec("eingang.uebergabe").getByRole("button", { name: "Abholung", exact: true }).click();
    await spec("eingang.liefertermin").fill(dueDate);
    await spec("eingang.terminstatus").getByRole("button", { name: "bestätigt", exact: true }).click();
    await spec("eingang.geprueft").check();
  });
  await step("Notiz erfassen", "Notiz im vorhandenen Buchungsformular lesbar", async () => {
    await spec("eingang.erfassen-text").fill(note);
    await expect(spec("eingang.erfassen-text")).toHaveValue(note);
  });
  await step("Bilddatei auswählen und übernehmen", "Unveränderte Bilddatei als bestätigtes Original im Buchungsformular", async () => {
    page.on("response", response => {
      const url = new URL(response.url());
      if (url.origin === storage && url.pathname.startsWith("/storage/v1/object/upload/sign/")) {
        fileTransfer.storageHttp.push(response.status());
      }
    });
    await page.evaluate(() => {
      // Retain only the machine codes seen in alerts while the file action runs.
      globalThis.bf006IntakeCodes = new Set();
      new MutationObserver(() => {
        for (const alert of document.querySelectorAll('[role="alert"]')) {
          for (const code of alert.textContent.match(/\bINTAKE_[A-Z0-9_]+\b/g) ?? [])
            globalThis.bf006IntakeCodes.add(code);
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await spec("eingang.datei").click();
    const chooser = page.waitForEvent("filechooser");
    await spec("rein.datei").click();
    await (await chooser).setFiles({ name: fileName, mimeType: "image/png", buffer: image });
    await spec("rein.als-dokument").or(spec("rein.uebernehmen")).click();
    await expect(spec("eingang.dokument").getByRole("button", { name: `${fileName} · Original öffnen` })).toBeVisible();
  });
  await step("Eingang vor der Buchung prüfen", "Notiz und Original vor dem Buchen sichtbar", async () => {
    await expect(spec("eingang.erfassen-text")).toHaveValue(note);
    await page.screenshot({ path: path.join(artifacts, "01-eingang-vor-buchung.png") });
    await captureNarrow("01-eingang-vor-buchung", spec("eingang.buchen"));
  });
  await step("Wareneingang buchen", "Genau ein neuer Auftrag für den TEST-Kunden", async () => {
    await page.getByRole("button", { name: "Wareneingang buchen", exact: true }).click();
    await expect(spec("eingang.buchen")).toBeHidden({ timeout: 30_000 });
    const orders = await sql`
      SELECT id, order_number FROM public.orders WHERE tenant_id = ${tenant} AND customer_id = ${customerId}
    `;
    expect(orders).toHaveLength(1);
    [order] = orders;
    const [saved] = await sql`
      SELECT EXISTS (SELECT 1 FROM public.intake_item
        WHERE tenant_id = ${tenant} AND vorgang_art = 'auftrag' AND vorgang_id = ${order.id}
          AND text = ${note}) AS note
    `;
    expect(saved.note).toBe(true);
  });
  const orderInQueue = () => page.locator(`button[data-order-id="${order.id}"]`);
  await step("Denselben Auftrag in der Werkstatt öffnen", "Die Auftragsnummer aus der Buchung erscheint auf der Auftragskarte", async () => {
    await page.goto("/warendurchlauf/wareneingang");
    await expect(orderInQueue()).toContainText(order.order_number);
    await orderInQueue().click();
    await expect(orderCard()).toBeVisible();
  });
  await step("In Galvanik übergeben", "Oberfläche bestätigt die Übergabe und dieselbe Auftrags-ID ist in Galvanik gespeichert", async () => {
    const handoff = orderCard().locator(".kr-naechste")
      .filter({ has: page.getByText("Übergabe an die Galvanik", { exact: true }) })
      .getByRole("button", { name: "In Galvanik", exact: true });
    await handoff.click();
    await expect(page.getByText("Übergabe an die Galvanik bestätigt.", { exact: true }).last())
      .toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => {
      const [row] = await sql`SELECT station FROM public.orders WHERE tenant_id = ${tenant} AND id = ${order.id}`;
      return row?.station;
    }).toBe("galvanik");
  });
  await step("Werkstatt neu laden und Auftrag öffnen", "Dieselbe Auftrags-ID erscheint nach Reload in Galvanik", async () => {
    await page.goto("/warendurchlauf/galvanik");
    await page.reload();
    const galvanikOrder = page.getByTestId("galvanik-galvanik-orders").locator(`button[data-order-id="${order.id}"]`);
    await expect(galvanikOrder).toContainText(order.order_number);
    await galvanikOrder.click();
    await expect(orderCard()).toBeVisible();
    await page.screenshot({ path: path.join(artifacts, "02-werkstatt-nach-neuladen.png") });
    await captureNarrow("02-werkstatt-nach-neuladen", orderCard());
  });
  await step("Eingangsoriginal am selben Auftrag finden", "Fotos & Dokumente zeigt die gebuchte Datei mit Schaltfläche Öffnen", async () => {
    await expect(openOriginal()).toBeEnabled();
  });
  await step("Eingangsoriginal öffnen und heruntergeladene Datei prüfen", "Download vom privaten TEST-Speicher mit Originalname und identischen PNG-Bytes", async () => {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 20_000 }),
      openOriginal().click(),
    ]);
    const source = new URL(download.url());
    expect(source.origin === storage && source.pathname.startsWith("/storage/v1/object/sign/scans/")).toBe(true);
    expect(download.suggestedFilename()).toBe(fileName);
    expect(await download.failure()).toBeNull();
    expect((await readFile(await download.path())).equals(image)).toBe(true);
  });
  const proof = { result: "PASS", orderId: order.id, orderNumber: order.order_number, station: "galvanik", fileName, checks };
  await writeFile(path.join(artifacts, "beleg.json"), JSON.stringify(proof, null, 2) + "\n");
  console.log("BF006_EINGANG_WERKSTATT=PASS");
} catch (error) {
  const actual = error.name === "TimeoutError" || error.matcherResult
    ? "Erwarteter Browser- oder Datenbankzustand wurde nicht erreicht."
    : "Aktion oder technische Prüfung fehlgeschlagen.";
  if (page && current?.action === "Bilddatei auswählen und übernehmen") {
    fileTransfer.uiCodes = await page.evaluate(() => [...(globalThis.bf006IntakeCodes ?? [])]).catch(() => []);
    const [state] = await sql`
      SELECT count(*)::int AS prepared,
        count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM public.intake_event event WHERE event.tenant_id = file.tenant_id
            AND event.item_id = file.item_id AND event.art = 'original_gespeichert' AND event.befehl_id = file.id
        ))::int AS secured
      FROM public.intake_file file
      WHERE file.tenant_id = ${tenant} AND file.dateiname = ${fileName} AND file.aufgenommen_von = ${actorId}::uuid
    `.catch(() => []);
    fileTransfer.state = state ?? null;
  }
  const failure = { result: "FAIL", firstFailure: current, actual, orderId: order?.id ?? null, fileTransfer, checks };
  await writeFile(path.join(artifacts, "beleg.json"), JSON.stringify(failure, null, 2) + "\n");
  console.error(`BF006_EINGANG_WERKSTATT=FAIL | ${current?.action} | Soll: ${current?.expected} | Ist: ${actual}`);
  if (context) await context.tracing.stop({ path: rawTrace });
  process.exitCode = 1;
} finally {
  await browser?.close();
  await sql.end({ timeout: 2 });
}
