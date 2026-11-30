import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { APP } from './config';
import { usdToLamports } from '@living-memory/solana-gate';

interface SolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toString(): string; toBytes(): Uint8Array } | null;
  connect(opts?: { onlyIfTrusted?: boolean }): Promise<{ publicKey: { toString(): string } }>;
  disconnect?(): Promise<void>;
  signMessage?(message: Uint8Array, display?: 'utf8' | 'hex'): Promise<{ signature: Uint8Array } | Uint8Array>;
  signAndSendTransaction?(tx: Transaction): Promise<{ signature: string } | string>;
  signTransaction?(tx: Transaction): Promise<Transaction>;
}

declare global {
  interface Window {
    solana?: SolanaProvider;
    phantom?: { solana?: SolanaProvider };
    solflare?: SolanaProvider;
    backpack?: { solana?: SolanaProvider };
    google?: any;
  }
}

export function getWalletProvider(): SolanaProvider | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.phantom?.solana ?? window.solflare ?? window.backpack?.solana ?? window.solana;
}

export function hasWallet(): boolean {
  return !!getWalletProvider();
}

/**
 * Extensions occasionally inject their provider after the page renders. Poll
 * briefly so a click right after load still finds a wallet that is installed.
 */
export async function waitForWallet(timeoutMs = 900): Promise<SolanaProvider | undefined> {
  const immediate = getWalletProvider();
  if (immediate) return immediate;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await new Promise((resolve) => window.setTimeout(resolve, 80));
    const provider = getWalletProvider();
    if (provider) return provider;
  }
  return undefined;
}

export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    // iPadOS 13+ reports a desktop Mac user agent but is still touch-first.
    (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

export function solanaInstallLinks() {
  return {
    phantom: 'https://phantom.app/',
    solflare: 'https://solflare.com/',
  };
}

/**
 * Universal links that reopen the current page inside a wallet's in-app
 * browser, where the wallet provider is injected. This is the supported path
 * on mobile browsers, which cannot run wallet extensions.
 */
export function walletBrowseLinks() {
  if (typeof window === 'undefined') {
    return { phantom: 'https://phantom.app/', solflare: 'https://solflare.com/' };
  }
  const target = encodeURIComponent(window.location.href);
  const ref = encodeURIComponent(window.location.origin);
  return {
    phantom: `https://phantom.app/ul/browse/${target}?ref=${ref}`,
    solflare: `https://solflare.com/ul/v1/browse/${target}?ref=${ref}`,
  };
}

function signatureBytes(res: { signature: Uint8Array } | Uint8Array): Uint8Array {
  return res instanceof Uint8Array ? res : res.signature;
}

export interface WalletSession {
  address: string;
  signature: string;
  verified: boolean;
  provider: 'phantom' | 'solflare' | 'solana';
}

/**
 * Connect a Solana wallet and prove ownership by signing a nonce.
 * The signature is verified locally with ed25519 (tweetnacl); in server mode the
 * exact same nonce is verified again by the API before a JWT is issued.
 */
export async function connectWallet(nonce: string): Promise<WalletSession> {
  const provider = await waitForWallet();
  if (!provider) throw new Error('NO_WALLET');
  const conn = await provider.connect();
  const address = conn.publicKey.toString();
  if (!provider.signMessage) throw new Error('WALLET_CANNOT_SIGN');
  const message = new TextEncoder().encode(nonce);
  const signed = await provider.signMessage(message, 'utf8');
  const sig = signatureBytes(signed);
  const verified = nacl.sign.detached.verify(message, sig, bs58.decode(address));
  return {
    address,
    signature: bs58.encode(sig),
    verified,
    provider: provider.isPhantom ? 'phantom' : provider.isSolflare ? 'solflare' : 'solana',
  };
}

export async function disconnectWallet(): Promise<void> {
  try {
    await getWalletProvider()?.disconnect?.();
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ */
/* Google Sign-In (Google Identity Services)                           */
/* ------------------------------------------------------------------ */

function loadGis(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-gis]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('GIS load failed')));
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.defer = true;
    s.dataset.gis = '1';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('GIS load failed'));
    document.head.appendChild(s);
  });
}

export interface GoogleProfile {
  sub: string;
  email?: string;
  name?: string;
  picture?: string;
}

function decodeJwtPayload(token: string): string {
  const part = token.split('.')[1] ?? '';
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  return decodeURIComponent(
    Array.from(atob(padded))
      .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
      .join(''),
  );
}

function profileFromCredential(credential: string): GoogleProfile {
  const payload = JSON.parse(decodeJwtPayload(credential));
  if (!payload?.sub) throw new Error('GOOGLE_BAD_CREDENTIAL');
  return { sub: payload.sub, email: payload.email, name: payload.name, picture: payload.picture };
}

export interface GoogleButtonOptions {
  text?: 'continue_with' | 'signin_with' | 'signup_with';
  width?: number;
}

/**
 * Render Google's real button into a container. Using the rendered button
 * preserves the user gesture, unlike programmatic One Tap prompts which are
 * often suppressed by mobile browsers and in-app webviews.
 */
