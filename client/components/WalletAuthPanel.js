'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Card from './Card';
import Button from './Button';
import { api } from '@/lib/api';
import { prepareEncryptedWallet } from '@/lib/walletCrypto';
import { useAuth } from '@/lib/AuthContext';
import {
  extractWalletIdentity,
  getWalletModal,
  requestWalletChallenge,
  signWalletMessage,
} from '@/lib/walletAuth';

export default function WalletAuthPanel({ mode }) {
  const { login } = useAuth();
  const [modal, setModal] = useState(null);
  const [identity, setIdentity] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Connect your wallet on Sepolia.');
  const [signatureReady, setSignatureReady] = useState(false);
  const [canRegister, setCanRegister] = useState(false);
  const draft = useRef(null);
  const pendingChallenge = useRef(null);
  const attempt = useRef(0);
  const identityKey = useRef('');

  const cancel = useCallback(async () => {
    attempt.current += 1;
    draft.current = null;
    const challengeId = pendingChallenge.current;
    pendingChallenge.current = null;
    if (challengeId) {
      await api(`/wallet-auth/challenges/${challengeId}/cancel`, {
        method: 'POST',
        body: {},
        skipAuthRedirect: true,
      }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    let active = true;
    let unsubscribers = [];
    getWalletModal().then((instance) => {
      if (!active) return;
      setModal(instance);
      const update = () => {
        let nextIdentity = null;
        try {
          nextIdentity = extractWalletIdentity(instance);
        } catch {
          // A disconnected wallet or unsupported network has no usable identity.
        }
        const nextKey = nextIdentity
          ? `${nextIdentity.namespace}:${nextIdentity.chainId}:${nextIdentity.address.toLowerCase()}`
          : '';
        if (identityKey.current === nextKey) return;
        identityKey.current = nextKey;
        setIdentity(nextIdentity);
        setStatus(nextIdentity
          ? 'Wallet connected. A signature is still required.'
          : 'Connect a wallet and switch to Sepolia.');
        setSignatureReady(false);
        setCanRegister(false);
        void cancel();
      };
      unsubscribers = [instance.subscribeAccount(update), instance.subscribeNetwork(update)].filter(Boolean);
      update();
    }).catch((reason) => {
      if (active) setError(reason.message);
    });
    return () => {
      active = false;
      for (const unsubscribe of unsubscribers) unsubscribe?.();
      void cancel();
    };
  }, [cancel]);

  useEffect(() => {
    setError('');
    setSignatureReady(false);
    setCanRegister(false);
    setStatus(identity ? 'Wallet connected. A signature is still required.' : 'Connect your wallet on Sepolia.');
    void cancel();
  }, [mode]); // cancel is intentionally omitted: mode is the workflow reset boundary.

  async function connect() {
    setError('');
    try {
      if (!modal) throw new Error('The wallet connector is not ready.');
      await modal.open();
    } catch (reason) {
      setError(reason.shortMessage || reason.message);
    }
  }

  async function prepareSignature() {
    await cancel();
    const token = attempt.current;
    const currentIdentity = extractWalletIdentity(modal);
    setStatus('Requesting a one-time challenge…');
    const challenge = await requestWalletChallenge(currentIdentity, mode);
    if (token !== attempt.current) {
      await api(`/wallet-auth/challenges/${challenge.id}/cancel`, { method: 'POST', body: {} }).catch(() => {});
      return null;
    }
    pendingChallenge.current = challenge.id;
    setStatus('Sign the authentication message in your wallet…');
    const signature = await signWalletMessage(modal, challenge.message);
    if (token !== attempt.current) return null;
    const nextDraft = { challengeId: challenge.id, signature, key: crypto.randomUUID() };
    draft.current = nextDraft;
    setSignatureReady(true);
    setStatus(mode === 'register' ? 'Signature ready. Verify this wallet to continue.' : 'Signature ready. Complete sign-in.');
    return nextDraft;
  }

  async function submitPrimary() {
    if (busy) return;
    setBusy(true);
    setError('');
    setCanRegister(false);
    try {
      const currentDraft = draft.current || await prepareSignature();
      if (!currentDraft || currentDraft !== draft.current) return;
      if (mode === 'register') {
        const result = await api('/wallet-auth/verify-registration', { method: 'POST', body: currentDraft });
        setCanRegister(result.canRegister);
        setStatus(result.canRegister ? 'Wallet verified. Complete registration to create your account.' : 'This wallet is already registered. Switch to sign in.');
        if (!result.canRegister) setError('This wallet is already registered.');
      } else {
        setStatus('Verifying the signed wallet and matching its encrypted address…');
        const result = await api('/wallet-auth/login', {
          method: 'POST',
          body: { challengeId: currentDraft.challengeId, signature: currentDraft.signature },
          idempotencyKey: currentDraft.key,
        });
        pendingChallenge.current = null;
        draft.current = null;
        await login(result.user);
      }
    } catch (reason) {
      setError(reason.shortMessage || reason.message);
      setSignatureReady(false);
      await cancel();
    } finally {
      setBusy(false);
    }
  }

  async function completeRegistration() {
    const currentDraft = draft.current;
    if (!currentDraft || busy) return;
    setBusy(true);
    setError('');
    try {
      if (!currentDraft.encryptedWallet) {
        setStatus('Preparing the encryption component and encrypting your wallet address…');
        const encryptedWallet = await prepareEncryptedWallet(extractWalletIdentity(modal).address);
        // Plaintext mode returns null; do not cache that empty result as a
        // completed encryption attempt if the server requires ciphertext.
        if (encryptedWallet) currentDraft.encryptedWallet = encryptedWallet;
      }
      setStatus('Securely saving your wallet registration…');
      const result = await api('/wallet-auth/register', {
        method: 'POST',
        body: {
          challengeId: currentDraft.challengeId,
          signature: currentDraft.signature,
          ...(currentDraft.encryptedWallet ? { encryptedWallet: currentDraft.encryptedWallet } : {}),
        },
        idempotencyKey: currentDraft.key,
      });
      pendingChallenge.current = null;
      draft.current = null;
      await login(result.user);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border-indigo-100">
      <h2 className="text-lg font-semibold text-slate-900">{mode === 'register' ? 'Register with a wallet' : 'Sign in with a wallet'}</h2>
      <p className="mt-1 text-sm text-slate-600">EVM · Sepolia · No transaction or gas fee</p>
      <div className="mt-5 space-y-4">
        {identity ? (
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <span className="block font-medium text-slate-800">Connected wallet</span>
            <span className="mt-1 block break-all">{identity.address}</span>
          </div>
        ) : null}
        {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
        <p className="text-sm text-slate-600" role="status">{status}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={connect} disabled={busy}>Connect wallet</Button>
          <Button onClick={submitPrimary} loading={busy} disabled={!identity || !modal}>
            {mode === 'register' ? 'Sign and verify wallet' : 'Sign and sign in'}
          </Button>
          {mode === 'register' && canRegister ? (
            <Button onClick={completeRegistration} disabled={busy}>Complete registration</Button>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
