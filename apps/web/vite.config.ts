import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { nodePolyfills } from 'vite-plugin-node-polyfills';

const isPages = process.env.GITHUB_PAGES === '1';

function originOf(value: string | undefined, fallback: string): string {
  try {
    return new URL(value || fallback).origin;
  } catch {
    return fallback;
  }
}

/**
 * Inject a strict CSP into the production HTML. Meta CSP cannot express
 * frame-ancestors; the nginx image adds that plus HSTS and other headers.
 * GitHub Pages cannot send custom headers, so the meta policy is the baseline
 * there. We stay compatible with Google Identity Services and the configured
 * RPC / API origins, and forbid eval, inline scripts and third-party JS.
 */
function securityCsp(mode: string): Plugin {
  const env = loadEnv(mode, process.cwd(), '');
  // VITE_* may arrive as a real build env (Docker/CI) or from a local .env file.
  const rpcValue = process.env.VITE_SOLANA_RPC || env.VITE_SOLANA_RPC;
  const apiValue = process.env.VITE_API_URL || env.VITE_API_URL;
  const rpc = originOf(rpcValue, 'https://api.mainnet-beta.solana.com');
  const rpcWs = rpc.replace(/^http/, 'ws');
  const api = apiValue ? originOf(apiValue, '') : '';
  const connect = Array.from(
    new Set([
      "'self'",
      rpc,
      rpcWs,
      api,
      'https://api.coingecko.com',
      'https://accounts.google.com',
      'https://oauth2.googleapis.com',
    ].filter(Boolean)),
  ).join(' ');
  // Wallet extensions inject their web-accessible provider scripts (and some
  // use an extension-origin iframe) into the page. Allowing extension schemes
  // keeps wallet login working without opening the door to inline or remote
  // JavaScript: an attacker cannot host code on an installed extension's
  // origin, and a malicious extension already has host access.
  const walletSchemes = 'chrome-extension: moz-extension: safari-web-extension:';
  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    `script-src 'self' https://accounts.google.com https://apis.google.com ${walletSchemes}`,
    "style-src 'self' 'unsafe-inline' https://accounts.google.com",
    "img-src 'self' data: blob: https://www.gstatic.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    `connect-src ${connect} ${walletSchemes}`,
    `frame-src https://accounts.google.com ${walletSchemes}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "form-action 'self'",
  ].join('; ');

  return {
    name: 'living-memory-csp',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: csp },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: isPages ? '/living-memory/' : '/',
  plugins: [
    react(),
    nodePolyfills({
      globals: { Buffer: true, global: true, process: true },
      protocolImports: true,
      // Exclude polyfills we do not need: `vm` keeps eval out of the bundle, and
      // the Node `crypto` polyfill (crypto-browserify/elliptic) is unnecessary —
      // the browser's native Web Crypto is used instead. Smaller attack surface.
      exclude: ['vm', 'crypto'],
    }),
    securityCsp(mode),
  ],
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1600,
  },
  server: { host: '0.0.0.0', port: 5173 },
  preview: { host: '0.0.0.0', port: 4173 },
}));
