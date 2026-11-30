export const APP = {
  name: 'Living Memory',
  tagline: 'The mind layer for autonomous agents',
  version: '0.1.0',
  build: (import.meta.env.VITE_BUILD_ID as string) || 'dev',
  repo: 'https://github.com/pawloblock-byte/living-memory',
  license: 'MIT',
  plan: {
    priceUsd: 19,
    trialDays: 7,
    graceDays: 3,
    periodDays: 30,
  },
  network: 'mainnet-beta' as const,
  rpcUrl: (import.meta.env.VITE_SOLANA_RPC as string) || 'https://api.mainnet-beta.solana.com',
  /**
   * The treasury that receives service fees. It is never rendered anywhere in
   * the UI, only used to build the wallet-approved transfer. In server mode the
   * API owns this and the browser never needs it.
   */
  treasury: (import.meta.env.VITE_TREASURY_ADDRESS as string) || 'HfsGkUaCxKbgvhBfJfpr3oLrdbWTrYZnuR6x2HX5fhyS',
  solUsdFallback: Number(import.meta.env.VITE_SOL_USD_FALLBACK || 180),
  googleClientId: (import.meta.env.VITE_GOOGLE_CLIENT_ID as string) || '',
  apiUrl: (import.meta.env.VITE_API_URL as string) || '',
  explorer: 'https://explorer.solana.com',
} as const;

export const STORAGE_KEYS = {
  config: 'living-memory:config',
  engine: 'living-memory:engine',
  crypto: 'living-memory:crypto',
  vault: 'living-memory:vault',
} as const;
