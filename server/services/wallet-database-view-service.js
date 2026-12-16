import { prisma } from '../db.js';
import { queryDataxx } from '../lib/dataxx.js';
import { fail } from '../lib/errors.js';
import { publicUser } from '../utils.js';

const MAX_STORED_CIPHERTEXT_BYTES = 64 * 1024;
const CIPHERTEXT_COLUMNS = `SELECT id, wallet_binding_id, namespace, chain_id, address_ciphertext,
              key_generation, cipher_format, created_at, updated_at
         FROM wallet_address_ciphertexts`;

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

function ciphertextFromRow(row, binding) {
  if (!row) return null;
  if (String(row.wallet_binding_id).toLowerCase() !== binding.id.toLowerCase()) {
    fail(503, 'Encrypted wallet storage returned a mismatched binding.', { code: 'WALLET_CIPHERTEXT_MISMATCH' });
  }
  return {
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
  };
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
      `${CIPHERTEXT_COLUMNS}
        WHERE wallet_binding_id = ?
        LIMIT 1`,
      [binding.id],
    );
    wallets.push({ ...binding, ciphertext: ciphertextFromRow(rows[0], binding) });
  }

  return { scope: 'current-user', user: publicUser(user), wallets };
}

export async function readAdminWalletDatabaseView({ prismaClient = prisma, query = queryDataxx } = {}) {
  const users = await prismaClient.user.findMany({
    orderBy: { createdAt: 'desc' },
    include: { walletBindings: { orderBy: { createdAt: 'asc' } } },
  });
  const bindings = users.flatMap((user) => user.walletBindings);
  const bindingIds = new Set(bindings.map((binding) => binding.id.toLowerCase()));
  const rows = bindings.length ? await query(CIPHERTEXT_COLUMNS, []) : [];
  const rowsByBinding = new Map();

  for (const row of rows) {
    const bindingId = String(row.wallet_binding_id).toLowerCase();
    if (bindingIds.has(bindingId) && !rowsByBinding.has(bindingId)) rowsByBinding.set(bindingId, row);
  }

  return {
    scope: 'admin-all-users',
    users: users.map((user) => ({
      ...publicUser(user),
      wallets: user.walletBindings.map((binding) => ({
        id: binding.id,
        namespace: binding.namespace,
        chainId: binding.chainId,
        normalizedAddress: binding.normalizedAddress,
        status: binding.status,
        createdAt: binding.createdAt,
        updatedAt: binding.updatedAt,
        ciphertext: ciphertextFromRow(rowsByBinding.get(binding.id.toLowerCase()), binding),
      })),
    })),
  };
}
