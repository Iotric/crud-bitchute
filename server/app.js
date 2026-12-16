import express from 'express';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import config from './config.js';
import { prisma } from './db.js';
import { sessionMiddleware } from './lib/session.js';
import { destroySession, duplicateMessage, newCsrf, saveSession } from './utils.js';
import { HttpError } from './lib/errors.js';
import authRoutes from './routes/auth.js';
import walletAuthRoutes from './routes/wallet-auth.js';
import walletCryptoRoutes from './routes/wallet-crypto.js';
import userRoutes from './routes/users.js';
import adminRoutes from './routes/admin.js';
import requireAuth from './middleware/auth.js';

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', config.trustProxy);

app.use(cors({ origin: config.frontendOrigin, credentials: true }));
app.use(express.json({ limit: '100kb' }));

app.get('/api/health/live', (_req, res) => res.json({ ok: true }));
app.get('/api/health/ready', async (_req, res) => {
  await prisma.$queryRaw`SELECT 1`;
  res.json({ ok: true });
});
app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.use('/api', rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false }));
app.use('/api', sessionMiddleware());
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    if (req.get('origin') !== config.frontendOrigin || req.get('x-csrf-token') !== req.session.csrf) {
      return res.status(403).json({ message: 'Origin or CSRF validation failed.' });
    }
  }
  next();
});

async function authConfig(req, res) {
  req.session.csrf ||= newCsrf();
  await saveSession(req);
  res.json({
    csrf: req.session.csrf,
    chainId: config.walletChainId,
    mode: 'plaintext-poc',
    walletPrivacyMode: config.walletPrivacyMode,
  });
}
app.get('/api/auth/config', authConfig);
app.get('/api/wallet-auth/config', authConfig);

app.post('/api/auth/logout', async (req, res) => {
  await destroySession(req);
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    sameSite: config.cookieSameSite,
    secure: config.cookieSecure,
  });
  res.json({ ok: true });
});

app.use('/api/auth', authRoutes);
app.use('/api/wallet-auth', walletAuthRoutes);
app.use('/api/wallet-crypto', walletCryptoRoutes);
app.use('/api/users', userRoutes);
app.use('/api/admin', adminRoutes);
app.get('/api/protected', requireAuth, (req, res) => {
  res.json({ verified: true, userId: req.user.id, at: new Date().toISOString() });
});

app.use((_req, res) => res.status(404).json({ message: 'Not found' }));
app.use((error, _req, res, _next) => {
  if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON' });
  const duplicate = duplicateMessage(error);
  if (duplicate) return res.status(409).json({ message: duplicate });
  if (error.code === 'P2025') return res.status(404).json({ message: 'Record not found' });
  if (error instanceof HttpError || error.status) {
    return res.status(error.status || 400).json({ message: error.message, error: error.message, ...(error.details || {}) });
  }
  console.error(error);
  res.status(500).json({ message: 'Something went wrong. Please try again' });
});

export default app;
