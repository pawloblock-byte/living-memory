import { idbGet, idbSet } from './idb';

const ITERATIONS = 210_000;
const KEY_BYTES = 32;
const MIN_PASSPHRASE = 8;

export interface LocalAccount {
  v: 1;
  email: string;
  displayName: string;
  salt: string;
  hash: string;
  iterations: number;
  createdAt: number;
}

export interface LocalIdentity {
  email: string;
  displayName: string;
}

export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function accountKey(email: string): string {
  return `auth:local:${email}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function derivePassphrase(
  passphrase: string,
  salt: Uint8Array,
  iterations = ITERATIONS,
): Promise<Uint8Array> {
  if (!globalThis.crypto?.subtle) throw new Error('LOCAL_CRYPTO_UNAVAILABLE');
  const material = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new Uint8Array(salt), iterations, hash: 'SHA-256' },
    material,
    KEY_BYTES * 8,
  );
  return new Uint8Array(bits);
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function localAccountExists(emailInput: string): Promise<boolean> {
  const email = normalizeEmail(emailInput);
  if (!isValidEmail(email)) return false;
  return !!(await idbGet<LocalAccount>('kv', accountKey(email)));
}

export async function createLocalAccount(
  emailInput: string,
  passphrase: string,
  displayNameInput = '',
): Promise<LocalIdentity> {
  const email = normalizeEmail(emailInput);
  if (!isValidEmail(email)) throw new Error('LOCAL_BAD_EMAIL');
  if (passphrase.length < MIN_PASSPHRASE) throw new Error('LOCAL_WEAK_PASSPHRASE');
  const key = accountKey(email);
  if (await idbGet<LocalAccount>('kv', key)) throw new Error('LOCAL_EXISTS');

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePassphrase(passphrase, salt);
  const displayName = displayNameInput.trim().slice(0, 60) || email.split('@')[0];
  const account: LocalAccount = {
    v: 1,
    email,
    displayName,
    salt: bytesToBase64(salt),
    hash: bytesToBase64(hash),
    iterations: ITERATIONS,
    createdAt: Date.now(),
  };
  await idbSet('kv', key, account);
  return { email, displayName };
}

export async function verifyLocalAccount(
  emailInput: string,
  passphrase: string,
): Promise<LocalIdentity> {
  const email = normalizeEmail(emailInput);
  if (!isValidEmail(email)) throw new Error('LOCAL_BAD_EMAIL');
  const account = await idbGet<LocalAccount>('kv', accountKey(email));
  if (!account) throw new Error('LOCAL_NOT_FOUND');
  const hash = await derivePassphrase(passphrase, base64ToBytes(account.salt), account.iterations);
  if (!timingSafeEqual(hash, base64ToBytes(account.hash))) {
    throw new Error('LOCAL_BAD_CREDENTIALS');
  }
  return { email: account.email, displayName: account.displayName };
}
