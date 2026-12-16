import { Router } from 'express';
import { prisma } from '../db.js';
import requireAuth from '../middleware/auth.js';
import { validators, firstError } from '../validate.js';
import {
  duplicateMessage,
  destroySession,
  hashPassword,
  hasRecentWalletAuthentication,
  publicUser,
  verifyPassword,
} from '../utils.js';
import { fail } from '../lib/errors.js';
import { deleteUserAccount } from '../services/user-service.js';
import { readWalletDatabaseView } from '../services/wallet-database-view-service.js';
import config from '../config.js';

const router = Router();
router.use(requireAuth);

const EDITABLE = ['name', 'username', 'email', 'avatarUrl', 'bio', 'country', 'onboarded'];

router.get('/me', async (req, res) => {
  const wallets = await prisma.walletBinding.findMany({
    where: { userId: req.user.id },
    select: { id: true, namespace: true, chainId: true, normalizedAddress: true, status: true },
  });
  res.json({ user: publicUser(req.user), wallets });
});

router.get('/me/database-view', async (req, res) => {
  res.json(await readWalletDatabaseView(req.user));
});

router.patch('/me', async (req, res) => {
  const body = req.body || {};
  const fields = EDITABLE.filter((field) => body[field] !== undefined);
  if (!fields.length) fail(400, 'Nothing to update');

  const fieldsToValidate = fields.filter((field) => !(field === 'email' && body[field] === ''));
  const error = firstError(body, fieldsToValidate);
  if (error) fail(400, error);

  const data = {};
  for (const field of fields) {
    let value = body[field];
    if (typeof value === 'string') value = value.trim();
    if (field === 'email' || field === 'username') value = value.toLowerCase();
    if (field === 'email' && value === '') value = null;
    data[field] = value ?? '';
  }

  if (data.email && await prisma.user.findFirst({ where: { email: data.email, NOT: { id: req.user.id } } })) {
    fail(409, 'Email already in use');
  }
  if (data.username && await prisma.user.findFirst({ where: { username: data.username, NOT: { id: req.user.id } } })) {
    fail(409, 'Username taken');
  }

  try {
    const user = await prisma.user.update({ where: { id: req.user.id }, data });
    res.json({ user: publicUser(user) });
  } catch (error) {
    const duplicate = duplicateMessage(error);
    if (duplicate) fail(409, duplicate);
    throw error;
  }
});

router.patch('/me/password', async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  const error = validators.password(newPassword);
  if (error) fail(400, error.replace('Password', 'New password'));

  if (req.user.passwordHash) {
    if (typeof currentPassword !== 'string' || !currentPassword) fail(400, 'Current password is required');
    if (!(await verifyPassword(currentPassword, req.user.passwordHash))) fail(401, 'Current password is incorrect');
  } else if (!hasRecentWalletAuthentication(req)) {
    fail(401, 'Wallet reauthentication is required before setting a password');
  }

  await prisma.user.update({
    where: { id: req.user.id },
    data: { passwordHash: await hashPassword(newPassword) },
  });
  res.json({ message: req.user.passwordHash ? 'Password updated' : 'Password set' });
});

router.delete('/me', async (req, res) => {
  const { password } = req.body || {};
  const passwordVerified = typeof password === 'string' && password
    ? await verifyPassword(password, req.user.passwordHash)
    : false;

  if (!passwordVerified && !hasRecentWalletAuthentication(req)) {
    fail(401, req.user.passwordHash ? 'Incorrect password or recent wallet authentication required' : 'Recent wallet authentication required');
  }

  await deleteUserAccount(req.user.id);
  await destroySession(req);
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    sameSite: config.cookieSameSite,
    secure: config.cookieSecure,
  });
  res.json({ message: 'Account deleted' });
});

export default router;
