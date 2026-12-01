import { KREILE_TENANT_SLUG } from "@/lib/tenant";
import crypto from "crypto";
import { cookies, headers } from "next/headers";
import {CACHE_SCOPE_COOKIE,CACHE_SCOPE_MAX_AGE_SECONDS} from '@/lib/offline/cacheScopeMarker';
import { SESSION_TTL_MS, readHandySessionPolicy, readSessionInactivity, type SessionInactivity, type SessionInactivitySettings } from '@/lib/auth/sessionInactivity';
import type { Geraet } from '@/ui/kr/typen';

// ─── Konstanten ─────────────────────────────────────────────────────────────
export const COOKIE_NAME = "kreile_app_session";
const SESSION_BOUNDARY_COOKIE = "kreile_app_session_boundary";
const HANDY_LEASE_PREFIX = "kreile_app_handy_lease_";
const MAX_BROWSER_CREDENTIAL_MS = CACHE_SCOPE_MAX_AGE_SECONDS * 1000;
export { SESSION_TTL_MS };
export function cacheScopeFromCredential(credential:string):string{return crypto.createHash('sha256').update('offline-cache:'+credential).digest('hex');}
export const APP_TENANT_ID = KREILE_TENANT_SLUG;

// ─── Secret Key ──────────────────────────────────────────────────────────────
export function getSecretKey(): string {
  const secret = process.env.APP_SESSION_SECRET;
  if (!secret) throw new Error("APP_SESSION_SECRET_REQUIRED");
  return secret;
}

// ─── Kanonischer Session-Typ ─────────────────────────────────────────────────
export type AppSession = {
  userId: string;
  tenantId: string;
  role: string;
  displayName: string;
  issuedAt: number;
  expiresAt: number;
  lastSeen?: number;
  device?: Geraet;
  readScope?: string;
  pinFingerprint?: string;
  handySliding?: true;
  handyRequestAt?: number;
};

export function appSessionReadScope(token: string, session: AppSession): string {
  return session.readScope ?? cacheScopeFromCredential(token);
}

function activityCookieName(scope: string): string {
  return 'kreile_app_activity_' + scope;
}

function activitySignature(scope: string, lastSeen: number, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`app-activity:v1:${scope}:${lastSeen}`).digest('hex');
}

function handyLeaseName(scope: string): string {
  return HANDY_LEASE_PREFIX + scope;
}

function boundarySignature(scope: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update('app-session-boundary:v1:' + scope).digest('hex');
}

function readSessionBoundary(value: string, secret: string): string | null {
  const match = value.match(/^([a-f0-9]{64}|logout)\.([a-f0-9]{64})$/);
  if (!match) return null;
  const expected = boundarySignature(match[1], secret);
  return crypto.timingSafeEqual(Buffer.from(match[2], 'hex'), Buffer.from(expected, 'hex')) ? match[1] : null;
}

function logoutReceiptSignature(scope: string, expiresAt: number, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`app-logout:v1:${scope}:${expiresAt}`).digest('hex');
}

function logoutReceiptCookieName(scope: string): string {
  return 'logout_sperrbeleg_' + scope;
}

function hasValidLogoutReceipt(value: string | undefined, scope: string, secret: string, now: number): boolean {
  const match = value?.match(/^(\d{1,16})\.([a-f0-9]{64})$/);
  if (!match) return false;
  const expiresAt = Number(match[1]);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return false;
  const expected = logoutReceiptSignature(scope, expiresAt, secret);
  return crypto.timingSafeEqual(Buffer.from(match[2], 'hex'), Buffer.from(expected, 'hex'));
}

function handyCredential(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const separator = value.indexOf('~');
  return separator > 0 ? value.slice(0, separator) : undefined;
}

function handyLeaseSignature(scope: string, requestAt: number, expiresAt: number, secret: string): string {
  return crypto.createHmac('sha256', secret)
    .update(`app-handy-lease:v1:${scope}:${requestAt}:${expiresAt}`).digest('hex');
}

