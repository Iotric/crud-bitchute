import assert from 'node:assert/strict';
import test from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test-only.invalid/accountly';
process.env.SESSION_SECRET ||= 'unit-test-only-session-secret';

const { requireAdmin } = await import('../middleware/auth.js');
const { readAdminWalletDatabaseView } = await import('../services/wallet-database-view-service.js');

const now = new Date('2026-12-16T00:00:00.000Z');
const binding = {
  id: 'binding-1',
  namespace: 'eip155',
  chainId: 11155111,
  normalizedAddress: '0xd0156058cb20ed4e07189eabe2f2d189ea24360b',
  status: 'active',
  createdAt: now,
  updatedAt: now,
};
const user = {
  id: 'user-1',
  name: 'Demo One',
  username: 'demo-one',
  email: 'one@example.test',
  passwordHash: 'secret-one',
  avatarUrl: null,
  bio: 'First demo',
  country: '',
  onboarded: true,
  status: 'active',
  createdAt: now,
  updatedAt: now,
  lastLoginAt: now,
  walletBindings: [binding],
};
const secondUser = {
  ...user,
  id: 'user-2',
  name: 'Demo Two',
  username: 'demo-two',
  email: null,
  passwordHash: 'secret-two',
  walletBindings: [],
};

function adminPrisma(users) {
  return {
    user: {
      findMany: async (options) => {
        assert.equal(options.take, undefined);
        return users;
      },
    },
  };
}

function ciphertextRow(bindingId = binding.id) {
  return {
    id: `ciphertext-${bindingId}`,
    wallet_binding_id: bindingId,
    namespace: 'eip155',
    chain_id: 11155111,
    address_ciphertext: Buffer.from('3003020101'),
    key_generation: 'keyxx-poc-modern-v1',
    cipher_format: 'keyxx-cipherstring-asn1',
    created_at: now,
    updated_at: now,
  };
}

test('the all-user database view requires the existing administrator session', () => {
  const response = {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  requireAdmin({ session: {} }, response, () => assert.fail('non-admin request passed middleware'));
  assert.equal(response.statusCode, 403);

  let passed = false;
  requireAdmin({ session: { admin: true } }, response, () => { passed = true; });
  assert.equal(passed, true);
});

test('returns every user and batch-matches ciphertext to owned bindings', async () => {
  const queries = [];
  const result = await readAdminWalletDatabaseView({
    prismaClient: adminPrisma([user, secondUser]),
    query: async (sql, values) => {
      queries.push({ sql, values });
      return [ciphertextRow(), ciphertextRow('orphan-binding')];
    },
  });

  assert.equal(result.scope, 'admin-all-users');
  assert.equal(result.users.length, 2);
  assert.equal(result.users[0].wallets[0].ciphertext.storage.ciphertextHex, '3003020101');
  assert.equal(result.users[1].wallets.length, 0);
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].values, []);
  assert.equal(JSON.stringify(result).includes('secret-one'), false);
  assert.equal(JSON.stringify(result).includes('secret-two'), false);
  assert.equal(JSON.stringify(result).includes('orphan-binding'), false);
});

test('does not query DataXX when no user has a wallet binding', async () => {
  const result = await readAdminWalletDatabaseView({
    prismaClient: adminPrisma([secondUser]),
    query: async () => assert.fail('unexpected DataXX query'),
  });
  assert.equal(result.users.length, 1);
  assert.deepEqual(result.users[0].wallets, []);
});
