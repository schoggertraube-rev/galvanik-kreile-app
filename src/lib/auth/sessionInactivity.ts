import type { Geraet } from '@/ui/kr/typen';

const minuteMs = 60_000;
const dayMinutes = 24 * 60;
const defaultHandyDays = 30;
export const SESSION_TTL_MS = 12 * 60 * minuteMs;
export const LOGOUT_RESPONSE_TIMEOUT_MS = 8_000;

export type SessionInactivitySettings = {
  minutes?: unknown;
  devices?: unknown;
  roles?: unknown;
};

export type HandySessionSettings = { abmelden: boolean; angemeldet_bleiben_tage: number };

export type SessionInactivity = {
  lastSeen: number;
  expiresAt: number;
  minutes: number;
  serverAt?: number;
  sessionScope?: string;
};

export type SessionActivityResult =
  | { code: 'OK'; inactivity: SessionInactivity }
  | { code: 'EXPIRED' | 'UNAVAILABLE' };

export function sessionLayoutDevice(width: number): Geraet {
  if (width < 768) return 'handy';
  return width < 1280 ? 'tablet' : 'desktop';
}

export function reportTabletInput(): 'tablet' | undefined {
  return navigator.maxTouchPoints > 0 && sessionLayoutDevice(window.innerWidth) === 'tablet'
    ? 'tablet'
    : undefined;
}

function minutes(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function override(overrides: unknown, key: string): number | undefined {
  if (!overrides || typeof overrides !== 'object' || !Object.hasOwn(overrides, key)) return undefined;
  return minutes((overrides as Record<string, unknown>)[key]);
}

function settingsObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function validHandyDays(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    && Number.isSafeInteger(value * dayMinutes * minuteMs);
}

export function parseHandySessionSettings(value: unknown): HandySessionSettings | null {
  const object = settingsObject(value);
  if (!object || Object.keys(object).length !== 2 || typeof object.abmelden !== 'boolean'
    || !validHandyDays(object.angemeldet_bleiben_tage)) return null;
  return { abmelden: object.abmelden, angemeldet_bleiben_tage: object.angemeldet_bleiben_tage };
}

export function readHandySessionPolicy(settings: SessionInactivitySettings | null | undefined) {
  if (!settings) return null;
  const devices = settingsObject(settings.devices);
  if (settings.devices != null && !devices) return null;
  const value = devices?.handy;
  // Existing numeric values do not opt a handset into inactivity sign-out.
  if (value === undefined || minutes(value) !== undefined) {
    return { days: defaultHandyDays, lifetimeMinutes: defaultHandyDays * dayMinutes, inactivityEnabled: false };
  }
  const handy = settingsObject(value);
  if (!handy || (handy.abmelden !== undefined && typeof handy.abmelden !== 'boolean')) return null;
  if (handy.abmelden === true && minutes(settings.minutes) === undefined) return null;
  const days = handy.angemeldet_bleiben_tage === undefined ? defaultHandyDays : handy.angemeldet_bleiben_tage;
  if (!validHandyDays(days)) return null;
  return { days, lifetimeMinutes: days * dayMinutes, inactivityEnabled: handy.abmelden === true };
}

export function readSessionInactivity(
  session: { issuedAt: number; lastSeen?: number; handyRequestAt?: number; expiresAt: number; role: string; device?: Geraet },
  settings: SessionInactivitySettings | null | undefined,
): SessionInactivity {
  const lastSeen = session.lastSeen ?? session.issuedAt;
  const handy = session.device === 'handy' ? readHandySessionPolicy(settings) : undefined;
  let expiresAt = session.expiresAt;
  if (handy) {
    expiresAt = Math.min(expiresAt, (session.handyRequestAt ?? lastSeen) + handy.lifetimeMinutes * minuteMs);
    if (!handy.inactivityEnabled) return { lastSeen, expiresAt, minutes: handy.lifetimeMinutes };
  } else if (handy === null) {
    expiresAt = Math.min(expiresAt, session.issuedAt + SESSION_TTL_MS);
  }
  const deviceLimit = session.device ? override(settings?.devices, session.device) : undefined;
  const roleLimit = override(settings?.roles, session.role);
  const overrideLimit = deviceLimit !== undefined && roleLimit !== undefined
    ? Math.min(deviceLimit, roleLimit)
    : deviceLimit ?? roleLimit;
  const limit = overrideLimit ?? minutes(settings?.minutes);
  if (limit === undefined) {
    if (session.device === 'handy') {
      return { lastSeen, expiresAt: Math.min(expiresAt, session.issuedAt + SESSION_TTL_MS), minutes: SESSION_TTL_MS / minuteMs };
    }
    throw Error('SESSION_INACTIVITY_SETTINGS_UNAVAILABLE');
  }
  return { lastSeen, expiresAt: Math.min(expiresAt, lastSeen + limit * minuteMs), minutes: limit };
}
