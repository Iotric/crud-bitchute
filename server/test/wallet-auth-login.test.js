import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { Wallet } from 'ethers';
import { SiweMessage } from 'siwe';

process.env.DATABASE_URL ||= 'postgresql://test-only.invalid/accountly';
process.env.SESSION_SECRET ||= 'unit-test-only-session-secret';

const { prisma } = await import('../db.js');
const { verifyWalletChallenge } = await import('../services/wallet-auth-service.js');

test('login signature verification never performs a plaintext wallet binding lookup', async (t) => {
  const wallet = Wallet.createRandom();
  const nonce = randomBytes(8).toString('hex');
  const message = new SiweMessage({
    domain: 'localhost:3000',
    address: wallet.address,
    statement: 'Accountly ciphertext login test',
    uri: 'http://localhost:3000',
    version: '1',
    chainId: 11155111,
    nonce,
    issuedAt: new Date().toISOString(),
    expirationTime: new Date(Date.now() + 60_000).toISOString(),
  });
  const prepared = message.prepareMessage();
  const signature = await wallet.signMessage(prepared);
  const challenge = {
    id: 'ciphertext-login-challenge',
    sessionId: 'ciphertext-login-session',
    userId: null,
    intent: 'login',
    message: prepared,
    nonce,
    expiresAt: new Date(Date.now() + 60_000),
    usedAt: null,
  };

  let challengeCalls = 0;
  let plaintextCalls = 0;
  const originalChallengeLookup = prisma.authChallenge.findUnique;
  const originalPlaintextLookup = prisma.walletBinding.findUnique;
  t.after(() => {
    prisma.authChallenge.findUnique = originalChallengeLookup;
    prisma.walletBinding.findUnique = originalPlaintextLookup;
  });
  prisma.authChallenge.findUnique = async () => {
    challengeCalls += 1;
    return challenge;
  };
  prisma.walletBinding.findUnique = async () => {
    plaintextCalls += 1;
    throw new Error('plaintext wallet lookup must not run during login');
  };

  const verified = await verifyWalletChallenge({
    challengeId: challenge.id,
    signature,
    intent: 'login',
    sessionId: challenge.sessionId,
  });

  assert.equal(verified.identity.normalizedAddress, wallet.address.toLowerCase());
  assert.equal(verified.binding, null);
  assert.equal(challengeCalls, 1);
  assert.equal(plaintextCalls, 0);
});