function readHandyLease(session: AppSession, scope: string, value: string | undefined, secret: string, now: number): AppSession {
  const match = value?.slice(value.indexOf('~') + 1).match(/^(\d{1,16})\.(\d{1,16})\.([a-f0-9]{64})$/);
  if (!match) return session;
  const requestAt = Number(match[1]);
  const expiresAt = Number(match[2]);
  if (!Number.isSafeInteger(requestAt) || !Number.isSafeInteger(expiresAt)
    || requestAt < session.issuedAt || requestAt > now || expiresAt <= requestAt) return session;
  const expected = handyLeaseSignature(scope, requestAt, expiresAt, secret);
  return crypto.timingSafeEqual(Buffer.from(match[3], 'hex'), Buffer.from(expected, 'hex'))
    ? { ...session, handyRequestAt: requestAt, expiresAt: Math.min(expiresAt, requestAt + MAX_BROWSER_CREDENTIAL_MS) }
    : session;
}

function readSessionActivity(
  session: AppSession, scope: string, value: string | undefined, secret: string, now: number,
): AppSession {
  const match = value?.match(/^(\d{1,16})\.([a-f0-9]{64})$/);
  if (!match) return session;
  const lastSeen = Number(match[1]);
  if (!Number.isSafeInteger(lastSeen) || lastSeen <= (session.lastSeen ?? session.issuedAt)
    || lastSeen > now || lastSeen >= session.expiresAt) return session;
  const valid = crypto.timingSafeEqual(Buffer.from(match[2], 'hex'), Buffer.from(activitySignature(scope, lastSeen, secret), 'hex'));
  return valid ? { ...session, lastSeen } : session;
}

export function detectSessionDevice(agent: string): Geraet {
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(agent)) return 'tablet';
  if (/Android|iPhone|iPod|Mobile/i.test(agent)) return 'handy';
  return 'desktop';
}

// Rückwärtskompatibles Alias
export type AppSessionPayload = AppSession;

// ─── Typisierte Ergebnistypen ────────────────────────────────────────────────
export type SessionVerificationResult =
  | { ok: true; session: AppSession }
  | { ok: false; reason: "MALFORMED" }
  | { ok: false; reason: "INVALID_SIGNATURE" }
  | { ok: false; reason: "EXPIRED" }
  | { ok: false; reason: "INVALID_TENANT" };

export type SessionReadResult =
  | { ok: true; session: AppSession }
  | { ok: false; reason: "NO_COOKIE" }
  | { ok: false; reason: "MALFORMED" }
  | { ok: false; reason: "INVALID_SIGNATURE" }
  | { ok: false; reason: "EXPIRED" }
  | { ok: false; reason: "INVALID_TENANT" };

// ─── Cookie-Optionen ──────────────────────────────────────────────────────────
// Zentrale Konfiguration – wird beim Setzen UND Löschen verwendet.
function getCookieOptions(expiresAt?: Date): Parameters<
  Awaited<ReturnType<typeof cookies>>["set"]
>[2] {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax" as const,
    path: "/",
    ...(expiresAt ? { expires: expiresAt } : {}),
  };
}

// ─── Pure Funktion: Session signieren ────────────────────────────────────────
/**
 * Baut einen signierten Token aus einer AppSession.
 * Reine Funktion – kein Next.js, keine Datenbank.
 */
export function signAppSession(session: AppSession, secret: string): string {
  const payloadStr = JSON.stringify(session);
  const sig = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
  return `${Buffer.from(payloadStr).toString("base64")}.${sig}`;
}

// ─── Pure Funktion: Token verifizieren ───────────────────────────────────────
/**
 * Verifiziert einen signierten Token und gibt einen typisierten Grund zurück.
 * Reine Funktion – kein Next.js, keine Datenbank, kein Logging.
 *
 * @param token  - Das `base64.signature`-Token aus dem Cookie.
 * @param secret - Das HMAC-Secret (nie produktives Secret in Tests verwenden).
 * @param now    - Unix-Zeitstempel in ms, Standard: Date.now().
 */
