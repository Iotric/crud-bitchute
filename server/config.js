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
};

export default config;
