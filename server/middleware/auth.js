import { prisma } from '../db.js';

export default async function requireAuth(req, res, next) {
  const userId = req.session?.userId;
  if (!userId) return res.status(401).json({ message: 'Please log in' });

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.status !== 'active') {
    return res.status(401).json({ message: 'Your session has expired. Please log in again' });
  }

  req.user = user;
  next();
}

export function requireAdmin(req, res, next) {
  if (req.session?.admin) return next();
  return res.status(403).json({ message: 'Administrator access required.' });
}
