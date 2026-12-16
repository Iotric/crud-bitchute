import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env'), quiet: true });

const REQUIRED = ['DATABASE_URL', 'SESSION_SECRET'];
for (const key of REQUIRED) {
  if (!process.env[key]) throw new Error(`Missing env: ${key}`);
}

const port = Number(process.env.PORT) || 5050;
const apiOrigin = process.env.API_ORIGIN || `http://localhost:${port}`;
const walletPrivacyMode = process.env.WALLET_PRIVACY_MODE || 'plaintext';
if (!['plaintext', 'dual_write'].includes(walletPrivacyMode)) {
  throw new Error('WALLET_PRIVACY_MODE must be plaintext or dual_write');
}

const config = {
  port,
  host: process.env.HOST || '127.0.0.1',
  databaseUrl: process.env.DATABASE_URL,
  sessionSecret: process.env.SESSION_SECRET,
  frontendOrigin: process.env.FRONTEND_ORIGIN || process.env.CLIENT_URL || 'http://localhost:3000',
  apiOrigin,
  adminPassword: process.env.ADMIN_PASSWORD || null,
  trustProxy: process.env.TRUST_PROXY === '1' ? 1 : false,
  cookieName: process.env.COOKIE_NAME || 'accountly_sid',
  cookieSameSite: process.env.COOKIE_SAMESITE || 'lax',
  cookieSecure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : apiOrigin.startsWith('https:'),
  sessionTtlMs: Number(process.env.SESSION_TTL_MS) || 60 * 60 * 1000,
  walletChainId: 11155111,
  challengeTtlMs: 5 * 60 * 1000,
  reauthenticationTtlMs: 10 * 60 * 1000,
  walletPrivacyMode,
  walletCrypto: {
    keyGeneration: process.env.WALLET_CRYPTO_KEY_GENERATION || '',
    publicKeyPath: process.env.WALLET_CRYPTO_PUBLIC_KEY_PATH || '',
    manifestPath: process.env.WALLET_CRYPTO_MANIFEST_PATH || '',
    maxCiphertextBytes: 16 * 1024,
  },
  dataxx: {
    dsn: process.env.DATAXX_DSN || '',
    connectionLimit: Math.min(Math.max(Number(process.env.DATAXX_CONNECTION_LIMIT) || 2, 1), 5),
    queryTimeoutMs: Math.min(Math.max(Number(process.env.DATAXX_QUERY_TIMEOUT_MS) || 10_000, 1_000), 30_000),
  },
};

export default config;
