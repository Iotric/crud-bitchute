import { randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import config from './config.js';

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    avatarUrl: user.avatarUrl,
    bio: user.bio,
    country: user.country,
    onboarded: user.onboarded,
    status: user.status,
    hasPassword: Boolean(user.passwordHash),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastLoginAt: user.lastLoginAt,
  };
}

export function duplicateMessage(error) {
  if (error?.code !== 'P2002') return null;
  const targets = error.meta?.target || [];
  const fields = Array.isArray(targets) ? targets : [targets];
  if (fields.includes('email')) return 'Email already in use';
  if (fields.includes('username')) return 'Username taken';
  if (fields.includes('normalized_address') || fields.includes('wallet_bindings_namespace_chain_id_normalized_address_key')) {
    return 'This wallet is already registered. Please sign in.';
  }
  return 'Already exists';
}

export function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

export function verifyPassword(password, hash) {
  if (!hash) return Promise.resolve(false);
  return bcrypt.compare(password, hash);
}

export function newCsrf() {
  return randomBytes(24).toString('hex');
}

export function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

export async function establishSession(req, values) {
  await new Promise((resolve, reject) => {
    req.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
  for (const [key, value] of Object.entries(values)) req.session[key] = value;
  req.session.csrf = newCsrf();
  await saveSession(req);
}

export function destroySession(req) {
  return new Promise((resolve, reject) => {
    req.session.destroy((error) => (error ? reject(error) : resolve()));
  });
}

export function hasRecentWalletAuthentication(req) {
  const timestamp = req.session.walletReauthenticatedAt;
  if (!timestamp) return false;
  const time = new Date(timestamp).getTime();
  return Number.isFinite(time) && Date.now() - time <= config.reauthenticationTtlMs;
}

export function walletUsername() {
  return `wc_${randomBytes(9).toString('hex')}`.slice(0, 20);
}