export function verifyAppSessionToken(
  token: string,
  secret: string,
  now: number = Date.now(),
  readCookie?: (name: string) => string | undefined,
): SessionVerificationResult {
  const dotIndex = token.indexOf(".");
  if (dotIndex === -1 || dotIndex === 0 || dotIndex === token.length - 1) {
    return { ok: false, reason: "MALFORMED" };
  }

  const b64 = token.slice(0, dotIndex);
  const sig = token.slice(dotIndex + 1);

  let payloadStr: string;
  try {
    payloadStr = Buffer.from(b64, "base64").toString("utf8");
  } catch {
    return { ok: false, reason: "MALFORMED" };
  }

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(payloadStr)
    .digest("hex");

  // Längenprüfung vor timingSafeEqual (Pflicht: gleiche Länge erforderlich)
  if (sig.length !== expectedSig.length) {
    return { ok: false, reason: "INVALID_SIGNATURE" };
  }

  try {
    const sigOk = crypto.timingSafeEqual(
      Buffer.from(sig, "utf8"),
      Buffer.from(expectedSig, "utf8"),
    );
    if (!sigOk) return { ok: false, reason: "INVALID_SIGNATURE" };
  } catch {
    return { ok: false, reason: "INVALID_SIGNATURE" };
  }

  let session: AppSession;
  try {
    session = JSON.parse(payloadStr) as AppSession;
  } catch {
    return { ok: false, reason: "MALFORMED" };
  }

  if (
    !session ||
    typeof session.userId !== "string" ||
    typeof session.role !== "string" ||
    typeof session.tenantId !== "string" ||
    !Number.isSafeInteger(session.issuedAt) ||
    !Number.isSafeInteger(session.expiresAt)
  ) {
    return { ok: false, reason: "MALFORMED" };
  }

  if (session.tenantId !== APP_TENANT_ID) {
    return { ok: false, reason: "INVALID_TENANT" };
  }

  if (session.lastSeen !== undefined && (!Number.isSafeInteger(session.lastSeen)
    || session.lastSeen < session.issuedAt || session.lastSeen > session.expiresAt)) {
    return { ok: false, reason: "MALFORMED" };
  }
  if (session.device !== undefined && !['desktop', 'tablet', 'handy'].includes(session.device)) {
    return { ok: false, reason: "MALFORMED" };
  }
  if (session.readScope !== undefined && (typeof session.readScope !== 'string' || !/^[0-9a-f]{64}$/.test(session.readScope))) {
    return { ok: false, reason: "MALFORMED" };
  }
  if (session.pinFingerprint !== undefined &&
      (typeof session.pinFingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(session.pinFingerprint))) {
    return { ok: false, reason: "MALFORMED" };
  }
  if (session.handyRequestAt !== undefined ||
    (session.handySliding !== undefined &&
      (session.handySliding !== true || session.device !== 'handy' || session.expiresAt <= session.issuedAt))) {
    return { ok: false, reason: "MALFORMED" };
  }

  if (session.handySliding && readCookie) {
    session = { ...session, expiresAt: Math.min(session.expiresAt, session.issuedAt + MAX_BROWSER_CREDENTIAL_MS) };
    const scope = appSessionReadScope(token, session);
    session = readHandyLease(session, scope, readCookie(handyLeaseName(scope)), secret, now);
  }
  if (now > session.expiresAt) {
    return { ok: false, reason: "EXPIRED" };
  }

  return { ok: true, session };
}

// ─── Cookie I/O: Lesen (typisiert) ──────────────────────────────────────────
/**
 * Liest die App-Session aus dem Cookie und gibt einen typisierten Grund zurück.
 * Kein Logging von Session-Inhalten oder Secrets.
 */
export async function readAppSession(): Promise<SessionReadResult> {
  return readAppSessionCookies(await cookies());
}

type SessionCookieStore = {
  get: (name: string) => { value: string } | undefined;
  getAll?: () => { name: string; value: string }[];
};
type CredentialResult = Exclude<SessionReadResult, { ok: true }> | { ok: true; session: AppSession; token: string };

