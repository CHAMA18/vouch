import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, postJson } from '../lib/api';
import type { MeResponse, Role } from '../lib/types';

interface RegisterPayload {
  name: string;
  email: string;
  password: string;
  role: Role;
  phone?: string;
  acceptLegal: boolean;
  institutionName?: string;
  institutionType?: string;
}

export type LoginResult = { twoFactorRequired: true; challengeToken: string } | MeResponse;

interface AuthContextValue {
  me: MeResponse | null;
  loading: boolean;
  refresh: () => Promise<MeResponse | null>;
  login: (email: string, password: string) => Promise<LoginResult>;
  completeTwoFactor: (challengeToken: string, code: string) => Promise<MeResponse>;
  register: (payload: RegisterPayload) => Promise<MeResponse>;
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

  const login = useCallback(async (email: string, password: string): Promise<LoginResult> => {
    const data = await postJson<LoginResult>('/api/auth/login', { email, password });
    if ('twoFactorRequired' in data) return data;
    setMe(data);
    return data;
  }, []);

  const completeTwoFactor = useCallback(async (challengeToken: string, code: string): Promise<MeResponse> => {
    const data = await postJson<MeResponse>('/api/auth/login/2fa', { challengeToken, code });
    setMe(data);
    return data;
  }, []);

  const register = useCallback(async (payload: RegisterPayload) => {
    const data = await postJson<MeResponse>('/api/auth/register', payload);
    setMe(data);
    return data;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } finally {
      setMe(null);
    }
  }, []);

  const value = useMemo(
    () => ({ me, loading, refresh, login, completeTwoFactor, register, logout }),
    [me, loading, refresh, login, completeTwoFactor, register, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
