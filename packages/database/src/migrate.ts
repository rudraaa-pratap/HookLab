import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase } from './index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function runMigrations(connectionString: string): Promise<void> {
  const { db, close } = createDatabase(connectionString);
  const migrationsFolder = path.resolve(__dirname, '../drizzle');
  try {
    await migrate(db, { migrationsFolder });
  } finally {
    await close();
  }
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCli) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL environment variable is required to run migrations.');
    process.exit(1);
  }
  runMigrations(databaseUrl)
    .then(() => {
      console.log('Database migrations completed.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Database migration failed:', err);
      process.exit(1);
    });
}
