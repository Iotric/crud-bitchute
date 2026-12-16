import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../lib/AuthContext';

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

let auth;
let configCalls;
let logoutTokens;

function CaptureAuth() {
  auth = useAuth();
  return <span>{auth.loading ? 'loading' : 'ready'}</span>;
}

function response(status, data) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

beforeEach(() => {
  configCalls = 0;
  logoutTokens = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (url === '/api/users/me') return response(401, { message: 'Unauthorized' });
    if (url === '/api/auth/config') {
      configCalls += 1;
      return response(200, { csrf: `csrf-${configCalls}` });
    }
    if (url === '/api/auth/logout') {
      logoutTokens.push(options.headers['x-csrf-token']);
      return response(200, { ok: true });
    }
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`);
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.replace.mockClear();
});

it('loads a fresh CSRF token for a mutation immediately after logout', async () => {
  render(<AuthProvider><CaptureAuth /></AuthProvider>);
  await screen.findByText('ready');

  await act(async () => auth.logout());
  await act(async () => auth.logout());

  expect(configCalls).toBe(2);
  expect(logoutTokens).toEqual(['csrf-1', 'csrf-2']);
  expect(router.replace).toHaveBeenCalledTimes(2);
});
