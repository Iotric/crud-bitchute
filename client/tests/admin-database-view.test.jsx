import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminDatabaseView } from '../app/admin/database/page';

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  clearCsrfToken: vi.fn(),
  loadAuthConfig: vi.fn(),
  setUser: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  api: mocks.api,
  clearCsrfToken: mocks.clearCsrfToken,
  loadAuthConfig: mocks.loadAuthConfig,
}));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ setUser: mocks.setUser }) }));
vi.mock('next/link', () => ({
  default: ({ children, ...props }) => <a {...props}>{children}</a>,
}));

const user = {
  id: 'user-1',
  name: 'Demo One',
  username: 'demo-one',
  email: 'one@example.test',
  avatarUrl: null,
  bio: 'First demo',
  country: '',
  onboarded: true,
  status: 'active',
  hasPassword: false,
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
  lastLoginAt: '2026-12-16T01:00:00.000Z',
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
      storage: { byteLength: 10, ciphertextHex: '3003020101' },
    },
  }],
};
const view = {
  scope: 'admin-all-users',
  users: [user, { ...user, id: 'user-2', name: 'Demo Two', username: 'demo-two', email: null, wallets: [] }],
};

beforeEach(() => {
  mocks.api.mockResolvedValue(view);
  mocks.loadAuthConfig.mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('shows every user and the encrypted record to an existing administrator', async () => {
  render(<AdminDatabaseView />);

  expect((await screen.findAllByText(/Demo One · @demo-one/)).length).toBeGreaterThan(0);
  expect((await screen.findAllByText(/Demo Two · @demo-two/)).length).toBeGreaterThan(0);
  expect(screen.getAllByTestId('ciphertext-hex')[0].textContent).toBe('3003020101');
  expect(screen.getByText('keyxx-poc-modern-v1')).toBeTruthy();
  expect(screen.queryByLabelText('Administrator password')).toBeNull();
  expect(mocks.api).toHaveBeenCalledWith('/admin/database-view', { skipAuthRedirect: true });
});

it('signs in as administrator, refreshes CSRF, and loads all records', async () => {
  const denied = Object.assign(new Error('Administrator access required.'), { status: 403 });
  mocks.api
    .mockRejectedValueOnce(denied)
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce(view);
  render(<AdminDatabaseView />);

  const password = await screen.findByLabelText('Administrator password');
  fireEvent.change(password, { target: { value: 'admin-demo-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in and load all users' }));

  expect((await screen.findAllByText(/Demo Two · @demo-two/)).length).toBeGreaterThan(0);
  expect(mocks.api).toHaveBeenNthCalledWith(2, '/admin/login', {
    method: 'POST',
    body: { password: 'admin-demo-password' },
    skipAuthRedirect: true,
  });
  expect(mocks.loadAuthConfig).toHaveBeenCalledOnce();
  expect(mocks.setUser).toHaveBeenCalledWith(null);
});

it('signs out of the administrator session and clears CSRF state', async () => {
  mocks.api.mockResolvedValueOnce(view).mockResolvedValueOnce({ ok: true });
  render(<AdminDatabaseView />);

  const signOut = await screen.findByRole('button', { name: 'Admin sign out' });
  fireEvent.click(signOut);

  expect(await screen.findByLabelText('Administrator password')).toBeTruthy();
  expect(mocks.api).toHaveBeenLastCalledWith('/auth/logout', { method: 'POST', body: {}, skipAuthRedirect: true });
  expect(mocks.clearCsrfToken).toHaveBeenCalledOnce();
});
