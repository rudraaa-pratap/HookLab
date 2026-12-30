import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const SCRYPT_KEY_BYTES = 64;
const SALT_BYTES = 16;

/** Hash a plaintext password using scrypt with a 16-byte random salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES).toString('hex');
  const derived = (await scryptAsync(password, salt, SCRYPT_KEY_BYTES)) as Buffer;
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

/** Verify a plaintext password against a stored `scrypt:<salt>:<hash>` string in constant time. */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }

  const [, salt, hexDigest] = parts;
  if (!salt || !hexDigest || hexDigest.length !== SCRYPT_KEY_BYTES * 2) {
    return false;
  }

  if (!/^[0-9a-fA-F]+$/.test(hexDigest)) {
    return false;
  }

  const expected = Buffer.from(hexDigest, 'hex');
  const derived = (await scryptAsync(password, salt, SCRYPT_KEY_BYTES)) as Buffer;

  if (expected.length !== derived.length) {
    return false;
  }

  return timingSafeEqual(expected, derived);
}
