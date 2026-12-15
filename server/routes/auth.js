import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { prisma } from '../db.js';
import { firstError } from '../validate.js';
import {
  duplicateMessage,
  establishSession,
  hashPassword,
  publicUser,
  verifyPassword,
} from '../utils.js';
import { fail } from '../lib/errors.js';

const router = Router();
const loginLimit = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });

router.post('/signup', async (req, res) => {
  const body = req.body || {};
  const error = firstError(body, ['name', 'username', 'email', 'password']);
  if (error) fail(400, error);

  const email = body.email.trim().toLowerCase();
  const username = body.username.trim().toLowerCase();
  if (await prisma.user.findUnique({ where: { email } })) fail(409, 'Email already in use');
  if (await prisma.user.findUnique({ where: { username } })) fail(409, 'Username taken');

  try {
    const user = await prisma.user.create({
      data: {
        name: body.name.trim(),
        username,
        email,
        passwordHash: await hashPassword(body.password),
        lastLoginAt: new Date(),
      },
    });
    await establishSession(req, { userId: user.id, authMethod: 'password' });
    res.status(201).json({ user: publicUser(user) });
  } catch (error) {
    const duplicate = duplicateMessage(error);
    if (duplicate) fail(409, duplicate);
    throw error;
  }
});

router.post('/login', loginLimit, async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    fail(400, 'Email and password are required');
  }

  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user || user.status !== 'active' || !(await verifyPassword(password, user.passwordHash))) {
    fail(401, 'Invalid email or password');
  }

  const updated = await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await establishSession(req, { userId: user.id, authMethod: 'password' });
  res.json({ user: publicUser(updated) });
});

export default router;
