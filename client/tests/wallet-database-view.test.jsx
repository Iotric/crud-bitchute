import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DatabaseView } from '../app/profile/database/page';

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  copy: vi.fn(),
}));

vi.mock('@/lib/api', () => ({ api: mocks.api }));
vi.mock('next/link', () => ({
  default: ({ children, ...props }) => <a {...props}>{children}</a>,
}));

const view = {
  scope: 'current-user',
  user: {
    id: 'user-1',
    name: 'Demo User',
    username: 'demo',
    email: 'demo@example.test',
    status: 'active',
    hasPassword: false,
    createdAt: '2026-12-16T00:00:00.000Z',
    lastLoginAt: '2026-12-16T01:00:00.000Z',
  },
  wallets: [{
    id: 'binding-1',
    namespace: 'eip155',
    chainId: 11155111,
    normalizedAddress: '0xd0156058cb20ed4e07189eabe2f2d189ea24360b',
    status: 'active',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    ciphertext: {
      id: 'ciphertext-1',
      walletBindingId: 'binding-1',
      namespace: 'eip155',
      chainId: '11155111',
      keyGeneration: 'keyxx-poc-modern-v1',
      cipherFormat: 'keyxx-cipherstring-asn1',
      storage: {
        columnType: 'BYTEA',
        encoding: 'hex-text-utf8',
        byteLength: 10,
        ciphertextHex: '3003020101',
      },
    },
  }],
};

beforeEach(() => {
  mocks.api.mockResolvedValue(view);
  mocks.copy.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: mocks.copy },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('loads and clearly displays the user, plaintext binding, and encrypted HEX', async () => {
  render(<DatabaseView />);

  expect(await screen.findByText('users')).toBeTruthy();
  expect(screen.getByText('Demo User')).toBeTruthy();
  expect(screen.getByText(view.wallets[0].normalizedAddress)).toBeTruthy();
  expect(screen.getByText('keyxx-poc-modern-v1')).toBeTruthy();
  expect(screen.getByTestId('ciphertext-hex').textContent).toBe('3003020101');
  expect(screen.getByText(/Current privacy mode: dual-write/)).toBeTruthy();
  expect(mocks.api).toHaveBeenCalledWith('/users/me/database-view');
});

it('shows an empty state when a binding has no ciphertext', async () => {
  mocks.api.mockResolvedValue({
    ...view,
    wallets: [{ ...view.wallets[0], ciphertext: null }],
  });
  render(<DatabaseView />);

  expect(await screen.findByText('No ciphertext record')).toBeTruthy();
  expect(screen.getByText(/no matching encrypted address was returned by DataXX/)).toBeTruthy();
});

it('shows a load error and can retry', async () => {
  mocks.api.mockRejectedValueOnce(new Error('DataXX unavailable')).mockResolvedValueOnce(view);
  render(<DatabaseView />);

  expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('DataXX unavailable'));
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

  expect(await screen.findByText('users')).toBeTruthy();
  expect(mocks.api).toHaveBeenCalledTimes(2);
});

it('copies the complete ciphertext HEX on request', async () => {
  render(<DatabaseView />);
  await screen.findByText('users');

  fireEvent.click(screen.getByText('View full address_ciphertext HEX'));
  fireEvent.click(screen.getByRole('button', { name: 'Copy HEX' }));

  await waitFor(() => expect(mocks.copy).toHaveBeenCalledWith('3003020101'));
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
});

it('uses the selection fallback when Clipboard API permission is denied', async () => {
  mocks.copy.mockRejectedValueOnce(new Error('Permission denied'));
  const execCommand = vi.fn(() => true);
  Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
  render(<DatabaseView />);
  await screen.findByText('users');

  fireEvent.click(screen.getByText('View full address_ciphertext HEX'));
  fireEvent.click(screen.getByRole('button', { name: 'Copy HEX' }));

  expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
  expect(execCommand).toHaveBeenCalledWith('copy');
  expect(document.querySelector('textarea')).toBeNull();
});
