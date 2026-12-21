import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export type Theme = 'light' | 'dark';
type ThemePreference = Theme | 'system';

interface ThemeContextValue {
  theme: Theme;
  preference: ThemePreference;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const STORAGE_KEY = 'vouch-theme';
const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark';
}

function readPreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isTheme(stored) || stored === 'system') return stored;
  } catch {
    // Storage can be blocked in private or embedded contexts. Fall back to the system preference.
  }
  return 'system';
}

function systemTheme(): Theme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<ThemePreference>(readPreference);
  const [system, setSystem] = useState<Theme>(systemTheme);
  const [theme, setResolvedTheme] = useState<Theme>(() => {
    const initial = readPreference();
    return initial === 'system' ? systemTheme() : initial;
  });
  const themeRef = useRef(theme);
  const transitionTimer = useRef<number | null>(null);

  const applyTheme = useCallback((next: Theme, animate: boolean) => {
    if (themeRef.current === next && !animate) {
      document.documentElement.dataset.theme = next;
      document.documentElement.style.colorScheme = next;
      return;
    }
    const changed = themeRef.current !== next;
    themeRef.current = next;
    setResolvedTheme(next);
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;

    if (changed && animate && typeof window.matchMedia === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const root = document.documentElement;
      root.classList.add('theme-switching');
      if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
      transitionTimer.current = window.setTimeout(() => {
        root.classList.remove('theme-switching');
        transitionTimer.current = null;
      }, 360);
    }
  }, []);

  // React to operating system theme changes while the preference is "system".
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setSystem(event.matches ? 'dark' : 'light');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const next = preference === 'system' ? system : preference;
    applyTheme(next, false);
  }, [preference, system, applyTheme]);

  // Keep separate tabs in sync when the theme changes elsewhere.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return;
      const next: ThemePreference = isTheme(event.newValue) || event.newValue === 'system' ? event.newValue : 'system';
      setPreference(next);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => () => {
    if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
  }, []);

  const setTheme = useCallback((next: Theme) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage failures. The theme still applies for this session.
    }
    setPreference(next);
    applyTheme(next, true);
  }, [applyTheme]);

  const toggleTheme = useCallback(() => {
    setTheme(themeRef.current === 'dark' ? 'light' : 'dark');
  }, [setTheme]);

  const value = useMemo(
    () => ({ theme, preference, setTheme, toggleTheme }),
    [theme, preference, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used inside ThemeProvider');
  return context;
}
