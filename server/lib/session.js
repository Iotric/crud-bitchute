import session from 'express-session';
import { randomBytes } from 'node:crypto';
import config from '../config.js';
import { prisma } from '../db.js';

class PrismaSessionStore extends session.Store {
  async get(sid, callback) {
    try {
      const row = await prisma.session.findUnique({ where: { sid } });
      if (!row) return callback(null, null);
      if (row.expiresAt.getTime() <= Date.now()) {
        await prisma.session.deleteMany({ where: { sid } });
        return callback(null, null);
      }
      callback(null, row.data);
    } catch (error) {
      callback(error);
    }
  }

  async set(sid, data, callback = () => {}) {
    try {
      const maxAge = data.cookie?.originalMaxAge || config.sessionTtlMs;
      const expiresAt = new Date(Date.now() + maxAge);
      await prisma.session.upsert({
        where: { sid },
        create: { sid, data, expiresAt },
        update: { data, expiresAt },
      });
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  async destroy(sid, callback = () => {}) {
    try {
      await prisma.session.deleteMany({ where: { sid } });
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  async touch(sid, data, callback = () => {}) {
    try {
      const maxAge = data.cookie?.originalMaxAge || config.sessionTtlMs;
      await prisma.session.updateMany({
        where: { sid },
        data: { expiresAt: new Date(Date.now() + maxAge) },
      });
      callback(null);
    } catch (error) {
      callback(error);
    }
  }
}

export function sessionMiddleware() {
  return session({
    name: config.cookieName,
    store: new PrismaSessionStore(),
    secret: config.sessionSecret,
    genid: () => randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
    rolling: false,
    cookie: {
      httpOnly: true,
      sameSite: config.cookieSameSite,
      secure: config.cookieSecure,
      maxAge: config.sessionTtlMs,
    },
  });
}
