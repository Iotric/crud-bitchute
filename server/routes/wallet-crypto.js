import { Router } from 'express';
import { stat } from 'node:fs/promises';
import { getPublishedPublicKey, getWalletCryptoConfig } from '../lib/wallet-crypto-config.js';

const router = Router();

router.get('/config', async (_req, res) => {
  res.json(await getWalletCryptoConfig());
});

router.get('/pkb/:generation', async (req, res) => {
  const { path, published } = await getPublishedPublicKey(req.params.generation);
  const metadata = await stat(path);
  if (!metadata.isFile() || metadata.size !== published.publicKey.bytes) {
    return res.status(503).json({ message: 'Public key publication is unavailable.', code: 'WALLET_CRYPTO_PUBLICATION_UNAVAILABLE' });
  }
  res.set({
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(metadata.size),
    ETag: `"${published.publicKey.sha256}"`,
    'X-Content-Type-Options': 'nosniff',
  });
  return res.sendFile(path);
});

export default router;
