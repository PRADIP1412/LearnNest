import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  resetUnauthorizedFlag,
  setUnauthorizedHandler,
} from '../../../lib/axios.js';
import {
  clearStoredToken,
  getStoredToken,
  setStoredToken,
} from './authStorage.js';
import { authKeys, useMeQuery } from './useAuth.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const [token, setToken] = useState(() => getStoredToken());
  const [sessionExpired, setSessionExpired] = useState(false);

  const meQuery = useMeQuery({ enabled: Boolean(token) });

  const clearSession = useCallback(
    ({ expired = false } = {}) => {
      clearStoredToken();
      setToken('');
      setSessionExpired(expired);
      // PWA #10: clear ALL cached query data on logout & session expiry.
      // Intentionally NEVER touches IndexedDB (saved recording parts) or offline static files!
      queryClient.clear();
    },
    [queryClient]
  );

  const setSession = useCallback(
    ({ token: nextToken, user: nextUser }) => {
      resetUnauthorizedFlag();
      setSessionExpired(false);
      setStoredToken(nextToken);
      setToken(nextToken);
      if (nextUser) {
        queryClient.setQueryData(authKeys.me, nextUser);
      } else {
        queryClient.invalidateQueries({ queryKey: authKeys.me });
      }
    },
    [queryClient]
  );

  const logout = useCallback(() => {
    clearSession({ expired: false });
  }, [clearSession]);

  const dismissSessionExpired = useCallback(() => {
    setSessionExpired(false);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession({ expired: true });
    });
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  const user = token ? meQuery.data || null : null;
  const isInitializing = Boolean(token) && meQuery.isPending;

  const value = useMemo(
    () => ({
      token,
      user,
      isAuthenticated: Boolean(token && user),
      isInitializing,
      meError: token && meQuery.isError ? meQuery.error : null,
      sessionExpired,
      setSession,
      logout,
      dismissSessionExpired,
      refetchMe: meQuery.refetch,
    }),
    [
      token,
      user,
      isInitializing,
      meQuery.isError,
      meQuery.error,
      meQuery.refetch,
      sessionExpired,
      setSession,
      logout,
      dismissSessionExpired,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
