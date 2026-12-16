import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import config from '../config.js';
import { fail } from './errors.js';

let publishedPromise;

async function loadPublishedConfig() {
  const { keyGeneration, publicKeyPath, manifestPath } = config.walletCrypto;
  if (!keyGeneration || !publicKeyPath || !manifestPath || !config.dataxx.dsn) {
    fail(503, 'Wallet encryption is not configured.', { code: 'WALLET_CRYPTO_NOT_CONFIGURED' });
  }
  try {
    const [publicKey, manifestBytes] = await Promise.all([
      readFile(publicKeyPath),
      readFile(manifestPath, 'utf8'),
    ]);
    const manifest = JSON.parse(manifestBytes);
    if (manifest.abiVersion !== 1 || manifest.cipherFormat !== 'keyxx-cipherstring-asn1-der') {
      throw new Error('unsupported manifest');
    }
    const moduleAsset = manifest.assets?.['keyxx-wallet.mjs'];
    const wasmAsset = manifest.assets?.['keyxx-wallet.wasm'];
    if (!moduleAsset?.sha256 || !wasmAsset?.sha256) throw new Error('incomplete manifest');
    return {
      enabled: true,
      mode: config.walletPrivacyMode,
      algorithm: 'keyxx-cipherstring-public',
      format: 'asn1-base64url',
      cipherFormat: 'keyxx-cipherstring-asn1',
      keyGeneration,
      maxCiphertextBytes: config.walletCrypto.maxCiphertextBytes,
      publicKey: {
        url: `/api/wallet-crypto/pkb/${encodeURIComponent(keyGeneration)}`,
        sha256: createHash('sha256').update(publicKey).digest('hex'),
        bytes: publicKey.length,
      },
      wasm: {
        moduleUrl: '/wallet-crypto/keyxx-wallet.mjs',
        url: '/wallet-crypto/keyxx-wallet.wasm',
        manifestUrl: '/wallet-crypto/manifest.json',
        sha256: wasmAsset.sha256,
        bytes: wasmAsset.bytes,
        moduleSha256: moduleAsset.sha256,
        moduleBytes: moduleAsset.bytes,
      },
    };
  } catch (error) {
    if (error.status) throw error;
    console.error('Wallet encryption publication could not be loaded.', { code: error.code || 'INVALID_PUBLICATION' });
    fail(503, 'Wallet encryption publication is unavailable.', { code: 'WALLET_CRYPTO_PUBLICATION_UNAVAILABLE' });
  }
}

export async function getWalletCryptoConfig() {
  if (config.walletPrivacyMode === 'plaintext') {
    return { enabled: false, mode: 'plaintext' };
  }
  if (!publishedPromise) {
    publishedPromise = loadPublishedConfig().catch((error) => {
      publishedPromise = undefined;
      throw error;
    });
  }
  return publishedPromise;
}

export async function getPublishedPublicKey(keyGeneration) {
  const published = await getWalletCryptoConfig();
  if (!published.enabled || keyGeneration !== published.keyGeneration) {
    fail(404, 'Public key generation not found.');
  }
  return { path: config.walletCrypto.publicKeyPath, published };
}

export function validateEncryptedWallet(encryptedWallet, published) {
  if (!published?.enabled) fail(400, 'Wallet encryption is not enabled.', { code: 'WALLET_CRYPTO_DISABLED' });
  if (!encryptedWallet || typeof encryptedWallet !== 'object' || Array.isArray(encryptedWallet)) {
    fail(400, 'Encrypted wallet data is required.', { code: 'WALLET_CIPHERTEXT_REQUIRED' });
  }
  const allowed = ['ciphertext', 'keyGeneration', 'cipherFormat', 'algorithm'];
  if (Object.keys(encryptedWallet).some((key) => !allowed.includes(key)) ||
      encryptedWallet.keyGeneration !== published.keyGeneration ||
      encryptedWallet.cipherFormat !== published.cipherFormat ||
      encryptedWallet.algorithm !== published.algorithm ||
      typeof encryptedWallet.ciphertext !== 'string') {
    fail(400, 'Encrypted wallet metadata is invalid.', { code: 'WALLET_CIPHERTEXT_INVALID' });
  }
  const encoded = encryptedWallet.ciphertext;
  if (!encoded || encoded.length > Math.ceil(published.maxCiphertextBytes * 4 / 3) + 2 ||
      !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    fail(400, 'Encrypted wallet encoding or size is invalid.', { code: 'WALLET_CIPHERTEXT_INVALID' });
  }
  const der = Buffer.from(encoded, 'base64url');
  if (der.length === 0 || der.length > published.maxCiphertextBytes ||
      der.toString('base64url') !== encoded || der[0] !== 0x30) {
    fail(400, 'Encrypted wallet payload is invalid.', { code: 'WALLET_CIPHERTEXT_INVALID' });
  }
  return {
    der,
    keyGeneration: encryptedWallet.keyGeneration,
    cipherFormat: encryptedWallet.cipherFormat,
    algorithm: encryptedWallet.algorithm,
    fingerprint: createHash('sha256').update(der).digest('hex'),
  };
}
