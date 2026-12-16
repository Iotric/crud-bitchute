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