export function readAppSessionCredential(
  cookieStore: SessionCookieStore,
  now = Date.now(),
): CredentialResult {
  const fixed = cookieStore.get(COOKIE_NAME)?.value;
  const boundary = cookieStore.get(SESSION_BOUNDARY_COOKIE)?.value;
  const receipts = !fixed && boundary === undefined
    ? cookieStore.getAll?.().filter(({ name }) => name.startsWith(HANDY_LEASE_PREFIX)) ?? []
    : [];
  if (!fixed && boundary === undefined && receipts.length === 0) return { ok: false, reason: "NO_COOKIE" };
  const secret = getSecretKey();

  function verify(token: string | undefined, expectedScope?: string): CredentialResult {
    if (!token) return { ok: false, reason: "NO_COOKIE" };
    const result = verifyAppSessionToken(token, secret, now, name => cookieStore.get(name)?.value);
    if (!result.ok) return result;
    const scope = appSessionReadScope(token, result.session);
    if (expectedScope && scope !== expectedScope) return { ok: false, reason: "INVALID_SIGNATURE" };
    if (hasValidLogoutReceipt(cookieStore.get(logoutReceiptCookieName(scope))?.value, scope, secret, now)) {
      return { ok: false, reason: "NO_COOKIE" };
    }
    const session = readSessionActivity(result.session, scope, cookieStore.get(activityCookieName(scope))?.value, secret, now);
    return { ok: true, session, token };
  }

  if (boundary !== undefined) {
    const scope = readSessionBoundary(boundary, secret);
    if (scope === null) return { ok: false, reason: "INVALID_SIGNATURE" };
    if (scope === 'logout') return { ok: false, reason: "NO_COOKIE" };
    return verify(handyCredential(cookieStore.get(handyLeaseName(scope))?.value) ?? fixed, scope);
  }
  if (fixed) return verify(fixed);

  // After the boundary's browser lifetime, earlier credentials have expired.
  // Do not choose between multiple remaining identities.
  const candidates = receipts
    .map(({ name, value }) => verify(handyCredential(value), name.slice(HANDY_LEASE_PREFIX.length)))
    .filter(candidate => candidate.ok && candidate.session.handySliding);
  return candidates.length === 1 ? candidates[0] : { ok: false, reason: "NO_COOKIE" };
}

export function readAppSessionCookies(cookieStore: SessionCookieStore, now = Date.now()): SessionReadResult {
  const result = readAppSessionCredential(cookieStore, now);
  return result.ok ? { ok: true, session: result.session } : result;
}

// ─── Cookie I/O: Setzen ──────────────────────────────────────────────────────
export async function setAppSession(
  session: AppSession,
  tabletInput?: 'tablet',
  readSettings?: (tenantId: string) => Promise<SessionInactivitySettings | null>,
): Promise<void> {
  const cookieStore = await cookies();
  let device = session.device;
  if (!device) {
    try {
      const agent = (await headers()).get('user-agent');
      if (agent) device = detectSessionDevice(agent);
    } catch {
      console.error('[APP_SESSION_DEVICE_UNAVAILABLE]');
    }
    if (device === 'desktop' || device === undefined) {
      const previousToken = cookieStore.get(COOKIE_NAME)?.value;
      const previous = previousToken && verifyAppSessionToken(previousToken, getSecretKey());
      if (previous && previous.ok && previous.session.userId === session.userId
        && previous.session.tenantId === session.tenantId && previous.session.device === 'tablet') {
        device = 'tablet';
      }
    }
  }
  if ((device === 'desktop' || device === undefined) && tabletInput === 'tablet') device = 'tablet';
  const handy = device === 'handy' && readSettings
    ? readHandySessionPolicy(await readSettings(session.tenantId))
    : null;
  const initialized: AppSession = {
    ...session,
    device,
    lastSeen: undefined,
    ...(handy ? {
      readScope: crypto.randomBytes(32).toString('hex'),
      expiresAt: session.issuedAt + handy.lifetimeMinutes * 60_000,
      handySliding: true,
    } : {}),
  };
  const token = signAppSession(initialized, getSecretKey());
  const scope = appSessionReadScope(token, initialized);
  const fixedExpiry = Math.min(initialized.expiresAt, session.issuedAt + MAX_BROWSER_CREDENTIAL_MS);
  clearHandyCredentials(cookieStore);
  cookieStore.set(COOKIE_NAME, token, getCookieOptions(new Date(fixedExpiry)));
  if (handy) {
    const receipt = renewedHandyLease(token, initialized, handy.lifetimeMinutes, session.issuedAt);
    if (receipt) cookieStore.set(receipt);
  }
  setSessionBoundary(cookieStore, scope);
  // Persistent reading fence, not a session lease. Offline contact age and
  // online authorization remain independently checked at their existing ports.
  setSessionReadScopeCookie(cookieStore, scope);
}

function setSessionBoundary(store: Awaited<ReturnType<typeof cookies>>, scope: string) {
  const signed = scope + '.' + boundarySignature(scope, getSecretKey());
  store.set(SESSION_BOUNDARY_COOKIE, signed, getCookieOptions(new Date(Date.now() + MAX_BROWSER_CREDENTIAL_MS)));
}

function clearHandyCredentials(store: Awaited<ReturnType<typeof cookies>>) {
  for (const { name } of store.getAll?.() ?? []) {
    if (name.startsWith(HANDY_LEASE_PREFIX)) store.delete(name);
  }
}

