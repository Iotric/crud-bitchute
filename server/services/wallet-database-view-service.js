import { prisma } from '../db.js';
import { queryDataxx } from '../lib/dataxx.js';
import { fail } from '../lib/errors.js';
import { publicUser } from '../utils.js';

const MAX_STORED_CIPHERTEXT_BYTES = 64 * 1024;

export function decodeStoredWalletCiphertext(value) {
  const stored = Buffer.isBuffer(value) || value instanceof Uint8Array
    ? Buffer.from(value)
    : typeof value === 'string'
      ? Buffer.from(value, 'utf8')
      : null;

  if (!stored?.length || stored.length > MAX_STORED_CIPHERTEXT_BYTES) {
    fail(503, 'Encrypted wallet storage returned an invalid value.', { code: 'WALLET_CIPHERTEXT_INVALID' });
  }

  const ciphertextHex = stored.toString('utf8');
  if (stored.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(ciphertextHex)) {
    fail(503, 'Encrypted wallet storage returned an invalid value.', { code: 'WALLET_CIPHERTEXT_INVALID' });
  }

  return { byteLength: stored.length, ciphertextHex };
}

export async function readWalletDatabaseView(user, { prismaClient = prisma, query = queryDataxx } = {}) {
  const bindings = await prismaClient.walletBinding.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      namespace: true,
      chainId: true,
      normalizedAddress: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  const wallets = [];
  for (const binding of bindings) {
    const rows = await query(
      `SELECT id, wallet_binding_id, namespace, chain_id, address_ciphertext,
              key_generation, cipher_format, created_at, updated_at
         FROM wallet_address_ciphertexts
        WHERE wallet_binding_id = ?
        LIMIT 1`,
      [binding.id],
    );
    const row = rows[0];
    if (row && String(row.wallet_binding_id).toLowerCase() !== binding.id.toLowerCase()) {
      fail(503, 'Encrypted wallet storage returned a mismatched binding.', { code: 'WALLET_CIPHERTEXT_MISMATCH' });
    }

    wallets.push({
      ...binding,
      ciphertext: row ? {
        id: String(row.id),
        walletBindingId: String(row.wallet_binding_id),
        namespace: row.namespace,
        chainId: String(row.chain_id),
        keyGeneration: row.key_generation,
        cipherFormat: row.cipher_format,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        storage: {
          columnType: 'BYTEA',
          encoding: 'hex-text-utf8',
          ...decodeStoredWalletCiphertext(row.address_ciphertext),
        },
      } : null,
    });
  }

  return { scope: 'current-user', user: publicUser(user), wallets };
}
