import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

let cachedKey: Buffer | null = null;
let warnedEphemeral = false;

export function resetEncryptionKeyCacheForTests(): void {
  cachedKey = null;
}

function getEncryptionKey(): Buffer {
  if (cachedKey) return cachedKey;
  const raw = process.env.ENCRYPTION_KEY?.trim();
  const isProd = process.env.NODE_ENV === 'production';
  if (raw) {
    if (isProd && raw.length < 32) {
      throw new Error('ENCRYPTION_KEY must be at least 32 characters in production.');
    }
    // Support 64-char hex or arbitrary passphrase derived via SHA-256
    if (/^[0-9a-f]{64}$/i.test(raw)) {
      cachedKey = Buffer.from(raw, 'hex');
    } else {
      cachedKey = crypto.createHash('sha256').update(raw).digest();
    }
    return cachedKey;
  }
  if (isProd) {
    throw new Error('ENCRYPTION_KEY environment variable (>= 32 chars) is required in production for secret encryption at rest.');
  }
  if (!warnedEphemeral) {
    warnedEphemeral = true;
    console.warn('[security] ENCRYPTION_KEY not set; using ephemeral in-memory key for non-production secret encryption.');
  }
  cachedKey = crypto.randomBytes(32);
  return cachedKey;
}

/**
 * Encrypts sensitive strings (integration tokens, webhook HMAC secrets) using AES-256-GCM.
 * Format: `v1:<iv_b64>:<tag_b64>:<ciphertext_b64>`
 */
export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(envelope: string): string {
  if (!envelope.startsWith('v1:')) {
    throw new Error('Unsupported secret envelope format.');
  }
  const parts = envelope.split(':');
  if (parts.length !== 4) {
    throw new Error('Malformed encrypted secret envelope.');
  }
  const key = getEncryptionKey();
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
