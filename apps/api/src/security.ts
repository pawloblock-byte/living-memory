import crypto from 'node:crypto';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

function masterKey(): Buffer {
  const raw = process.env.MASTER_KEY || '';
  if (!raw) {
    console.warn('[security] MASTER_KEY is not set — using an ephemeral development key. Set it in production.');
    return crypto.createHash('sha256').update('living-memory-dev-master-key').digest();
  }
  const b64 = Buffer.from(raw, 'base64');
  if (b64.length === 32) return b64;
  return crypto.createHash('sha256').update(raw).digest();
}

/** AES-256-GCM at rest for LLM API keys. Format: v1:iv:tag:ciphertext (base64url). */
export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey(), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join(':');
}

export function decryptSecret(encoded: string): string {
  const [v, ivB64, tagB64, ctB64] = encoded.split(':');
  if (v !== 'v1' || !ivB64 || !tagB64 || !ctB64) throw new Error('invalid secret format');
  const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64url')), decipher.final()]).toString('utf8');
}

function jwtSecret(): string {
  return process.env.JWT_SECRET || 'living-memory-dev-jwt-secret-change-me';
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

export interface TokenPayload {
  sub: string;
  iat: number;
  exp: number;
}

export function signToken(userId: string, ttlSeconds = 60 * 60 * 24 * 7): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url(JSON.stringify({ sub: userId, iat: now, exp: now + ttlSeconds }));
  const data = `${header}.${payload}`;
  const sig = crypto.createHmac('sha256', jwtSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expected = crypto.createHmac('sha256', jwtSecret()).update(`${header}.${payload}`).digest();
  let given: Buffer;
  try {
    given = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.sub || typeof parsed.exp !== 'number') return null;
    if (parsed.exp * 1000 < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function makeNonce(): string {
  return crypto.randomBytes(24).toString('base64url');
}

/** Verify an ed25519 wallet signature over the exact message the client signed. */
export function verifyWalletSignature(walletAddress: string, message: string, signature: string): boolean {
  try {
    const pub = bs58.decode(walletAddress);
    const sig = bs58.decode(signature);
    if (pub.length !== 32 || sig.length !== 64) return false;
    return nacl.sign.detached.verify(new TextEncoder().encode(message), sig, pub);
  } catch {
    return false;
  }
}

export interface GooglePayload {
  sub: string;
  email?: string;
  name?: string;
}

/** Verify a Google ID token with Google's tokeninfo endpoint. */
export async function verifyGoogleCredential(credential: string): Promise<GooglePayload | null> {
  try {
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      sub?: string;
      aud?: string;
      iss?: string;
      email?: string;
      email_verified?: string | boolean;
      name?: string;
    };
    if (!data.sub) return null;
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (clientId && data.aud !== clientId) return null;
    if (data.iss && !['accounts.google.com', 'https://accounts.google.com'].includes(data.iss)) return null;
    if (data.email_verified === 'false' || data.email_verified === false) return null;
    return { sub: data.sub, email: data.email, name: data.name };
  } catch {
    return null;
  }
}
