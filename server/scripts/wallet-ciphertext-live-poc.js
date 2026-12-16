import { readFile } from 'node:fs/promises';
import { validateEncryptedWallet } from '../lib/wallet-crypto-config.js';
import { closeDataxx, queryDataxx } from '../lib/dataxx.js';
import { writePocWalletCiphertext } from '../services/wallet-ciphertext-service.js';

const [ciphertextPath, idText] = process.argv.slice(2);
const id = Number(idText);
if (!ciphertextPath || !Number.isSafeInteger(id) || id < 1000) {
  throw new Error('usage: node wallet-ciphertext-live-poc.js <WASM.der> <id>=1000+');
}
const encrypted = validateEncryptedWallet({
  ciphertext: (await readFile(ciphertextPath)).toString('base64url'),
  keyGeneration: 'keyxx-poc-modern-v1',
  cipherFormat: 'keyxx-cipherstring-asn1',
  algorithm: 'keyxx-cipherstring-public',
}, {
  enabled: true,
  keyGeneration: 'keyxx-poc-modern-v1',
  cipherFormat: 'keyxx-cipherstring-asn1',
  algorithm: 'keyxx-cipherstring-public',
  maxCiphertextBytes: 16 * 1024,
});

try {
  const write = await writePocWalletCiphertext(id, encrypted);
  const rows = await queryDataxx('SELECT address_ciphertext FROM wallet_address_ciphertexts WHERE id = ?', [id]);
  const expectedStorage = Buffer.from(encrypted.der.toString('hex'), 'utf8');
  if (rows.length !== 1 || !Buffer.from(rows[0].address_ciphertext).equals(expectedStorage)) {
    throw new Error('Accountly/DataXX/PostgreSQL byte verification failed');
  }
  console.log(`ACCOUNTLY_DATAXX_WASM_WRITE_OK id=${id} reused=${write.reused} storage_bytes=${expectedStorage.length}`);
} finally {
  await closeDataxx();
}
