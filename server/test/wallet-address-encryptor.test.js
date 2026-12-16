import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const publicKeyPath = process.env.WALLET_CRYPTO_PUBLIC_KEY_PATH
  || resolve(workspace, 'reference-keyxx-keys-working-20261216/pkb');
const hasPublicKey = existsSync(publicKeyPath);
process.env.DATABASE_URL ||= 'postgresql://test-only.invalid/accountly';
process.env.SESSION_SECRET ||= 'unit-test-only-session-secret';
process.env.WALLET_PRIVACY_MODE = 'dual_write';
process.env.WALLET_CRYPTO_KEY_GENERATION = 'generation-test';
process.env.WALLET_CRYPTO_PUBLIC_KEY_PATH = publicKeyPath;
process.env.WALLET_CRYPTO_MANIFEST_PATH = resolve(workspace, 'client/public/wallet-crypto/manifest.json');
process.env.DATAXX_DSN = 'mysql://test-only.invalid/dataxx';

const { getWalletCryptoConfig } = await import('../lib/wallet-crypto-config.js');
const { encryptVerifiedWalletAddress } = await import('../lib/wallet-address-encryptor.js');

test('server encryption uses the verified address and returns fresh Buffer ciphertext', {
  skip: hasPublicKey ? false : 'Set WALLET_CRYPTO_PUBLIC_KEY_PATH to run the real KeyXX integration test.',
}, async () => {
  const published = await getWalletCryptoConfig();
  const address = '0x0000000000000000000000000000000000000001';
  const first = await encryptVerifiedWalletAddress(address, published);
  const second = await encryptVerifiedWalletAddress(address, published);

  assert.equal(Buffer.isBuffer(first.der), true);
  assert.equal(first.der[0], 0x30);
  assert.equal(first.keyGeneration, published.keyGeneration);
  assert.equal(first.cipherFormat, published.cipherFormat);
  assert.equal(first.algorithm, published.algorithm);
  assert.equal(first.der.equals(second.der), false);
});
