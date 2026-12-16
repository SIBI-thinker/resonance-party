import crypto from 'node:crypto';
import type { CookieOptions, Request } from 'express';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 5000;

interface PendingStateEntry {
  nonceHash: string;
  redirectUri: string;
  expiresAt: number;
}

export interface SpotifySessionEntry {
  accessToken: string;
  refreshToken?: string;
  tokenExpiresAt: number;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __oauthPendingStates?: Map<string, PendingStateEntry>;
  __oauthSessions?: Map<string, SpotifySessionEntry>;
};

const pendingStates = (globalStore.__oauthPendingStates ??= new Map());
const sessions = (globalStore.__oauthSessions ??= new Map());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function getConfiguredAppOrigin(): string | null {
  const raw = (process.env['APP_URL'] || '').trim();
  if (!raw || raw === 'MY_APP_URL') return null;
  return normalizeOrigin(raw);
}

function getHeaderFirst(val: string | string[] | undefined): string {
  if (!val) return '';
  const str = Array.isArray(val) ? val[0] : val;
  return str.split(',')[0].trim();
}

export function isRequestHttps(req?: Request): boolean {
  const configured = getConfiguredAppOrigin();
  if (!req) {
    return Boolean(configured && configured.startsWith('https://'));
  }
  const forwardedProto = getHeaderFirst(req.headers['x-forwarded-proto']).toLowerCase();
  if (forwardedProto === 'https') return true;
  if (forwardedProto === 'http') return false;
  if (req.secure || req.protocol === 'https') return true;
  const host = getHeaderFirst(req.headers['x-forwarded-host']) || req.get('host') || '';
  if (configured && (!host || host.startsWith('localhost') || host.startsWith('127.0.0.1'))) {
    const originHeader = req.headers.origin || '';
    if (originHeader && originHeader === configured) {
      return configured.startsWith('https://');
    }
    if (!req.headers['x-forwarded-host'] && process.env['K_SERVICE']) {
      return configured.startsWith('https://');
    }
  }
  return false;
}

export function getEffectiveOrigin(req?: Request): string {
  if (req) {
    const forwardedHost = getHeaderFirst(req.headers['x-forwarded-host']);
    const forwardedProto = getHeaderFirst(req.headers['x-forwarded-proto']).toLowerCase();
    if (forwardedHost && /^[a-zA-Z0-9.:-]+$/.test(forwardedHost)) {
      const proto = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : 'https';
      const candidate = normalizeOrigin(`${proto}://${forwardedHost}`);
      if (candidate) return candidate;
    }

    const host = req.get('host');
    const configured = getConfiguredAppOrigin();
    if (configured) {
      const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : '';
      if (originHeader === configured) return configured;
      if (!host || (host.startsWith('localhost') && !originHeader.includes('localhost'))) {
        // When proxied behind AI Studio Cloud Run Nginx without x-forwarded-host
        if (!req.headers['x-forwarded-host'] && process.env['K_SERVICE']) {
          return configured;
        }
      }
    }

    if (host && /^[a-zA-Z0-9.:\[\]-]+$/.test(host)) {
      const proto = isRequestHttps(req) ? 'https' : 'http';
      const candidate = normalizeOrigin(`${proto}://${host}`);
      if (candidate) return candidate;
    }
  }

  return getConfiguredAppOrigin() || 'http://localhost:3000';
}

export function getCookieOptions(req: Request, cookiePath = '/'): CookieOptions {
  const isHttps = isRequestHttps(req);
  return {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: cookiePath,
  };
}

export function getAppUrl(req?: Request): string {
  return getEffectiveOrigin(req).replace(/\/+$/, '');
}

export function isAllowedRequestOrigin(req: Request): boolean {
  const originHeader = req.headers.origin;
  if (!originHeader) return false;
  const expected = getEffectiveOrigin(req);
  if (originHeader === expected) return true;

  const configured = getConfiguredAppOrigin();
  if (configured && originHeader === configured) return true;

  const host = req.get('host');
  if (host) {
    const proto = isRequestHttps(req) ? 'https' : 'http';
    if (originHeader === `${proto}://${host}`) return true;
  }
  return false;
}

export function getRedirectUri(req?: Request, callbackPath = '/auth/callback'): string {
  return `${getAppUrl(req)}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(redirectUri: string): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    redirectUri,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { valid: boolean; redirectUri?: string } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const valid =
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf);
  return valid ? { valid: true, redirectUri: entry.redirectUri } : { valid: false };
}

export function saveSpotifySession(
  sessionId: string,
  entry: Omit<SpotifySessionEntry, 'expiresAt'>
): void {
  const now = Date.now();
  for (const [key, existing] of sessions.entries()) {
    if (existing.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  sessions.set(sessionId, {
    ...entry,
    expiresAt: now + SESSION_TTL_MS,
  });
}

export function getSpotifySession(sessionId: string | undefined): SpotifySessionEntry | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function deleteSpotifySession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Spotify connected. This window will close automatically.'
    : 'Spotify authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Spotify OAuth Callback</title></head>
  <body style="background:#0B0C0F;color:#F4F4F6;font-family:system-ui,sans-serif;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
