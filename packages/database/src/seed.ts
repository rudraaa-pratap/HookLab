import { createCipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { captureEndpoints, createDatabase, projects, users } from './index.js';

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function deriveEncryptionKey(rawKey: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, 'hex');
  }
  return createHash('sha256').update(rawKey).digest();
}

function encryptToken(rawToken: string, rawKey: string): string {
  const key = deriveEncryptionKey(rawKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(rawToken, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

async function seed(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL environment variable is required to run seed.');
    process.exit(1);
  }

  const { db, close } = createDatabase(databaseUrl);

  try {
    const devEmail = process.env.SEED_USER_EMAIL ?? 'dev@hooklab.local';
    const devPassword = process.env.SEED_USER_PASSWORD ?? 'hooklab-dev-password';

    let [user] = await db.select().from(users).where(eq(users.email, devEmail)).limit(1);

    if (!user) {
      [user] = await db
        .insert(users)
        .values({
          email: devEmail,
          name: 'Local Developer',
          passwordHash: hashPassword(devPassword),
        })
        .returning();
    }

    if (user) {
      let [project] = await db
        .select()
        .from(projects)
        .where(eq(projects.ownerId, user.id))
        .limit(1);

      if (!project) {
        [project] = await db
          .insert(projects)
          .values({
            ownerId: user.id,
            name: 'Default Project',
          })
          .returning();
      }

      if (project) {
        const existingEndpoints = await db
          .select()
          .from(captureEndpoints)
          .where(eq(captureEndpoints.projectId, project.id))
          .limit(1);

        if (existingEndpoints.length === 0) {
          const rawToken = `hl_ep_${randomBytes(32).toString('base64url')}`;
          const tokenHash = createHash('sha256').update(rawToken).digest('hex');
          const tokenPrefix = rawToken.slice(0, 14);
          const encryptionKey = process.env.TOKEN_ENCRYPTION_KEY;
          const tokenEncrypted = encryptionKey ? encryptToken(rawToken, encryptionKey) : null;

          await db.insert(captureEndpoints).values({
            projectId: project.id,
            name: 'payments-dev',
            tokenHash,
            tokenPrefix,
            tokenEncrypted,
          });

          console.log(`Seeded capture endpoint "payments-dev" with token: ${rawToken}`);
        }
      }
    }

    console.log(`Seed complete for ${devEmail}`);
  } finally {
    await close();
  }
}

seed().catch((err) => {
  console.error('Database seed failed:', err);
  process.exit(1);
});
