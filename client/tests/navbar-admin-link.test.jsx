import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Navbar from '../components/Navbar';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  logout: vi.fn(),
}));

vi.mock('@/lib/AuthContext', () => ({ useAuth: mocks.auth }));
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
vi.mock('next/link', () => ({
  default: ({ children, ...props }) => <a {...props}>{children}</a>,
}));
vi.mock('../components/Avatar', () => ({ default: () => <span>Avatar</span> }));

beforeEach(() => {
  mocks.logout.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('shows the administrator page link to signed-out visitors', () => {
  mocks.auth.mockReturnValue({ user: null, loading: false, logout: mocks.logout });
  render(<Navbar />);

  expect(screen.getByRole('link', { name: 'Admin' }).getAttribute('href')).toBe('/admin/database');
  expect(screen.getByRole('link', { name: 'Log in' })).toBeTruthy();
});

it('keeps the administrator page link visible for a signed-in user', () => {
  mocks.auth.mockReturnValue({
    user: { name: 'Wallet User', username: 'wallet-user', avatarUrl: null },
    loading: false,
    logout: mocks.logout,
  });
  render(<Navbar />);

  expect(screen.getByRole('link', { name: 'Admin' }).getAttribute('href')).toBe('/admin/database');
  expect(screen.getByRole('button', { name: /Wallet/ })).toBeTruthy();
});
