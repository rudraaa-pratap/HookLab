import { randomBytes } from 'node:crypto';
import type { CookieSerializeOptions } from '@fastify/cookie';
import { type ApiEnv, SESSION_TTL_MS } from '@hooklab/shared';

const SESSION_TOKEN_BYTES = 32;

/** Generate a cryptographically random opaque session token. */
export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
}

/** Compute the expiration timestamp for a new session. */
export function createSessionExpiry(now = Date.now()): Date {
  return new Date(now + SESSION_TTL_MS);
}

/** Build standard cookie options for the Fastify-owned HTTP-only session cookie. */
export function getSessionCookieOptions(env: ApiEnv, expires?: Date): CookieSerializeOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: env.APP_BASE_URL.startsWith('https://'),
    ...(expires ? { expires, maxAge: Math.floor(SESSION_TTL_MS / 1000) } : {}),
  };
}
