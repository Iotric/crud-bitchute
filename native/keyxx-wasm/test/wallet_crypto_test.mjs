import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [modulePath, publicKeyPath, outputDir] = process.argv.slice(2);
if (!modulePath || !publicKeyPath || !outputDir) {
  throw new Error('usage: node wallet_crypto_test.mjs <module.mjs> <pkb> <output-dir>');
}
const { default: createModule } = await import(pathToFileURL(resolve(modulePath)).href);
const publicKey = await readFile(publicKeyPath);
const wasmBytes = await readFile(resolve(modulePath, '..', 'keyxx-wallet.wasm'));
const exportNames = WebAssembly.Module.exports(new WebAssembly.Module(wasmBytes)).map((entry) => entry.name);
for (const required of ['awc_abi_version', 'awc_create', 'awc_encrypt_wallet_address', 'awc_free_bytes', 'awc_destroy']) {
  if (!exportNames.includes(required)) throw new Error(`missing export: ${required}`);
}
for (const forbidden of exportNames.filter((name) => /kxx_|decrypt|privkey|secret/i.test(name))) {
  throw new Error(`forbidden cryptographic export: ${forbidden}`);
}
const Module = await createModule({
  locateFile: (name) => resolve(modulePath, '..', name),
});
const { _malloc, _free, _awc_abi_version, _awc_create, _awc_encrypt_wallet_address, _awc_free_bytes, _awc_destroy } = Module;
const u32 = (pointer) => new DataView(Module.HEAPU8.buffer).getUint32(pointer, true);
const withBytes = (bytes, fn) => {
  const pointer = _malloc(bytes.length || 1);
  if (!pointer) throw new Error('malloc failed');
  try {
    Module.HEAPU8.set(bytes, pointer);
    return fn(pointer);
  } finally {
    _free(pointer);
  }
};
const createContext = (key) => withBytes(key, (keyPointer) => {
  const out = _malloc(4);
  try {
    const status = _awc_create(keyPointer, key.length, out);
    return { status, context: status === 0 ? u32(out) : 0 };
  } finally {
    _free(out);
  }
});
const encrypt = (context, address) => withBytes(new TextEncoder().encode(address), (addressPointer) => {
  const pointers = _malloc(8);
  try {
    Module.HEAPU8.fill(0, pointers, pointers + 8);
    const status = _awc_encrypt_wallet_address(context, addressPointer, address.length, pointers, pointers + 4);
    if (status !== 0) return { status, bytes: null };
    const pointer = u32(pointers);
    const length = u32(pointers + 4);
    try {
      return { status, bytes: Module.HEAPU8.slice(pointer, pointer + length) };
    } finally {
      _awc_free_bytes(pointer);
    }
  } finally {
    _free(pointers);
  }
});
const expectStatus = (actual, expected, label) => {
  if (actual !== expected) throw new Error(`${label}: status=${actual}, expected=${expected}`);
};

expectStatus(_awc_abi_version(), 1, 'ABI');
expectStatus(createContext(new Uint8Array()).status, 2, 'empty public key');
expectStatus(createContext(new Uint8Array([1, 2, 3])).status, 2, 'malformed public key');
expectStatus(encrypt(0, '0x0000000000000000000000000000000000000001').status, 1, 'null context');

const first = createContext(publicKey);
const second = createContext(publicKey);
expectStatus(first.status, 0, 'first initialization');
expectStatus(second.status, 0, 'repeated initialization');
try {
  const address = '0x0000000000000000000000000000000000000001';
  const uppercase = '0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD';
  const other = '0x0000000000000000000000000000000000000002';
  for (const [label, invalid] of [
    ['empty', ''],
    ['short', '0x01'],
    ['prefix', '0X0000000000000000000000000000000000000001'],
    ['non-hex', '0xgg0000000000000000000000000000000000000001'],
    ['too-long', `${address}00`],
  ]) expectStatus(encrypt(first.context, invalid).status, 5, label);

  const a1 = encrypt(first.context, address);
  const a2 = encrypt(first.context, address);
  const a3 = encrypt(second.context, address);
  const upper = encrypt(first.context, uppercase);
  const b = encrypt(first.context, other);
  for (const [label, result] of Object.entries({ a1, a2, a3, upper, b })) {
    expectStatus(result.status, 0, `${label} encryption`);
    if (result.bytes[0] !== 0x30 || result.bytes.length < 100 || result.bytes.length > 1024 * 1024) {
      throw new Error(`${label}: invalid DER envelope`);
    }
  }
  const equalCiphertexts = (left, right) => Buffer.compare(Buffer.from(left.bytes), Buffer.from(right.bytes)) === 0;
  if (equalCiphertexts(a1, a2) || equalCiphertexts(a1, a3)) {
    throw new Error('separate encryptions reused randomness or produced identical ciphertext');
  }
  if (equalCiphertexts(a1, b) || equalCiphertexts(upper, b)) {
    throw new Error('different addresses produced identical ciphertext');
  }

  await mkdir(outputDir, { recursive: true });
  for (const [name, result] of Object.entries({ a1, a2, a3, upper, b })) {
    await writeFile(resolve(outputDir, `${name}.der`), result.bytes);
  }
  await writeFile(resolve(outputDir, 'addresses.json'), `${JSON.stringify({ address, uppercase, other }, null, 2)}\n`);

  const crypto = globalThis.crypto;
  try {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
    expectStatus(encrypt(first.context, address).status, 7, 'missing WebCrypto');
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: crypto, configurable: true, writable: true });
  }
  console.log(`WALLET_WASM_POC_OK pkb_bytes=${publicKey.length} a1=${a1.bytes.length} a2=${a2.bytes.length} a3=${a3.bytes.length} upper=${upper.bytes.length} b=${b.bytes.length}`);
} finally {
  _awc_destroy(first.context);
  _awc_destroy(second.context);
}
