'use client';

import { BrowserProvider, getAddress } from 'ethers';
import { api } from './api';

let modalPromise;

export function getWalletModal() {
  if (!modalPromise) {
    modalPromise = (async () => {
      // Reown Project IDs are public browser identifiers. Reuse the walletlogin
      // project by default; deployments can override it with their own project.
      const projectId = process.env.NEXT_PUBLIC_REOWN_PROJECT_ID?.trim() || 'a5498791a3ace64d6c1fb542a5a659bf';
      if (!projectId) throw new Error('Wallet connection is not configured.');
      const [{ createAppKit }, { EthersAdapter }, { sepolia }] = await Promise.all([
        import('@reown/appkit'),
        import('@reown/appkit-adapter-ethers'),
        import('@reown/appkit/networks'),
      ]);
      return createAppKit({
        adapters: [new EthersAdapter()],
        networks: [sepolia],
        projectId,
        metadata: {
          name: 'Accountly',
          description: 'Accountly wallet authentication',
          url: window.location.origin,
          icons: [],
        },
        features: { analytics: false, email: false, socials: false, swaps: false, onramp: false },
      });
    })();
  }
  return modalPromise;
}

export function extractWalletIdentity(modal) {
  const account = modal?.getAccount('eip155');
  const network = modal?.getCaipNetwork();
  if (!account?.address) throw new Error('Connect your wallet first.');
  if (Number(network?.id) !== 11155111) throw new Error('Switch to the Sepolia network.');
  return {
    namespace: 'eip155',
    chainId: 11155111,
    address: getAddress(account.address),
  };
}

export function requestWalletChallenge(identity, intent) {
  return api('/wallet-auth/challenges', {
    method: 'POST',
    body: { intent, chainId: identity.chainId, address: identity.address },
  });
}

export async function signWalletMessage(modal, message) {
  const provider = modal.getWalletProvider();
  const signer = await new BrowserProvider(provider).getSigner();
  return signer.signMessage(message);
}
