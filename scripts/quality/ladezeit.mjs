import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const preparedDay = '[data-testid="rolf-v11-home"][data-spec-id="tag"]';
const orderSearch = 'Auftrag, Kunde, Teil oder Oberfläche';
const timeout = 30_000;

function startOrigin(value, approvedPreview) {
  const target = new URL(value ?? '');
  const local = ['localhost', '127.0.0.1'].includes(target.hostname);
  if (target.origin !== value?.replace(/\/$/, '') || target.username || target.password ||
      !['http:', 'https:'].includes(target.protocol) ||
      !local && (target.protocol !== 'https:' || target.origin !== approvedPreview)) {
    throw new Error('LADEZEIT_TEST_ORIGIN_REQUIRED');
  }
  return { origin: target.origin, local };
}

function median(values) {
  return values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

async function measure(browser, { origin, local, person, pin }) {
  const context = await browser.newContext({ baseURL: origin, ignoreHTTPSErrors: local,
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    const start = await page.goto('/start', { waitUntil: 'domcontentloaded' });
    if (!start?.ok() || start.url() !== `${origin}/start`) throw new Error('LADEZEIT_START_UNAVAILABLE');
    const startBytes = (await start.body()).byteLength;
    await page.getByRole('button', { name: 'Wer bist du? Person wählen', exact: true }).click();
    await page.getByRole('dialog', { name: 'Wer meldet sich an?' }).getByRole('button', { name: person, exact: true }).click();

    const keys = page.locator('[data-spec-id="login.anmelden"]');
    for (const digit of pin.slice(0, -1)) await keys.getByRole('button', { name: digit, exact: true }).click();
    const finalDigit = keys.getByRole('button', { name: pin.at(-1), exact: true });
    await finalDigit.evaluate(button => button.addEventListener('click', () => {
      sessionStorage.setItem('TEST-OW9-pin-at', String(performance.timeOrigin + performance.now()));
    }, { capture: true, once: true }));

    const login = page.waitForResponse(response => {
      const request = response.request();
      return response.url() === `${origin}/start` && request.method() === 'POST' && Boolean(request.headers()['next-action']);
    }).then(async response => {
      if (!response.ok() || await response.finished()) throw new Error('LADEZEIT_PIN_UNAVAILABLE');
      const { startTime, responseEnd } = response.request().timing();
      if (responseEnd < 0) throw new Error('LADEZEIT_PIN_TIMING_MISSING');
      return startTime + responseEnd;
    });
    const navigation = page.waitForResponse(response => response.url() === `${origin}/` && response.request().isNavigationRequest());
    const [loginAt, home] = await Promise.all([login, navigation, finalDigit.click()]);
    if (!home.ok()) throw new Error('LADEZEIT_DAY_UNAVAILABLE');
    await page.locator(preparedDay).waitFor();
    const firstView = await page.evaluate(() => {
      const pinAt = Number(sessionStorage.getItem('TEST-OW9-pin-at'));
      sessionStorage.removeItem('TEST-OW9-pin-at');
      return { pinAt, visibleAt: performance.timeOrigin + performance.now() };
    });
    if (await home.finished()) throw new Error('LADEZEIT_DAY_UNAVAILABLE');
    const timing = await page.evaluate(() => {
      const entry = performance.getEntriesByType('navigation')[0];
      return { origin: performance.timeOrigin, requestStart: entry?.requestStart,
        responseStart: entry?.responseStart, responseEnd: entry?.responseEnd };
    });
    if (!firstView.pinAt || !timing.responseStart || !timing.responseEnd) throw new Error('LADEZEIT_NAVIGATION_TIMING_MISSING');

    await page.getByRole('button', { name: 'Mehr', exact: true }).click();
    const orders = page.getByRole('dialog', { name: 'Mehr' }).locator('a[data-spec-id="navigation.auftraege"][href="/orders"]');
    await orders.evaluate(link => {
      const stamp = () => sessionStorage.setItem('TEST-OW9-orders-at', String(performance.timeOrigin + performance.now()));
      link.addEventListener('click', stamp, { capture: true, once: true });
    });
    await orders.click();
    await page.getByPlaceholder(orderSearch).waitFor();
    if (new URL(page.url()).pathname !== '/orders') throw new Error('LADEZEIT_ORDERS_UNAVAILABLE');
    const ordersMs = await page.evaluate(() => {
      const start = Number(sessionStorage.getItem('TEST-OW9-orders-at'));
      sessionStorage.removeItem('TEST-OW9-orders-at');
      return start ? Math.round(performance.timeOrigin + performance.now() - start) : null;
    });
    if (ordersMs === null) throw new Error('LADEZEIT_NAVIGATION_TIMING_MISSING');
    const requestId = (await home.headerValue('x-vercel-id')) ?? '';
    return { pinMs: Math.round(loginAt - firstView.pinAt),
      ttfbMs: Math.round(timing.responseStart - timing.requestStart),
      streamMs: Math.round(timing.responseEnd - timing.responseStart),
      renderMs: Math.round(firstView.visibleAt - timing.origin - timing.responseEnd),
      dayMs: Math.round(firstView.visibleAt - firstView.pinAt), ordersMs, startBytes,
      requestId: /^[\w:-]{1,160}$/.test(requestId) ? requestId : null };
  } finally {
    await context.close();
  }
}

export async function measureLadezeit(env = process.env) {
  const target = startOrigin(env.KREILE_TEMPO_ORIGIN, env.KREILE_TEMPO_PREVIEW_ORIGIN);
  const { KREILE_TEMPO_PERSON: person, KREILE_PREVIEW_PIN: pin } = env;
  if (!/^TEST(?:[ -].+)?$/.test(person ?? '') || !/^\d{4}$/.test(pin ?? '')) {
    throw new Error('LADEZEIT_TEST_LOGIN_REQUIRED');
  }
  const count = Number(env.KREILE_TEMPO_SAMPLES ?? '5');
  if (count !== 3 && count !== 5) throw new Error('LADEZEIT_SAMPLES_INVALID');
  const browser = await chromium.launch();
  try {
    const measurements = [];
    for (let i = 0; i < count; i++) measurements.push(await measure(browser, { ...target, person, pin }));
    const medians = Object.fromEntries(['pinMs', 'ttfbMs', 'streamMs', 'renderMs', 'dayMs', 'ordersMs', 'startBytes'].map(key => [
      key, median(measurements.map(value => value[key])),
    ]));
    return { samples: measurements, medians,
      underTarget: medians.dayMs <= 2000 && medians.ordersMs <= 1000 && measurements.every(sample => sample.startBytes < 250000) };
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await measureLadezeit();
    console.log(JSON.stringify(result));
    process.exitCode = result.underTarget ? 0 : 1;
  } catch (error) {
    // Browser diagnostics may include the selector for the PIN digit.
    console.error(error instanceof Error && /^LADEZEIT_[A-Z_]+$/.test(error.message) ? error.message : 'LADEZEIT_BROWSER_UNAVAILABLE');
    process.exitCode = 1;
  }
}
