import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { applyTheme, getSavedTheme, saveTheme } from '../lib/theme.js';
import { ToastProvider } from '../components/ui/Toast.jsx';
import { AuthProvider } from '../features/auth/api/AuthContext.jsx';

const ThemeContext = createContext(null);

function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => getSavedTheme());
  const [resolvedTheme, setResolvedTheme] = useState(() => applyTheme(getSavedTheme()));

  const setTheme = useCallback((nextTheme) => {
    setThemeState(nextTheme);
    setResolvedTheme(saveTheme(nextTheme));
  }, []);

  useEffect(() => {
    setResolvedTheme(applyTheme(theme));
    if (theme !== 'system' || !window.matchMedia) return;

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => setResolvedTheme(applyTheme('system'));
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, [theme]);

  const value = useMemo(
    () => ({ theme, resolvedTheme, setTheme }),
    [theme, resolvedTheme, setTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside AppProviders');
  return ctx;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60 * 1000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export function AppProviders({ children }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>{children}</AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
