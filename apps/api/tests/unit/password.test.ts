import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/lib/password.js';

describe('password hashing utilities', () => {
  it('hashes and verifies matching passwords with scrypt', async () => {
    const hash = await hashPassword('super-secure-password-123');
    expect(hash.startsWith('scrypt:')).toBe(true);
    expect(await verifyPassword('super-secure-password-123', hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
  });

  it('produces unique salted hashes for the same password', async () => {
    const hashA = await hashPassword('identical-secret');
    const hashB = await hashPassword('identical-secret');
    expect(hashA).not.toBe(hashB);
  });

  it('returns false safely on malformed stored hashes', async () => {
    expect(await verifyPassword('password', '')).toBe(false);
    expect(await verifyPassword('password', 'bcrypt:salt:hash')).toBe(false);
    expect(await verifyPassword('password', 'scrypt:salt:short')).toBe(false);
    expect(await verifyPassword('password', 'scrypt:salt:zzzz')).toBe(false);
  });
});
