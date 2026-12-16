'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, clearCsrfToken, loadAuthConfig, setUnauthorizedHandler } from './api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const logout = useCallback(async (redirectTo = '/login') => {
    try {
      await api('/auth/logout', { method: 'POST', body: {}, skipAuthRedirect: true });
    } finally {
      clearCsrfToken();
      setUser(null);
      router.replace(redirectTo);
    }
  }, [router]);

  const login = useCallback(async (nextUser) => {
    await loadAuthConfig();
    setUser(nextUser);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      router.replace('/login');
    });
  }, [router]);

  useEffect(() => {
    api('/users/me', { skipAuthRedirect: true })
      .then((data) => setUser(data.user))
      .catch((error) => {
        if (error.status !== 401) console.error(error.message);
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <AuthContext.Provider value={{ user, setUser, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
