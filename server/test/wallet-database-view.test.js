import assert from 'node:assert/strict';
import test from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test-only.invalid/accountly';
process.env.SESSION_SECRET ||= 'unit-test-only-session-secret';

const requireAuth = (await import('../middleware/auth.js')).default;
const {
  decodeStoredWalletCiphertext,
  readWalletDatabaseView,
} = await import('../services/wallet-database-view-service.js');

const now = new Date('2026-12-16T00:00:00.000Z');
const user = {
  id: 'user-1',
  name: 'Demo User',
  username: 'demo',
  email: 'demo@example.test',
  passwordHash: 'never-return-this',
  avatarUrl: null,
  bio: '',
  country: '',
  onboarded: true,
  status: 'active',
  createdAt: now,
  updatedAt: now,
  lastLoginAt: now,
};
const binding = {
  id: 'binding-1',
  namespace: 'eip155',
  chainId: 11155111,
  normalizedAddress: '0xd0156058cb20ed4e07189eabe2f2d189ea24360b',
  status: 'active',
  createdAt: now,
  updatedAt: now,
};

function fakePrisma(bindings) {
  return {
    walletBinding: {
      findMany: async (options) => {
        assert.equal(options.where.userId, user.id);
        return bindings;
      },
    },
  };
}

test('the database view requires an authenticated session', async () => {
  const response = {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await requireAuth({ session: {} }, response, () => assert.fail('unauthenticated request passed middleware'));
  assert.equal(response.statusCode, 401);
});

test('returns only the current user and the bound wallet ciphertext', async () => {
  const queries = [];
  const result = await readWalletDatabaseView(user, {
    prismaClient: fakePrisma([binding]),
    query: async (sql, values) => {
      queries.push({ sql, values });
      return [{
        id: 'ciphertext-1',
        wallet_binding_id: binding.id,
        namespace: 'eip155',
        chain_id: 11155111,
        address_ciphertext: Buffer.from('3003020101', 'utf8'),
        key_generation: 'keyxx-poc-modern-v1',
        cipher_format: 'keyxx-cipherstring-asn1',
        created_at: now,
        updated_at: now,
      }];
    },
  });

  assert.equal(result.scope, 'current-user');
  assert.equal(result.user.id, user.id);
  assert.equal(result.user.hasPassword, true);
  assert.equal('passwordHash' in result.user, false);
  assert.equal(JSON.stringify(result).includes(user.passwordHash), false);
  assert.equal(result.wallets[0].ciphertext.storage.byteLength, 10);
  assert.equal(result.wallets[0].ciphertext.storage.ciphertextHex, '3003020101');
  assert.equal(result.wallets[0].ciphertext.storage.columnType, 'BYTEA');
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /FROM wallet_address_ciphertexts/);
  assert.deepEqual(queries[0].values, [binding.id]);
});

test('returns an empty wallet list without querying encrypted storage', async () => {
  const result = await readWalletDatabaseView(user, {
    prismaClient: fakePrisma([]),
    query: async () => assert.fail('unexpected encrypted storage query'),
  });
  assert.deepEqual(result.wallets, []);
});

test('shows a missing ciphertext as an empty state', async () => {
  const result = await readWalletDatabaseView(user, {
    prismaClient: fakePrisma([binding]),
    query: async () => [],
  });
  assert.equal(result.wallets[0].ciphertext, null);
});

test('rejects malformed or oversized stored ciphertext', () => {
  for (const value of [null, '', 'abc', 'not-hex', Buffer.alloc(64 * 1024 + 1, 0x61)]) {
    assert.throws(() => decodeStoredWalletCiphertext(value), (error) => error.status === 503);
  }
});

test('does not expose a ciphertext row attached to another binding', async () => {
  await assert.rejects(readWalletDatabaseView(user, {
    prismaClient: fakePrisma([binding]),
    query: async () => [{
      id: 'ciphertext-other',
      wallet_binding_id: 'binding-other',
      address_ciphertext: Buffer.from('3003020101'),
    }],
  }), (error) => error.status === 503 && error.details?.code === 'WALLET_CIPHERTEXT_MISMATCH');
});
