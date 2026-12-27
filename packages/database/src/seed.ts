import { randomBytes, scryptSync } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createDatabase, projects, users } from './index.js';

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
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
      const existingProjects = await db
        .select()
        .from(projects)
        .where(eq(projects.ownerId, user.id))
        .limit(1);

      if (existingProjects.length === 0) {
        await db.insert(projects).values({
          ownerId: user.id,
          name: 'Default Project',
        });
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
