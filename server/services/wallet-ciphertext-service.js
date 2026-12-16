import { createHash } from 'node:crypto';
import { queryDataxx } from '../lib/dataxx.js';
import { fail } from '../lib/errors.js';

const TRANSPORT_PREFIX = '__dataxx_ciphertext_v1__:';

export function dataxxEnvelope(encrypted) {
  const payload = Buffer.from(JSON.stringify({
    kind: 'cipherstring',
    key_id: encrypted.keyGeneration,
    generation_id: encrypted.keyGeneration,
    profile: 'keyxx-core-canonical',
    code_type: 0,
    ciphertext: encrypted.der.toString('hex'),
  }), 'utf8');
  return TRANSPORT_PREFIX + payload.toString('base64url');
}

export function stableWalletIds(sessionId, idempotencyKey) {
  const digest = createHash('sha256')
    .update('accountly-wallet-ciphertext-v1\0')
    .update(sessionId)
    .update('\0')
    .update(idempotencyKey)
    .digest();
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString('hex');
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return { walletBindingId: id, ciphertextId: id };
}

export async function findWalletBindingIdByCiphertext({ identity, encrypted }, query = queryDataxx) {
  // The aggregate shape forces CipherString equality through DataXX's FHE
  // evaluator. A plain SELECT byte-compares probabilistic ciphertexts on some
  // deployed versions and can silently miss an otherwise matching wallet.
  const rows = await query(
    `SELECT wallet_binding_id, COUNT(*) AS match_count
       FROM wallet_address_ciphertexts
      WHERE namespace = ? AND chain_id = ? AND address_ciphertext = ?
      GROUP BY wallet_binding_id`,
    [identity.namespace, identity.chainId, dataxxEnvelope(encrypted)],
  );
  if (rows.length === 0) return null;
  if (rows.length !== 1) {
    fail(409, 'The encrypted wallet matches multiple accounts.', { code: 'WALLET_CIPHERTEXT_AMBIGUOUS' });
  }
  const walletBindingId = String(rows[0]?.wallet_binding_id || '').toLowerCase();
  if (!walletBindingId) {
    fail(503, 'Encrypted wallet storage returned an invalid match.', { code: 'WALLET_CIPHERTEXT_MATCH_INVALID' });
  }
  return walletBindingId;
}

function storedEncodingMatches(actual, encrypted) {
  const stored = Buffer.isBuffer(actual) ? actual : Buffer.from(actual || '');
  return stored.equals(Buffer.from(encrypted.der.toString('hex'), 'utf8'));
}

export async function prewriteWalletCiphertext({ ciphertextId, walletBindingId, identity, encrypted }) {
  const existing = await queryDataxx(
    'SELECT wallet_binding_id, address_ciphertext FROM wallet_address_ciphertexts WHERE id = ?',
    [ciphertextId],
  );
  if (existing.length > 0) {
    const row = existing[0];
    if (String(row.wallet_binding_id).toLowerCase() !== walletBindingId.toLowerCase() ||
        !storedEncodingMatches(row.address_ciphertext, encrypted)) {
      fail(409, 'Encrypted wallet storage has a conflicting record.', { code: 'WALLET_CIPHERTEXT_CONFLICT' });
    }
    return { reused: true };
  }
  await queryDataxx(
    `INSERT INTO wallet_address_ciphertexts
       (id, wallet_binding_id, namespace, chain_id, address_ciphertext, key_generation, cipher_format, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      ciphertextId,
      walletBindingId,
      identity.namespace,
      identity.chainId,
      dataxxEnvelope(encrypted),
      encrypted.keyGeneration,
      encrypted.cipherFormat,
      new Date(),
      new Date(),
    ],
  );
  return { reused: false };
}

export async function compensateWalletCiphertext(ciphertextId, walletBindingId) {
  await queryDataxx(
    'DELETE FROM wallet_address_ciphertexts WHERE id = ? AND wallet_binding_id = ?',
    [ciphertextId, walletBindingId],
  );
}

/* Isolated server-side bridge PoC.  This fixed-ID helper is intentionally not
   mounted as an HTTP endpoint and cannot select arbitrary tables or columns. */
export async function writePocWalletCiphertext(id, encrypted) {
  if (!Number.isSafeInteger(id) || id < 1000) fail(400, 'Invalid isolated PoC identifier.');
  const existing = await queryDataxx(
    'SELECT address_ciphertext FROM wallet_address_ciphertexts WHERE id = ?',
    [id],
  );
  if (existing.length > 0) {
    if (!storedEncodingMatches(existing[0].address_ciphertext, encrypted)) {
      fail(409, 'Isolated PoC record conflicts with existing ciphertext.');
    }
    return { reused: true };
  }
  await queryDataxx(
    'INSERT INTO wallet_address_ciphertexts (id, address_ciphertext) VALUES (?, ?)',
    [id, dataxxEnvelope(encrypted)],
  );
  return { reused: false };
}

export async function closeWalletCiphertextStore() {
  const { closeDataxx } = await import('../lib/dataxx.js');
  await closeDataxx();
}
