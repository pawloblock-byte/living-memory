import type { Encryptor } from '@living-memory/memory-engine';
import { idbGet, idbSet } from './idb';

const enc = new TextEncoder();
const dec = new TextDecoder();

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/**
 * A non-extractable AES-256-GCM key generated in the browser and stored in
 * IndexedDB. It never leaves the device and is used for the local file vault
 * and for encrypting the user's LLM API key before it is persisted.
 */
export async function getMasterKey(): Promise<CryptoKey> {
  const existing = await idbGet<CryptoKey>('crypto', 'master');
  if (existing) return existing;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await idbSet('crypto', 'master', key);
  return key;
}

export interface EncryptedBlob {
  iv: string;
  data: string;
  alg: 'AES-256-GCM';
  createdAt: number;
}

export async function encryptBytes(bytes: Uint8Array): Promise<EncryptedBlob> {
  const key = await getMasterKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes as unknown as BufferSource);
  return { iv: toB64(iv), data: toB64(new Uint8Array(ct)), alg: 'AES-256-GCM', createdAt: Date.now() };
}

export async function decryptBytes(blob: EncryptedBlob): Promise<Uint8Array> {
  const key = await getMasterKey();
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64(blob.iv) as unknown as BufferSource },
    key,
    fromB64(blob.data) as unknown as BufferSource,
  );
  return new Uint8Array(plain);
}

export async function encryptString(text: string): Promise<EncryptedBlob> {
  return encryptBytes(enc.encode(text));
}

export async function decryptString(blob: EncryptedBlob): Promise<string> {
  const bytes = await decryptBytes(blob);
  return dec.decode(bytes);
}

export function randomNonce(bytes = 16): string {
  return toB64(crypto.getRandomValues(new Uint8Array(bytes)));
}


/**
 * Encryptor for the engine snapshot. It seals the entire mind at rest with the
 * non-extractable master key. Limitation, stated plainly: an active XSS or a
 * malicious extension running in this origin can call these functions while
 * the app is open, so this protects data at rest, not an actively compromised
 * page. CSP, a tiny dependency surface and no third-party scripts reduce that
 * attack surface; they cannot eliminate it.
 */
export const snapshotEncryptor: Encryptor = {
  async encrypt(plaintext: string): Promise<string> {
    return JSON.stringify(await encryptString(plaintext));
  },
  async decrypt(ciphertext: string): Promise<string> {
    return decryptString(JSON.parse(ciphertext) as EncryptedBlob);
  },
};
