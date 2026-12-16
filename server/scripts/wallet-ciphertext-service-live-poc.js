import { readFile } from 'node:fs/promises';
import { validateEncryptedWallet } from '../lib/wallet-crypto-config.js';
import { closeDataxx, queryDataxx } from '../lib/dataxx.js';
import {
  compensateWalletCiphertext,
  prewriteWalletCiphertext,
} from '../services/wallet-ciphertext-service.js';

const ciphertextPath = process.argv[2];
if (!ciphertextPath) throw new Error('usage: node wallet-ciphertext-service-live-poc.js <WASM.der>');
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
const ids = {
  ciphertextId: '00000000-0000-5000-8000-000000001001',
  walletBindingId: '00000000-0000-5000-8000-000000001002',
};
const identity = { namespace: 'eip155', chainId: '11155111' };

try {
  const first = await prewriteWalletCiphertext({ ...ids, identity, encrypted });
  const second = await prewriteWalletCiphertext({ ...ids, identity, encrypted });
  if (first.reused || !second.reused) throw new Error('fixed-ID retry was not idempotent');
  const rows = await queryDataxx(
    `SELECT wallet_binding_id, namespace, chain_id, key_generation, cipher_format, address_ciphertext
     FROM wallet_address_ciphertexts WHERE id = ?`,
    [ids.ciphertextId],
  );
  if (rows.length !== 1) throw new Error('secure ciphertext record is missing');
  const row = rows[0];
  const expectedStorage = Buffer.from(encrypted.der.toString('hex'), 'utf8');
  if (String(row.wallet_binding_id).toLowerCase() !== ids.walletBindingId ||
      row.namespace !== identity.namespace || String(row.chain_id) !== identity.chainId ||
      row.key_generation !== encrypted.keyGeneration || row.cipher_format !== encrypted.cipherFormat ||
      !Buffer.from(row.address_ciphertext).equals(expectedStorage)) {
    throw new Error('secure ciphertext record verification failed');
  }
  await compensateWalletCiphertext(ids.ciphertextId, ids.walletBindingId);
  const remaining = await queryDataxx('SELECT id FROM wallet_address_ciphertexts WHERE id = ?', [ids.ciphertextId]);
  if (remaining.length !== 0) throw new Error('compensation did not remove the isolated record');
  console.log('ACCOUNTLY_SECURE_WALLET_SERVICE_OK prewrite=yes retry_reused=yes byte_exact=yes compensation=yes');
} finally {
  await closeDataxx();
}