export async function renderGoogleButton(
  parent: HTMLElement,
  clientId: string,
  onCredential: (profile: GoogleProfile) => void,
  onError: (message: string) => void,
  options: GoogleButtonOptions = {},
): Promise<void> {
  if (!clientId) throw new Error('NO_GOOGLE_CLIENT_ID');
  await loadGis();
  parent.replaceChildren();
  window.google.accounts.id.initialize({
    client_id: clientId,
    callback: (res: { credential: string }) => {
      try {
        onCredential(profileFromCredential(res.credential));
      } catch (err) {
        onError(err instanceof Error ? err.message : 'GOOGLE_BAD_CREDENTIAL');
      }
    },
    auto_select: false,
    cancel_on_tap_outside: true,
  });
  const width = Math.max(220, Math.min(options.width ?? 320, parent.clientWidth || 320));
  window.google.accounts.id.renderButton(parent, {
    theme: 'filled_black',
    size: 'large',
    shape: 'pill',
    text: options.text ?? 'continue_with',
    logo_alignment: 'left',
    width,
  });
}

/** Programmatic fallback used outside the auth dialog. Prefer renderGoogleButton. */
export async function signInWithGoogle(clientId: string): Promise<GoogleProfile> {
  if (!clientId) throw new Error('NO_GOOGLE_CLIENT_ID');
  await loadGis();
  const credential = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('GOOGLE_TIMEOUT')), 90_000);
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: (res: { credential: string }) => {
        clearTimeout(timer);
        resolve(res.credential);
      },
      auto_select: false,
      cancel_on_tap_outside: true,
    });
    window.google.accounts.id.prompt((notification: any) => {
      if (notification?.isNotDisplayed?.() || notification?.isSkippedMoment?.()) {
        clearTimeout(timer);
        reject(new Error('GOOGLE_DISMISSED'));
      }
    });
    window.google.accounts.id.renderButton(document.createElement('div'), {});
  });
  return profileFromCredential(credential);
}

/* ------------------------------------------------------------------ */
/* Payments                                                            */
/* ------------------------------------------------------------------ */

export async function getSolUsdPrice(): Promise<number> {
  try {
    const res = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd',
      { headers: { accept: 'application/json' } },
    );
    if (res.ok) {
      const json = await res.json();
      const p = json?.solana?.usd;
      if (typeof p === 'number' && p > 0) return p;
    }
  } catch {
    /* offline fallback */
  }
  return APP.solUsdFallback;
}

export interface PaymentResult {
  signature: string;
  solUsd: number;
  lamports: number;
  usd: number;
}

export interface ServerPaymentIntent {
  recipient: string;
  amountLamports: number;
  reference: string;
  memo: string;
}

const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

async function sendTransaction(
  tx: Transaction,
  connection: Connection,
): Promise<string> {
  const provider = getWalletProvider();
  if (!provider) throw new Error('NO_WALLET');
  let signature: string;
  if (provider.signAndSendTransaction) {
    const res = await provider.signAndSendTransaction(tx);
    signature = typeof res === 'string' ? res : res.signature;
  } else if (provider.signTransaction) {
    const signed = await provider.signTransaction(tx);
    signature = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false });
  } else {
    throw new Error('WALLET_CANNOT_SIGN_TX');
  }
  await connection.confirmTransaction(signature, 'confirmed').catch(() => undefined);
  return signature;
}

/**
 * Builds a SOL transfer to the service treasury, asks the user's wallet to
 * approve it, and returns the transaction signature for verification.
 * The treasury address is never displayed in the interface.
 */
export async function paySubscription(usd: number): Promise<PaymentResult> {
  const provider = getWalletProvider();
  if (!provider) throw new Error('NO_WALLET');
  let address = provider.publicKey?.toString();
  if (!address) {
    const conn = await provider.connect();
    address = conn.publicKey.toString();
  }
  const solUsd = await getSolUsdPrice();
  const lamports = usdToLamports(usd, solUsd);
  const connection = new Connection(APP.rpcUrl, 'confirmed');
  const from = new PublicKey(address);
  const to = new PublicKey(APP.treasury);
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports }));
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash;
  tx.feePayer = from;
  let signature: string;
  if (provider.signAndSendTransaction) {
    const res = await provider.signAndSendTransaction(tx);
    signature = typeof res === 'string' ? res : res.signature;
  } else if (provider.signTransaction) {
    const signed = await provider.signTransaction(tx);
    signature = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false });
  } else {
    throw new Error('WALLET_CANNOT_SIGN_TX');
  }
  await connection.confirmTransaction(signature, 'confirmed').catch(() => undefined);
  return { signature, solUsd, lamports, usd };
}

/**
 * Pay a server-issued intent. The reference account and memo bind this exact
 * transaction to one intent, so the server can reject replays and mismatches.
 */
export async function payIntent(intent: ServerPaymentIntent): Promise<PaymentResult> {
  const provider = getWalletProvider();
  if (!provider) throw new Error('NO_WALLET');
  let address = provider.publicKey?.toString();
  if (!address) {
    const conn = await provider.connect();
    address = conn.publicKey.toString();
  }
  const connection = new Connection(APP.rpcUrl, 'confirmed');
  const from = new PublicKey(address);
  const to = new PublicKey(intent.recipient);
  const reference = new PublicKey(intent.reference);
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: intent.amountLamports }),
    new TransactionInstruction({
      keys: [{ pubkey: reference, isSigner: false, isWritable: false }],
      programId: MEMO_PROGRAM_ID,
      data: new TextEncoder().encode(intent.memo) as unknown as Buffer,
    }),
  );
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash;
  tx.feePayer = from;
  const signature = await sendTransaction(tx, connection);
  return {
    signature,
    solUsd: 0,
    lamports: intent.amountLamports,
    usd: 0,
  };
}

export function explorerTx(sig: string): string {
  return `${APP.explorer}/tx/${sig}?cluster=mainnet-beta`;
}