function setSessionReadScopeCookie(store: Awaited<ReturnType<typeof cookies>>, scope: string) {
  store.set(CACHE_SCOPE_COOKIE, scope, { ...getCookieOptions(), httpOnly: false, maxAge: CACHE_SCOPE_MAX_AGE_SECONDS });
}

export function renewedHandyLease(token: string, session: AppSession, lifetimeMinutes: number, now = Date.now()) {
  if (!session.handySliding || now >= session.expiresAt) return null;
  const scope = appSessionReadScope(token, session);
  const expiresAt = now + lifetimeMinutes * 60_000;
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return null;
  const name = handyLeaseName(scope);
  const value = token + '~' + now + '.' + expiresAt + '.' + handyLeaseSignature(scope, now, expiresAt, getSecretKey());
  const browserExpiry = Math.min(expiresAt, now + MAX_BROWSER_CREDENTIAL_MS);
  return { ...getCookieOptions(new Date(browserExpiry)), name, value };
}

/** Updates only this signed session. The fixed end and its offline reading partition stay the same. */
export async function renewAppSessionActivity(
  identity: { userId: string; issuedAt: number; sessionScope: string },
  inactivity: SessionInactivity,
): Promise<SessionInactivity | null> {
  const now = inactivity.serverAt;
  if (typeof now !== 'number' || !Number.isSafeInteger(now) || now <= 0) return null;
  const cookieStore = await cookies();
  const secret = getSecretKey();
  const result = readAppSessionCredential(cookieStore, now);
  if (!result.ok || result.session.userId !== identity.userId
    || result.session.issuedAt !== identity.issuedAt) return null;

  const sessionScope = appSessionReadScope(result.token, result.session);
  if (sessionScope !== identity.sessionScope) return null;
  const activityCookie = activityCookieName(sessionScope);
  const session = result.session;
  // The authorization resolver has already applied the handset policy to this limit.
  const resolved = { ...session, device: undefined };
  const settings = { minutes: inactivity.minutes };
  const allowed = readSessionInactivity(resolved, settings);
  if (now >= allowed.expiresAt || now >= inactivity.expiresAt) return null;
  const minimumInterval = Math.min(30_000, inactivity.minutes * 10_000);
  if (now - allowed.lastSeen < minimumInterval) return { ...allowed, serverAt: now, sessionScope };

  const renewed = { ...resolved, lastSeen: now };
  cookieStore.set(activityCookie, `${now}.${activitySignature(sessionScope, now, secret)}`, getCookieOptions(new Date(session.expiresAt)));
  return { ...readSessionInactivity(renewed, settings), serverAt: now, sessionScope };
}

// ─── Cookie I/O: Löschen ────────────────────────────────────────────────────
export async function setAppSessionLogoutReceipt(): Promise<void> {
  const cookieStore = await cookies();
  const credential = readAppSessionCredential(cookieStore);
  if (!credential.ok) return;
  const { token, session } = credential;
  const scope = appSessionReadScope(token, session);
  const expiresAt = session.expiresAt;
  const signature = logoutReceiptSignature(scope, expiresAt, getSecretKey());
  cookieStore.set(logoutReceiptCookieName(scope), `${expiresAt}.${signature}`, {
    expires: new Date(expiresAt),
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/',
  });
}

export async function clearAppSession(): Promise<void> {
  const cookieStore = await cookies();
  setSessionBoundary(cookieStore, 'logout');
  clearHandyCredentials(cookieStore);
  try{cookieStore.delete(COOKIE_NAME);}finally{cookieStore.delete(CACHE_SCOPE_COOKIE);}
}

// ─── Backward-compat: getAppSession() ────────────────────────────────────────
/** @deprecated Verwende readAppSession() für typisierte Fehlergründe */
export async function getAppSession(): Promise<AppSession | null> {
  const result = await readAppSession();
  return result.ok ? result.session : null;
}

// ─── Backward-compat: createAppSessionCookie / clearAppSessionCookie ─────────
/** @deprecated Verwende setAppSession() direkt */
export async function createAppSessionCookie(role: string, userId?: string): Promise<void> {
  const now = Date.now();
  await setAppSession({
    userId: userId ?? "",
    tenantId: APP_TENANT_ID,
    role,
    displayName: userId ?? "",
    issuedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
}

/** @deprecated Verwende clearAppSession() direkt */
export async function clearAppSessionCookie(): Promise<void> {
  return clearAppSession();
}
