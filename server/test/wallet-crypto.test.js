import assert from 'node:assert/strict';
import test from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test-only.invalid/accountly';
process.env.SESSION_SECRET ||= 'unit-test-only-session-secret';

const { validateEncryptedWallet } = await import('../lib/wallet-crypto-config.js');
const { dataxxEnvelope, stableWalletIds } = await import('../services/wallet-ciphertext-service.js');

const published = {
  enabled: true,
  keyGeneration: 'generation-test',
  cipherFormat: 'keyxx-cipherstring-asn1',
  algorithm: 'keyxx-cipherstring-public',
  maxCiphertextBytes: 16 * 1024,
};
const der = Buffer.from([0x30, 0x03, 0x02, 0x01, 0x01]);
const valid = {
  ciphertext: der.toString('base64url'),
  keyGeneration: published.keyGeneration,
  cipherFormat: published.cipherFormat,
  algorithm: published.algorithm,
};

test('validates and decodes the active wallet ciphertext generation', () => {
  const actual = validateEncryptedWallet(valid, published);
  assert.deepEqual(actual.der, der);
  assert.match(actual.fingerprint, /^[a-f0-9]{64}$/);
});

test('rejects non-canonical, wrong-generation, oversized and non-DER inputs', () => {
  for (const candidate of [
    { ...valid, ciphertext: `${valid.ciphertext}=` },
    { ...valid, keyGeneration: 'wrong-generation' },
    { ...valid, ciphertext: Buffer.from([1, 2, 3]).toString('base64url') },
    { ...valid, ciphertext: 'A'.repeat(22_000) },
    { ...valid, extra: 'not-allowed' },
  ]) {
    assert.throws(() => validateEncryptedWallet(candidate, published), (error) => error.status === 400);
  }
});

test('constructs DataXX code_type=0 transport without plaintext address fields', () => {
  const encrypted = validateEncryptedWallet(valid, published);
  const transport = dataxxEnvelope(encrypted);
  const encoded = transport.slice('__dataxx_ciphertext_v1__:'.length);
  const envelope = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  assert.equal(envelope.kind, 'cipherstring');
  assert.equal(envelope.key_id, published.keyGeneration);
  assert.equal(envelope.generation_id, published.keyGeneration);
  assert.equal(envelope.profile, 'keyxx-core-canonical');
  assert.equal(envelope.code_type, 0);
  assert.equal(envelope.ciphertext, der.toString('hex'));
  assert.equal('address' in envelope, false);
});

test('derives stable UUID-shaped binding and ciphertext IDs for safe retries', () => {
  const first = stableWalletIds('session-test', 'request-test');
  assert.deepEqual(first, stableWalletIds('session-test', 'request-test'));
  assert.notDeepEqual(first, stableWalletIds('session-test', 'request-other'));
  assert.match(first.walletBindingId, /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(first.walletBindingId, first.ciphertextId);
});

const { findWalletBindingIdByCiphertext } = await import('../services/wallet-ciphertext-service.js');
const loginIdentity = {
  namespace: 'eip155',
  chainId: '11155111',
  normalizedAddress: '0x37e4034b8d075af3265f69b1f7ab8ff679159046',
};
const loginEncrypted = validateEncryptedWallet(valid, published);

test('finds a wallet binding through DataXX FHE ciphertext equality without a plaintext predicate', async () => {
  const calls = [];
  const bindingId = '37e4034b-8d07-5af3-965f-69b1f7ab8f67';
  const actual = await findWalletBindingIdByCiphertext(
    { identity: loginIdentity, encrypted: loginEncrypted },
    async (sql, values) => {
      calls.push({ sql, values });
      return [{ wallet_binding_id: bindingId.toUpperCase(), match_count: 1 }];
    },
  );

  assert.equal(actual, bindingId);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /address_ciphertext = \?/);
  assert.match(calls[0].sql, /COUNT\(\*\) AS match_count/);
  assert.match(calls[0].sql, /GROUP BY wallet_binding_id/);
  assert.deepEqual(calls[0].values.slice(0, 2), ['eip155', '11155111']);
  assert.match(calls[0].values[2], /^__dataxx_ciphertext_v1__:/);
  assert.equal(calls[0].sql.includes(loginIdentity.normalizedAddress), false);
  assert.equal(calls[0].values.includes(loginIdentity.normalizedAddress), false);
});

test('returns no binding when the encrypted address has no DataXX match', async () => {
  const actual = await findWalletBindingIdByCiphertext(
    { identity: loginIdentity, encrypted: loginEncrypted },
    async () => [],
  );
  assert.equal(actual, null);
});

test('rejects ambiguous ciphertext matches instead of selecting an arbitrary account', async () => {
  await assert.rejects(
    findWalletBindingIdByCiphertext(
      { identity: loginIdentity, encrypted: loginEncrypted },
      async () => [{ wallet_binding_id: 'binding-1' }, { wallet_binding_id: 'binding-2' }],
    ),
    (error) => error.status === 409 && error.details?.code === 'WALLET_CIPHERTEXT_AMBIGUOUS',
  );
});

test('propagates DataXX login failures without a plaintext fallback query', async () => {
  const failure = new Error('DataXX unavailable');
  let queries = 0;
  await assert.rejects(
    findWalletBindingIdByCiphertext(
      { identity: loginIdentity, encrypted: loginEncrypted },
      async () => {
        queries += 1;
        throw failure;
      },
    ),
    (error) => error === failure,
  );
  assert.equal(queries, 1);
});
