import rateLimit from '@fastify/rate-limit';
import { asc, type Database, eq, projects, sessions, users } from '@hooklab/database';
import { type ApiEnv, SESSION_COOKIE_NAME } from '@hooklab/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { hashPassword, verifyPassword } from '../lib/password.js';
import {
  apiErrorSchema,
  apiOkSchema,
  projectDtoSchema,
  toProjectDto,
  toUserDto,
  userDtoSchema,
} from '../lib/schemas.js';
import {
  createSessionExpiry,
  generateSessionToken,
  getSessionCookieOptions,
} from '../lib/session.js';
import { hashToken } from '../lib/token.js';
import { createAuthMiddleware } from '../middleware/auth.js';

interface AuthRouteOptions {
  db: Database;
  env: ApiEnv;
}

const registerBodySchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(100).optional(),
});

const loginBodySchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});

const authSessionResponseSchema = z.object({
  ok: z.literal(true),
  user: userDtoSchema,
  projects: z.array(projectDtoSchema),
  allowSignup: z.boolean(),
});

const authConfigResponseSchema = z.object({
  ok: z.literal(true),
  allowSignup: z.boolean(),
});

// Constant-time dummy scrypt hash used when an account email is not found on login.
const DUMMY_PASSWORD_HASH = `scrypt:00000000000000000000000000000000:${'0'.repeat(128)}`;

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === '23505'
  );
}

export const authRoutes: FastifyPluginAsyncZod<AuthRouteOptions> = async (app, opts) => {
  const { db, env } = opts;
  const { requireAuth, requireCsrfOrigin, rejectMismatchedOriginIfPresent } = createAuthMiddleware(
    db,
    env,
  );

  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      ok: false,
      error: `Too many authentication attempts. Retry in ${Math.ceil(context.ttl / 1000)}s.`,
    }),
  });

  const authRateLimitConfig = {
    max: env.NODE_ENV === 'test' ? 200 : 20,
    timeWindow: 60_000,
  };

  app.post(
    '/api/v1/auth/register',
    {
      preHandler: [rejectMismatchedOriginIfPresent],
      config: { rateLimit: authRateLimitConfig },
      schema: {
        tags: ['auth'],
        summary: 'Create a user account, default project, and active session',
        body: registerBodySchema,
        response: {
          201: authSessionResponseSchema,
          403: apiErrorSchema,
          409: apiErrorSchema,
          429: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      if (!env.ALLOW_SIGNUP) {
        return reply.code(403).send({
          ok: false as const,
          error: 'Public signup is disabled on this instance',
        });
      }

      const normalizedEmail = request.body.email.toLowerCase();
      const [existing] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);

      if (existing) {
        return reply.code(409).send({
          ok: false as const,
          error: 'An account with this email already exists',
        });
      }

      const passwordHash = await hashPassword(request.body.password);
      const rawSessionToken = generateSessionToken();
      const sessionTokenHash = hashToken(rawSessionToken);
      const expiresAt = createSessionExpiry();

      try {
        const created = await db.transaction(async (tx) => {
          const [user] = await tx
            .insert(users)
            .values({
              email: normalizedEmail,
              passwordHash,
              name: request.body.name ?? null,
            })
            .returning();

          if (!user) {
            throw new Error('Failed to create user');
          }

          const [project] = await tx
            .insert(projects)
            .values({
              ownerId: user.id,
              name: 'Default Project',
              retentionDays: env.EVENT_RETENTION_DAYS,
            })
            .returning();

          if (!project) {
            throw new Error('Failed to create default project');
          }

          await tx.insert(sessions).values({
            userId: user.id,
            tokenHash: sessionTokenHash,
            expiresAt,
          });

          return { user, project };
        });

        reply.setCookie(
          SESSION_COOKIE_NAME,
          rawSessionToken,
          getSessionCookieOptions(env, expiresAt),
        );

        return reply.code(201).send({
          ok: true as const,
          user: toUserDto(created.user),
          projects: [toProjectDto(created.project)],
          allowSignup: env.ALLOW_SIGNUP,
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          return reply.code(409).send({
            ok: false as const,
            error: 'An account with this email already exists',
          });
        }
        throw err;
      }
    },
  );

  app.post(
    '/api/v1/auth/login',
    {
      preHandler: [rejectMismatchedOriginIfPresent],
      config: { rateLimit: authRateLimitConfig },
      schema: {
        tags: ['auth'],
        summary: 'Sign in with email and password',
        body: loginBodySchema,
        response: {
          200: authSessionResponseSchema,
          401: apiErrorSchema,
          403: apiErrorSchema,
          429: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const normalizedEmail = request.body.email.toLowerCase();
      const [user] = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);

      if (!user) {
        await verifyPassword(request.body.password, DUMMY_PASSWORD_HASH);
        return reply.code(401).send({
          ok: false as const,
          error: 'Invalid email or password',
        });
      }

      const passwordValid = await verifyPassword(request.body.password, user.passwordHash);
      if (!passwordValid) {
        return reply.code(401).send({
          ok: false as const,
          error: 'Invalid email or password',
        });
      }

      const rawSessionToken = generateSessionToken();
      const sessionTokenHash = hashToken(rawSessionToken);
      const expiresAt = createSessionExpiry();

      await db.insert(sessions).values({
        userId: user.id,
        tokenHash: sessionTokenHash,
        expiresAt,
      });

      const userProjects = await db
        .select()
        .from(projects)
        .where(eq(projects.ownerId, user.id))
        .orderBy(asc(projects.createdAt));

      reply.setCookie(
        SESSION_COOKIE_NAME,
        rawSessionToken,
        getSessionCookieOptions(env, expiresAt),
      );

      return reply.code(200).send({
        ok: true as const,
        user: toUserDto(user),
        projects: userProjects.map(toProjectDto),
        allowSignup: env.ALLOW_SIGNUP,
      });
    },
  );

  app.post(
    '/api/v1/auth/logout',
    {
      preHandler: [requireCsrfOrigin],
      schema: {
        tags: ['auth'],
        summary: 'Sign out and revoke the current session',
        response: {
          200: apiOkSchema,
          403: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const rawSessionToken = request.cookies[SESSION_COOKIE_NAME];
      if (rawSessionToken) {
        await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(rawSessionToken)));
      }

      reply.clearCookie(SESSION_COOKIE_NAME, getSessionCookieOptions(env));
      return reply.code(200).send({ ok: true as const });
    },
  );

  app.get(
    '/api/v1/auth/config',
    {
      schema: {
        tags: ['auth'],
        summary: 'Return public authentication configuration flags',
        response: {
          200: authConfigResponseSchema,
        },
      },
    },
    async (_request, reply) => {
      return reply.code(200).send({
        ok: true as const,
        allowSignup: env.ALLOW_SIGNUP,
      });
    },
  );

  app.get(
    '/api/v1/auth/me',
    {
      preHandler: [requireAuth],
      schema: {
        tags: ['auth'],
        summary: 'Return the authenticated user and owned projects',
        response: {
          200: authSessionResponseSchema,
          401: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const authUser = request.authUser!;
      const userProjects = await db
        .select()
        .from(projects)
        .where(eq(projects.ownerId, authUser.id))
        .orderBy(asc(projects.createdAt));

      return reply.code(200).send({
        ok: true as const,
        user: toUserDto(authUser),
        projects: userProjects.map(toProjectDto),
        allowSignup: env.ALLOW_SIGNUP,
      });
    },
  );
};
