import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, postJson } from '../lib/api';
import type { MeResponse, Role } from '../lib/types';

interface RegisterPayload {
  name: string;
  email: string;
  password: string;
  role: Role;
  institutionName?: string;
  institutionType?: string;
}

interface AuthContextValue {
  me: MeResponse | null;
  loading: boolean;
  refresh: () => Promise<MeResponse | null>;
  login: (email: string, password: string) => Promise<MeResponse>;
  register: (payload: RegisterPayload) => Promise<MeResponse>;
  demoLogin: (role: Role) => Promise<MeResponse>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async (): Promise<MeResponse | null> => {
    try {
      const data = await api<MeResponse>('/api/auth/me');
      setMe(data);
      return data;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setMe(null);
        return null;
      }
      setMe(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await postJson<MeResponse>('/api/auth/login', { email, password });
    setMe(data);
    return data;
  }, []);

  const register = useCallback(async (payload: RegisterPayload) => {
    const data = await postJson<MeResponse>('/api/auth/register', payload);
    setMe(data);
    return data;
  }, []);

  const demoLogin = useCallback(async (role: Role) => {
    const email = role === 'borrower' ? 'maya@vouch.demo' : 'northstar@vouch.demo';
    return login(email, 'demo1234');
  }, [login]);

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } finally {
      setMe(null);
    }
  }, []);

  const value = useMemo(
    () => ({ me, loading, refresh, login, register, demoLogin, logout }),
    [me, loading, refresh, login, register, demoLogin, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
