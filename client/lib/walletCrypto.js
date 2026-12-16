'use client';

import { getAddress } from 'ethers';
import { api, apiResourceUrl } from './api';

let encryptorPromise;
let activeGeneration = '';

async function downloadAndVerify(url, expected, credentials = 'same-origin') {
  const response = await fetch(url, { credentials, cache: 'no-store' });
  if (!response.ok) throw new Error('Could not download the wallet encryption component.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== expected.bytes) throw new Error('Wallet encryption component size verification failed.');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const actual = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (actual !== expected.sha256) throw new Error('Wallet encryption component integrity verification failed.');
  return bytes;
}

async function createEncryptor(published) {
  if (!globalThis.crypto?.getRandomValues || !globalThis.crypto?.subtle) {
    throw new Error('This browser does not provide the secure cryptography required for wallet encryption.');
  }
  const publicKey = await downloadAndVerify(
    apiResourceUrl(published.publicKey.url),
    published.publicKey,
    'include',
  );
  const [moduleBytes] = await Promise.all([
    downloadAndVerify(published.wasm.moduleUrl, {
      bytes: published.wasm.moduleBytes,
      sha256: published.wasm.moduleSha256,
    }),
    downloadAndVerify(published.wasm.url, published.wasm),
  ]);
  if (!moduleBytes.length) throw new Error('Wallet encryption module is empty.');

  // The literal URL is a runtime-only public asset, not a Next.js source import.
  const { default: createModule } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ published.wasm.moduleUrl);
  const Module = await createModule({ locateFile: () => published.wasm.url });
  const allocate = (size) => {
    const pointer = Module._malloc(size);
    if (!pointer) throw new Error('Wallet encryption memory allocation failed.');
    return pointer;
  };
  const readU32 = (pointer) => new DataView(Module.HEAPU8.buffer).getUint32(pointer, true);
  const keyPointer = allocate(publicKey.length);
  const contextPointer = allocate(4);
  let context = 0;
  try {
    Module.HEAPU8.set(publicKey, keyPointer);
    const status = Module._awc_create(keyPointer, publicKey.length, contextPointer);
    if (status !== 0) throw new Error(`Wallet public key initialization failed (${status}).`);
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
        const bytes = Module.HEAPU8.slice(output, output + length);
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return {
          ciphertext: btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''),
          keyGeneration: published.keyGeneration,
          cipherFormat: published.cipherFormat,
          algorithm: published.algorithm,
        };
      } finally {
        if (output) Module._awc_free_bytes(output);
        Module._free(outputPointers);
        Module._free(inputPointer);
      }
    },
  };
}

export async function prepareEncryptedWallet(address) {
  const published = await api('/wallet-crypto/config');
  if (!published.enabled) return null;
  if (activeGeneration && activeGeneration !== published.keyGeneration) {
    throw new Error('Wallet encryption key changed. Reload the page and try again.');
  }
  activeGeneration = published.keyGeneration;
  if (!encryptorPromise) {
    encryptorPromise = createEncryptor(published).catch((error) => {
      encryptorPromise = undefined;
      activeGeneration = '';
      throw error;
    });
  }
  const encryptor = await encryptorPromise;
  return encryptor.encrypt(address);
}
