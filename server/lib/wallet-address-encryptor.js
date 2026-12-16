import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getAddress } from 'ethers';
import config from '../config.js';
import { fail } from './errors.js';

let encryptorPromise;
let activeGeneration = '';

function verifyAsset(bytes, expected) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== expected.bytes || digest !== expected.sha256) {
    throw new Error('Wallet encryption asset integrity verification failed.');
  }
  return bytes;
}

async function createEncryptor(published) {
  const assetDir = dirname(config.walletCrypto.manifestPath);
  const modulePath = resolve(assetDir, 'keyxx-wallet.mjs');
  const wasmPath = resolve(assetDir, 'keyxx-wallet.wasm');
  const [publicKeyBytes, moduleBytes, wasmBytes] = await Promise.all([
    readFile(config.walletCrypto.publicKeyPath),
    readFile(modulePath),
    readFile(wasmPath),
  ]);
  verifyAsset(publicKeyBytes, published.publicKey);
  verifyAsset(moduleBytes, { bytes: published.wasm.moduleBytes, sha256: published.wasm.moduleSha256 });
  verifyAsset(wasmBytes, published.wasm);

  const { default: createModule } = await import(pathToFileURL(modulePath).href);
  const Module = await createModule({ locateFile: () => wasmPath });
  const allocate = (size) => {
    const pointer = Module._malloc(size);
    if (!pointer) throw new Error('Wallet encryption memory allocation failed.');
    return pointer;
  };
  const readU32 = (pointer) => new DataView(Module.HEAPU8.buffer).getUint32(pointer, true);
  const keyPointer = allocate(publicKeyBytes.length);
  const contextPointer = allocate(4);
  let context = 0;
  try {
    Module.HEAPU8.set(publicKeyBytes, keyPointer);
    if (Module._awc_create(keyPointer, publicKeyBytes.length, contextPointer) !== 0) {
      throw new Error('Wallet public key initialization failed.');
    }
    context = readU32(contextPointer);
  } finally {
    Module._free(contextPointer);
    Module._free(keyPointer);
  }
  if (Module._awc_abi_version() !== 1) {
    Module._awc_destroy(context);
    throw new Error('Wallet encryption component version is incompatible.');
  }

  return {
    encrypt(address) {
      const normalized = getAddress(address).toLowerCase();
      const input = new TextEncoder().encode(normalized);
      const inputPointer = allocate(input.length);
      const outputPointers = allocate(8);
      let output = 0;
      try {
        Module.HEAPU8.set(input, inputPointer);
        Module.HEAPU8.fill(0, outputPointers, outputPointers + 8);
        const status = Module._awc_encrypt_wallet_address(
          context,
          inputPointer,
          input.length,
          outputPointers,
          outputPointers + 4,
        );
        if (status !== 0) throw new Error(`Wallet address encryption failed (${status}).`);
        output = readU32(outputPointers);
        const length = readU32(outputPointers + 4);
        if (!output || length === 0 || length > published.maxCiphertextBytes) {
          throw new Error('Wallet encryption returned an invalid ciphertext size.');
        }
        // Buffer is required: Uint8Array.toString('hex') does not produce HEX.
        return Buffer.from(Module.HEAPU8.slice(output, output + length));
      } finally {
        if (output) Module._awc_free_bytes(output);
        Module._free(outputPointers);
        Module._free(inputPointer);
      }
    },
  };
}

export async function encryptVerifiedWalletAddress(address, published) {
  if (!published?.enabled) fail(400, 'Wallet encryption is not enabled.', { code: 'WALLET_CRYPTO_DISABLED' });
  if (activeGeneration && activeGeneration !== published.keyGeneration) {
    fail(503, 'Wallet encryption key changed. Restart the backend and try again.', { code: 'WALLET_CRYPTO_KEY_CHANGED' });
  }
  activeGeneration = published.keyGeneration;
  if (!encryptorPromise) {
    encryptorPromise = createEncryptor(published).catch((error) => {
      encryptorPromise = undefined;
      activeGeneration = '';
      console.error('Server-side wallet encryption is unavailable.', { code: error.code || 'WALLET_CRYPTO_INIT_FAILED' });
      fail(503, 'Wallet encryption is unavailable.', { code: 'WALLET_CRYPTO_UNAVAILABLE' });
    });
  }
  const encryptor = await encryptorPromise;
  return {
    der: encryptor.encrypt(address),
    keyGeneration: published.keyGeneration,
    cipherFormat: published.cipherFormat,
    algorithm: published.algorithm,
  };
}
