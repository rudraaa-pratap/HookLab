import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from '@hooklab/database';
import { DEFAULT_EVENT_RETENTION_DAYS, DEFAULT_RETENTION_BATCH_SIZE } from '@hooklab/shared';
import { z } from 'zod';
import { runRetentionCleanup } from '../services/retention.js';

const retentionCliEnvSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  EVENT_RETENTION_DAYS: z.coerce
    .number()
    .int()
    .min(1)
    .max(365)
    .default(DEFAULT_EVENT_RETENTION_DAYS),
  RETENTION_BATCH_SIZE: z.coerce
    .number()
    .int()
    .min(10)
    .max(10_000)
    .default(DEFAULT_RETENTION_BATCH_SIZE),
});

export interface RetentionCliArgs {
  batchSize?: number;
}

export function parseRetentionCliArgs(argv: string[]): RetentionCliArgs {
  const args: RetentionCliArgs = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) {
      continue;
    }

    if (token.startsWith('--batch-size=')) {
      const rawValue = token.slice('--batch-size='.length);
      const parsed = Number(rawValue);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10_000) {
        throw new Error(`Invalid --batch-size value: ${rawValue}`);
      }
      args.batchSize = parsed;
    } else if (token === '--batch-size') {
      const next = argv[i + 1];
      const parsed = Number(next);
      if (!next || !Number.isInteger(parsed) || parsed < 1 || parsed > 10_000) {
        throw new Error(`Invalid --batch-size value: ${next ?? '(missing)'}`);
      }
      args.batchSize = parsed;
      i += 1;
    }
  }
  return args;
}

export async function executeRetentionCli(
  rawEnv: Record<string, string | undefined> = process.env,
  argv: string[] = process.argv.slice(2),
): Promise<void> {
  const parsedEnv = retentionCliEnvSchema.safeParse(rawEnv);
  if (!parsedEnv.success) {
    const formatted = parsedEnv.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid retention CLI configuration:\n${formatted}`);
  }

  const cliArgs = parseRetentionCliArgs(argv);
  const { pool, close } = createDatabase(parsedEnv.data.DATABASE_URL, { max: 2 });

  try {
    const summary = await runRetentionCleanup({
      pool,
      batchSize: cliArgs.batchSize ?? parsedEnv.data.RETENTION_BATCH_SIZE,
      defaultRetentionDays: parsedEnv.data.EVENT_RETENTION_DAYS,
    });

    console.log(JSON.stringify({ ok: true, summary }));
  } finally {
    await close();
  }
}

const isCli =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCli) {
  executeRetentionCli()
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      console.error('Retention cleanup failed:', err);
      process.exit(1);
    });
}
