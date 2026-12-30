import {
  and,
  type Database,
  eq,
  gt,
  type Project,
  projects,
  sessions,
  users,
} from '@hooklab/database';
import { type ApiEnv, SESSION_COOKIE_NAME } from '@hooklab/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { hashToken } from '../lib/token.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string | null;
  createdAt: Date;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthenticatedUser;
    authSessionId?: string;
  }
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function extractRequestOrigin(request: FastifyRequest): string | null {
  const originHeader = request.headers.origin;
  if (typeof originHeader === 'string' && originHeader.length > 0) {
    return originHeader;
  }

  const refererHeader = request.headers.referer;
  if (typeof refererHeader === 'string' && refererHeader.length > 0) {
    try {
      return new URL(refererHeader).origin;
    } catch {
      return '__invalid__';
    }
  }

  return null;
}

export function createAuthMiddleware(db: Database, env: ApiEnv) {
  const allowedOrigin = new URL(env.APP_BASE_URL).origin;

  const requireAuth = async (request: FastifyRequest, reply: FastifyReply) => {
    const rawSessionToken = request.cookies[SESSION_COOKIE_NAME];
    if (!rawSessionToken) {
      return reply.code(401).send({
        ok: false as const,
        error: 'Authentication required',
      });
    }

    const tokenHash = hashToken(rawSessionToken);
    const now = new Date();

    const [row] = await db
      .select({
        sessionId: sessions.id,
        userId: users.id,
        email: users.email,
        name: users.name,
        userCreatedAt: users.createdAt,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
      .limit(1);

    if (!row) {
      return reply.code(401).send({
        ok: false as const,
        error: 'Invalid or expired session',
      });
    }

    request.authSessionId = row.sessionId;
    request.authUser = {
      id: row.userId,
      email: row.email,
      name: row.name,
      createdAt: row.userCreatedAt,
    };
  };

  /**
   * Enforce same-origin checks on state-changing requests authenticated via session cookie.
   * For unauthenticated endpoints (like login/register), still reject an explicitly mismatched Origin/Referer.
   */
  const requireCsrfOrigin = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!MUTATING_METHODS.has(request.method)) {
      return;
    }

    const requestOrigin = extractRequestOrigin(request);
    if (!requestOrigin || requestOrigin !== allowedOrigin) {
      return reply.code(403).send({
        ok: false as const,
        error: 'Invalid request origin',
      });
    }
  };

  const rejectMismatchedOriginIfPresent = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => {
    if (!MUTATING_METHODS.has(request.method)) {
      return;
    }

    const requestOrigin = extractRequestOrigin(request);
    if (requestOrigin !== null && requestOrigin !== allowedOrigin) {
      return reply.code(403).send({
        ok: false as const,
        error: 'Invalid request origin',
      });
    }
  };

  const findOwnedProject = async (projectId: string, userId: string): Promise<Project | null> => {
    const [project] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.ownerId, userId)))
      .limit(1);

    return project ?? null;
  };

  return {
    requireAuth,
    requireCsrfOrigin,
    rejectMismatchedOriginIfPresent,
    findOwnedProject,
  };
}
