import { ENDPOINT_TOKEN_PREFIX } from '@hooklab/shared';
import { describe, expect, it } from 'vitest';
import {
  decryptToken,
  encryptToken,
  generateEndpointToken,
  getTokenPrefix,
  hashToken,
} from '../../src/lib/token.js';

const HEX_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const PASSPHRASE_KEY = 'a-non-hex-secret-encryption-key-at-least-32-chars';

describe('endpoint token utilities', () => {
  it('generates unique 256-bit tokens with hl_ep_ prefix', () => {
    const tokenA = generateEndpointToken();
    const tokenB = generateEndpointToken();

    expect(tokenA.startsWith(ENDPOINT_TOKEN_PREFIX)).toBe(true);
    expect(tokenA.length).toBeGreaterThanOrEqual(49); // hl_ep_ (6) + 43 base64url chars for 32 bytes
    expect(tokenA).not.toBe(tokenB);
  });

  it('hashes tokens deterministically with SHA-256 hex', () => {
    const token = generateEndpointToken();
    const hash1 = hashToken(token);
    const hash2 = hashToken(token);

    expect(hash1).toMatch(/^[0-9a-f]{64}$/);
    expect(hash1).toBe(hash2);
    expect(hash1).not.toContain(token);
  });

  it('returns a short non-secret prefix for display', () => {
    const token = 'hl_ep_abcdefghijklmnopqrstuvwxyz0123456789';
    expect(getTokenPrefix(token)).toBe('hl_ep_abcdefgh');
  });

  it('round-trips AES-256-GCM encryption for hex and passphrase keys', () => {
    const token = generateEndpointToken();

    const encryptedHex = encryptToken(token, HEX_KEY);
    expect(encryptedHex).not.toContain(token);
    expect(decryptToken(encryptedHex, HEX_KEY)).toBe(token);

    const encryptedPass = encryptToken(token, PASSPHRASE_KEY);
    expect(decryptToken(encryptedPass, PASSPHRASE_KEY)).toBe(token);

    // Random IV ensures encrypting the same token produces distinct ciphertexts.
    expect(encryptToken(token, HEX_KEY)).not.toBe(encryptedHex);
  });

  it('rejects tampered or malformed encrypted payloads', () => {
    const token = generateEndpointToken();
    const encrypted = encryptToken(token, HEX_KEY);
    const [iv, tag, cipher] = encrypted.split('.');
    const tampered = `${iv}.${tag}.${cipher?.slice(0, -2)}AA`;

    expect(() => decryptToken(tampered, HEX_KEY)).toThrow();
    expect(() => decryptToken('not-valid', HEX_KEY)).toThrow();
  });
});
