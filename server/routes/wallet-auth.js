import { Router } from 'express';
import { createHash } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { prisma } from '../db.js';
import requireAuth from '../middleware/auth.js';
import { establishSession, publicUser, walletUsername } from '../utils.js';
import { fail } from '../lib/errors.js';
import { getWalletCryptoConfig, validateEncryptedWallet } from '../lib/wallet-crypto-config.js';
import { encryptVerifiedWalletAddress } from '../lib/wallet-address-encryptor.js';
import {
  compensateWalletCiphertext,
  findWalletBindingIdByCiphertext,
  prewriteWalletCiphertext,
  stableWalletIds,
} from '../services/wallet-ciphertext-service.js';
import {
  consumeChallenge,
  createWalletChallenge,
  normalizeAddress,
  verifyWalletChallenge,
  walletLookup,
} from '../services/wallet-auth-service.js';

const router = Router();
router.use(rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false }));

router.post('/challenges', (req, res, next) => {
  if (req.body?.intent === 'reauthenticate') return requireAuth(req, res, next);
  next();
}, async (req, res) => {
  const { intent, chainId, address } = req.body || {};
  const normalized = normalizeAddress(address);
  const challenge = await createWalletChallenge(req, intent, chainId, normalized);
  res.json(challenge);
});

router.post('/challenges/:id/cancel', async (req, res) => {
  await prisma.authChallenge.updateMany({
    where: { id: req.params.id, sessionId: req.sessionID, usedAt: null },
    data: { usedAt: new Date() },
  });
  res.json({ ok: true });
});

router.post('/verify-registration', async (req, res) => {
  const { challengeId, signature } = req.body || {};
  const { identity, binding } = await verifyWalletChallenge({
    challengeId,
    signature,
    intent: 'register',
    sessionId: req.sessionID,
  });
  res.json({
    verified: true,
    lookup: walletLookup(identity, binding),
    result: { found: Boolean(binding), user: binding ? publicUser(binding.user) : null },
    canRegister: !binding,
  });
});

async function registerOrLogin(req, res, intent) {
  const { challengeId, signature, encryptedWallet } = req.body || {};
  const key = req.get('idempotency-key');
  if (!key || key.length > 100) fail(400, 'An idempotency key is required.');

  const digest = createHash('sha256').update(JSON.stringify(req.body)).digest('hex');
  const prior = await prisma.authRequest.findUnique({ where: { sessionId_key: { sessionId: req.sessionID, key } } });
  if (prior) {
    if (prior.digest !== digest) fail(409, 'This idempotency key was already used with a different request.');
    return res.json(prior.result);
  }

  const verified = await verifyWalletChallenge({ challengeId, signature, intent, sessionId: req.sessionID });
  let ciphertextWrite = null;
  let ciphertextLogin = null;
  if (intent === 'register') {
    const cryptoConfig = await getWalletCryptoConfig();
    if (cryptoConfig.enabled) {
      const encrypted = validateEncryptedWallet(encryptedWallet, cryptoConfig);
      const ids = stableWalletIds(req.sessionID, key);
      const prewrite = await prewriteWalletCiphertext({
        ...ids,
        identity: verified.identity,
        encrypted,
      });
      ciphertextWrite = { ...ids, encrypted, canCompensate: !prewrite.reused };
    }
  } else {
    const cryptoConfig = await getWalletCryptoConfig();
    if (cryptoConfig.enabled) {
      // Never trust a client-supplied login ciphertext: it is not bound to the
      // SIWE signer. Encrypt the address recovered from the verified signature.
      const encrypted = await encryptVerifiedWalletAddress(
        verified.identity.normalizedAddress,
        cryptoConfig,
      );
      ciphertextLogin = {
        walletBindingId: await findWalletBindingIdByCiphertext({
          identity: verified.identity,
          encrypted,
        }),
      };
    }
  }

  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
    await consumeChallenge(tx, verified.challenge);
    // Once encrypted login is enabled, a missing DataXX match stays missing;
    // never fall back to normalized_address and never bypass a DataXX error.
    const binding = intent === 'login' && ciphertextLogin
      ? (ciphertextLogin.walletBindingId
        ? await tx.walletBinding.findUnique({
          where: { id: ciphertextLogin.walletBindingId },
          include: { user: true },
        })
        : null)
      : await tx.walletBinding.findUnique({
        where: { namespace_chainId_normalizedAddress: verified.identity },
        include: { user: true },
      });

    let user;
    if (intent === 'register') {
      if (binding) fail(409, 'This wallet is already registered. Please sign in.');
      const now = new Date();
      for (let attempt = 0; attempt < 5 && !user; attempt += 1) {
        try {
          user = await tx.user.create({
            data: {
              name: 'Wallet User',
              username: walletUsername(),
              lastLoginAt: now,
            },
          });
        } catch (error) {
          if (error.code === 'P2002' && error.meta?.target?.includes('username')) continue;
          throw error;
        }
      }
      if (!user) fail(409, 'Could not allocate a username. Please try again.');
      await tx.walletBinding.create({
        data: {
          ...verified.identity,
          userId: user.id,
          ...(ciphertextWrite ? { id: ciphertextWrite.walletBindingId } : {}),
        },
      });
    } else {
      if (!binding) fail(400, 'This wallet is not registered.');
      if (binding.status !== 'active' || binding.user.status !== 'active') fail(403, 'This account is disabled.');
      user = await tx.user.update({ where: { id: binding.userId }, data: { lastLoginAt: new Date() } });
    }

    const payload = {
      user: publicUser(user),
      wallet: verified.identity,
      lookup: walletLookup(verified.identity, intent === 'register' ? null : binding),
    };
    await tx.authRequest.create({
      data: {
        sessionId: req.sessionID,
        key,
        digest,
        result: JSON.parse(JSON.stringify(payload)),
      },
    });
    return payload;
    });
  } catch (error) {
    if (ciphertextWrite?.canCompensate) {
      try {
        await compensateWalletCiphertext(ciphertextWrite.ciphertextId, ciphertextWrite.walletBindingId);
      } catch {
        console.error('Orphaned encrypted wallet record requires cleanup.', {
          code: 'WALLET_CIPHERTEXT_COMPENSATION_FAILED',
          keyGeneration: ciphertextWrite.encrypted.keyGeneration,
          fingerprint: ciphertextWrite.encrypted.fingerprint.slice(0, 16),
        });
      }
    }
    throw error;
  }

  await establishSession(req, { userId: result.user.id, authMethod: 'wallet' });
  res.json(result);
}

router.post('/register', (req, res) => registerOrLogin(req, res, 'register'));
router.post('/login', (req, res) => registerOrLogin(req, res, 'login'));

router.post('/reauthenticate', requireAuth, async (req, res) => {
  const { challengeId, signature } = req.body || {};
  const verified = await verifyWalletChallenge({
    challengeId,
    signature,
    intent: 'reauthenticate',
    sessionId: req.sessionID,
    userId: req.user.id,
  });
  await prisma.$transaction((tx) => consumeChallenge(tx, verified.challenge));
  const reauthenticatedAt = new Date().toISOString();
  await establishSession(req, {
    userId: req.user.id,
    authMethod: 'wallet',
    walletReauthenticatedAt: reauthenticatedAt,
  });
  res.json({ ok: true, reauthenticatedAt });
});

export default router;
