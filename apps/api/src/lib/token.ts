import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { ENDPOINT_TOKEN_PREFIX } from '@hooklab/shared';

const TOKEN_RANDOM_BYTES = 32;
const AES_GCM_IV_BYTES = 12;
const TOKEN_PREFIX_RANDOM_CHARS = 8;

function deriveEncryptionKey(rawKey: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, 'hex');
  }
  return createHash('sha256').update(rawKey, 'utf8').digest();
}

/** Generate a 256-bit cryptographically random endpoint token prefixed with `hl_ep_`. */
export function generateEndpointToken(): string {
  return `${ENDPOINT_TOKEN_PREFIX}${randomBytes(TOKEN_RANDOM_BYTES).toString('base64url')}`;
}

/** Compute the SHA-256 hex digest of an endpoint token for indexed O(1) lookup. */
export function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

/** Return a short non-secret prefix of an endpoint token for UI masking and logs. */
export function getTokenPrefix(rawToken: string): string {
  return rawToken.slice(0, ENDPOINT_TOKEN_PREFIX.length + TOKEN_PREFIX_RANDOM_CHARS);
}

/** Encrypt an endpoint token using AES-256-GCM with a random 12-byte IV. */
export function encryptToken(rawToken: string, rawKey: string): string {
  const key = deriveEncryptionKey(rawKey);
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(rawToken, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

/** Decrypt an AES-256-GCM encrypted endpoint token payload. */
export function decryptToken(encryptedPayload: string, rawKey: string): string {
  const parts = encryptedPayload.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted token format');
  }

  const [ivPart, tagPart, ciphertextPart] = parts;
  if (!ivPart || !tagPart || !ciphertextPart) {
    throw new Error('Invalid encrypted token format');
  }

  const key = deriveEncryptionKey(rawKey);
  const iv = Buffer.from(ivPart, 'base64url');
  const authTag = Buffer.from(tagPart, 'base64url');
  const ciphertext = Buffer.from(ciphertextPart, 'base64url');

  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
