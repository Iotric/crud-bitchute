import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import WalletAuthPanel from '../components/WalletAuthPanel';

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  login: vi.fn(),
  getWalletModal: vi.fn(),
  extractWalletIdentity: vi.fn(),
  requestWalletChallenge: vi.fn(),
  signWalletMessage: vi.fn(),
  prepareEncryptedWallet: vi.fn(),
}));

vi.mock('../lib/api', () => ({ api: mocks.api }));
vi.mock('../lib/AuthContext', () => ({ useAuth: () => ({ login: mocks.login }) }));
vi.mock('../lib/walletCrypto', () => ({ prepareEncryptedWallet: mocks.prepareEncryptedWallet }));
vi.mock('../lib/walletAuth', () => ({
  extractWalletIdentity: mocks.extractWalletIdentity,
  getWalletModal: mocks.getWalletModal,
  requestWalletChallenge: mocks.requestWalletChallenge,
  signWalletMessage: mocks.signWalletMessage,
}));

const identity = {
  namespace: 'eip155',
  chainId: 11155111,
  address: '0x37e4034b8D075Af3265f69B1f7ab8fF679159046',
};

let accountListener;
let networkListener;
let resolveSignature;

beforeEach(() => {
  const modal = {
    subscribeAccount: vi.fn((listener) => {
      accountListener = listener;
      return vi.fn();
    }),
    subscribeNetwork: vi.fn((listener) => {
      networkListener = listener;
      return vi.fn();
    }),
  };
  mocks.getWalletModal.mockResolvedValue(modal);
  mocks.extractWalletIdentity.mockReturnValue(identity);
  mocks.requestWalletChallenge.mockResolvedValue({ id: 'challenge-1', message: 'Sign in' });
  mocks.signWalletMessage.mockImplementation(() => new Promise((resolve) => {
    resolveSignature = resolve;
  }));
  mocks.api.mockResolvedValue({ user: { id: 'user-1', username: 'wallet-user' } });
  mocks.login.mockResolvedValue(undefined);
  mocks.prepareEncryptedWallet.mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('does not cancel a pending signature for duplicate account and network events', async () => {
  render(<WalletAuthPanel mode="login" />);

  const submit = await screen.findByRole('button', { name: 'Sign and sign in' });
  await waitFor(() => expect(submit.disabled).toBe(false));
  fireEvent.click(submit);
  await waitFor(() => expect(mocks.signWalletMessage).toHaveBeenCalledOnce());

  act(() => {
    accountListener();
    networkListener();
  });

  expect(mocks.api).not.toHaveBeenCalled();
  expect(screen.getByText('Sign the authentication message in your wallet…')).toBeTruthy();

  await act(async () => {
    resolveSignature('0xsignature');
  });

  await waitFor(() => expect(mocks.login).toHaveBeenCalledWith({ id: 'user-1', username: 'wallet-user' }));
  expect(mocks.api).toHaveBeenCalledOnce();
  expect(mocks.api).toHaveBeenCalledWith('/wallet-auth/login', expect.objectContaining({
    method: 'POST',
    body: { challengeId: 'challenge-1', signature: '0xsignature' },
    idempotencyKey: expect.any(String),
  }));
});


it('keeps registration ciphertext stable in the signed idempotent draft', async () => {
  const encryptedWallet = {
    ciphertext: 'test-ciphertext',
    keyGeneration: 'generation-test',
    cipherFormat: 'keyxx-cipherstring-asn1',
    algorithm: 'keyxx-cipherstring-public',
  };
  mocks.signWalletMessage.mockResolvedValue('0xsignature');
  mocks.prepareEncryptedWallet.mockResolvedValue(encryptedWallet);
  mocks.api.mockImplementation(async (path) => {
    if (path === '/wallet-auth/verify-registration') return { canRegister: true };
    return { user: { id: 'user-1', username: 'wallet-user' } };
  });

  render(<WalletAuthPanel mode="register" />);
  const submit = await screen.findByRole('button', { name: 'Sign and verify wallet' });
  await waitFor(() => expect(submit.disabled).toBe(false));
  fireEvent.click(submit);
  const complete = await screen.findByRole('button', { name: 'Complete registration' });
  fireEvent.click(complete);

  await waitFor(() => expect(mocks.login).toHaveBeenCalledOnce());
  expect(mocks.prepareEncryptedWallet).toHaveBeenCalledWith(identity.address);
  expect(mocks.api).toHaveBeenCalledWith('/wallet-auth/register', expect.objectContaining({
    method: 'POST',
    body: { challengeId: 'challenge-1', signature: '0xsignature', encryptedWallet },
    idempotencyKey: expect.any(String),
  }));
});

it('retries encryption instead of caching an empty result', async () => {
  const encryptedWallet = {
    ciphertext: 'test-ciphertext',
    keyGeneration: 'generation-test',
    cipherFormat: 'keyxx-cipherstring-asn1',
    algorithm: 'keyxx-cipherstring-public',
  };
  const registerOptions = [];
  mocks.signWalletMessage.mockResolvedValue('0xsignature');
  mocks.prepareEncryptedWallet
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(encryptedWallet);
  mocks.api.mockImplementation(async (path, options) => {
    if (path === '/wallet-auth/verify-registration') return { canRegister: true };
    if (path === '/wallet-auth/register') {
      registerOptions.push(options);
      if (registerOptions.length === 1) throw new Error('Encrypted wallet data is required.');
      return { user: { id: 'user-1', username: 'wallet-user' } };
    }
    throw new Error(`Unexpected request: ${path}`);
  });

  render(<WalletAuthPanel mode="register" />);
  const submit = await screen.findByRole('button', { name: 'Sign and verify wallet' });
  await waitFor(() => expect(submit.disabled).toBe(false));
  fireEvent.click(submit);
  const complete = await screen.findByRole('button', { name: 'Complete registration' });
  fireEvent.click(complete);

  await screen.findByText('Encrypted wallet data is required.');
  await waitFor(() => expect(complete.disabled).toBe(false));
  fireEvent.click(complete);

  await waitFor(() => expect(mocks.login).toHaveBeenCalledOnce());
  expect(mocks.prepareEncryptedWallet).toHaveBeenCalledTimes(2);
  expect(registerOptions).toHaveLength(2);
  expect(registerOptions[0].body.encryptedWallet).toBeUndefined();
  expect(registerOptions[1].body.encryptedWallet).toEqual(encryptedWallet);
  expect(registerOptions[1].idempotencyKey).toBe(registerOptions[0].idempotencyKey);
});

it('reuses valid ciphertext and the idempotency key after a transient failure', async () => {
  const encryptedWallet = {
    ciphertext: 'test-ciphertext',
    keyGeneration: 'generation-test',
    cipherFormat: 'keyxx-cipherstring-asn1',
    algorithm: 'keyxx-cipherstring-public',
  };
  const registerOptions = [];
  mocks.signWalletMessage.mockResolvedValue('0xsignature');
  mocks.prepareEncryptedWallet.mockResolvedValue(encryptedWallet);
  mocks.api.mockImplementation(async (path, options) => {
    if (path === '/wallet-auth/verify-registration') return { canRegister: true };
    if (path === '/wallet-auth/register') {
      registerOptions.push(options);
      if (registerOptions.length === 1) throw new Error('Temporary registration failure.');
      return { user: { id: 'user-1', username: 'wallet-user' } };
    }
    throw new Error(`Unexpected request: ${path}`);
  });

  render(<WalletAuthPanel mode="register" />);
  const submit = await screen.findByRole('button', { name: 'Sign and verify wallet' });
  await waitFor(() => expect(submit.disabled).toBe(false));
  fireEvent.click(submit);
  const complete = await screen.findByRole('button', { name: 'Complete registration' });
  fireEvent.click(complete);

  await screen.findByText('Temporary registration failure.');
  await waitFor(() => expect(complete.disabled).toBe(false));
  fireEvent.click(complete);

  await waitFor(() => expect(mocks.login).toHaveBeenCalledOnce());
  expect(mocks.prepareEncryptedWallet).toHaveBeenCalledOnce();
  expect(registerOptions).toHaveLength(2);
  expect(registerOptions[0].body.encryptedWallet).toEqual(encryptedWallet);
  expect(registerOptions[1].body.encryptedWallet).toEqual(encryptedWallet);
  expect(registerOptions[1].idempotencyKey).toBe(registerOptions[0].idempotencyKey);
});
