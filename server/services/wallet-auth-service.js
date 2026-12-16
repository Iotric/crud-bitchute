import { randomUUID } from 'node:crypto';
import { SiweMessage, generateNonce } from 'siwe';
import { getAddress } from 'ethers';
import { prisma } from '../db.js';
import config from '../config.js';
import { fail } from '../lib/errors.js';

export function normalizeAddress(address) {
  try {
    return getAddress(address).toLowerCase();
  } catch {
    fail(400, 'Invalid wallet address.');
  }
}

export async function createWalletChallenge(req, intent, chainId, address) {
  if (!['register', 'login', 'reauthenticate'].includes(intent) || chainId !== config.walletChainId) {
    fail(400, 'Unsupported action or chain.');
  }
  if (intent === 'reauthenticate' && !req.user) fail(401, 'Please log in');

  const checksumAddress = getAddress(address);
  const id = randomUUID();
  const nonce = generateNonce();
  const expiresAt = new Date(Date.now() + config.challengeTtlMs);
  const message = new SiweMessage({
    domain: new URL(config.frontendOrigin).host,
    address: checksumAddress,
    statement: `Accountly Wallet Authentication: ${intent}. Challenge ${id}`,
    uri: config.frontendOrigin,
    version: '1',
    chainId,
    nonce,
    issuedAt: new Date().toISOString(),
    expirationTime: expiresAt.toISOString(),
  }).prepareMessage();

  await prisma.authChallenge.create({
    data: {
      id,
      sessionId: req.sessionID,
      userId: intent === 'reauthenticate' ? req.user.id : null,
      intent,
      message,
      nonce,
      expiresAt,
    },
  });
  return { id, message };
}

export async function verifyWalletChallenge({ challengeId, signature, intent, sessionId, userId = null }) {
  const challenge = await prisma.authChallenge.findUnique({ where: { id: challengeId } });
  if (!challenge || challenge.sessionId !== sessionId || challenge.intent !== intent || challenge.usedAt || challenge.expiresAt <= new Date()) {
    fail(400, 'The challenge is invalid or has expired.');
  }
  if (intent === 'reauthenticate' && challenge.userId !== userId) fail(403, 'The challenge belongs to a different user.');

  let message;
  try {
    message = new SiweMessage(challenge.message);
    const verified = await message.verify({
      signature,
      domain: new URL(config.frontendOrigin).host,
      nonce: message.nonce,
    });
    if (!verified.success) fail(400, 'Invalid signature.');
  } catch (error) {
    if (error.status) throw error;
    fail(400, 'Wallet signature verification failed.');
  }
  if (message.chainId !== config.walletChainId) fail(400, 'Unsupported chain.');

  const identity = {
    namespace: 'eip155',
    chainId: String(message.chainId),
    normalizedAddress: message.address.toLowerCase(),
  };
  // Login identity is resolved by DataXX ciphertext equality after signature
  // verification. Registration preflight and reauthentication keep their
  // existing plaintext binding checks.
  const binding = intent === 'login' ? null : await prisma.walletBinding.findUnique({
    where: {
      namespace_chainId_normalizedAddress: {
        namespace: identity.namespace,
        chainId: identity.chainId,
        normalizedAddress: identity.normalizedAddress,
      },
    },
    include: { user: true },
  });

  if (intent === 'reauthenticate' && (!binding || binding.userId !== userId || binding.status !== 'active')) {
    fail(403, 'This wallet is not actively bound to the current user.');
  }
  return { challenge, message, identity, binding };
}

export async function consumeChallenge(tx, challenge) {
  const result = await tx.authChallenge.updateMany({
    where: { id: challenge.id, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (result.count !== 1) fail(400, 'The challenge has already been used or has expired.');
}

export function walletLookup(identity, binding) {
  return {
    verified: true,
    query: {
      table: 'wallet_bindings',
      identity,
    },
    result: {
      found: Boolean(binding),
      user: binding ? { id: binding.user.id, status: binding.user.status } : null,
    },
  };
}
