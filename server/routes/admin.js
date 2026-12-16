import { Router } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import config from '../config.js';
import { prisma } from '../db.js';
import { requireAdmin } from '../middleware/auth.js';
import { establishSession, publicUser } from '../utils.js';
import { fail } from '../lib/errors.js';
import { deleteUserAccount } from '../services/user-service.js';
import { readAdminWalletDatabaseView } from '../services/wallet-database-view-service.js';

const router = Router();
const adminLoginLimit = rateLimit({ windowMs: 60_000, limit: 8, standardHeaders: 'draft-7', legacyHeaders: false });

router.post('/login', adminLoginLimit, async (req, res) => {
  const actual = createHash('sha256').update(String(req.body?.password || '')).digest();
  const expected = createHash('sha256').update(config.adminPassword || 'not-configured').digest();
  if (!config.adminPassword || !timingSafeEqual(actual, expected)) fail(401, 'Administrator password is incorrect.');
  await establishSession(req, { admin: true, authMethod: 'admin' });
  res.json({ ok: true });
});

router.get('/database-view', requireAdmin, async (_req, res) => {
  res.json(await readAdminWalletDatabaseView());
});

router.get('/users', requireAdmin, async (_req, res) => {
  const users = await prisma.user.findMany({
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { walletBindings: true },
  });
  res.json(users.map((user) => ({
    ...publicUser(user),
    wallets: user.walletBindings.map((binding) => ({
      id: binding.id,
      namespace: binding.namespace,
      chainId: binding.chainId,
      normalizedAddress: binding.normalizedAddress,
      status: binding.status,
    })),
  })));
});

router.patch('/users/:id/status', requireAdmin, async (req, res) => {
  const { status } = req.body || {};
  if (!['active', 'disabled'].includes(status)) fail(400, 'Invalid account status.');
  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.user.update({ where: { id: req.params.id }, data: { status } });
    await tx.auditLog.create({
      data: { actorType: 'admin', targetUserId: user.id, action: status },
    });
    return user;
  });
  res.json({ user: publicUser(result) });
});

router.delete('/users/:id', requireAdmin, async (req, res) => {
  await prisma.auditLog.create({
    data: { actorType: 'admin', targetUserId: req.params.id, action: 'delete-requested' },
  });
  await deleteUserAccount(req.params.id);
  res.json({ ok: true });
});

export default router;
