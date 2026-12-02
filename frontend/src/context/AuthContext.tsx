import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, setActiveOrganizationHeader } from '../lib/api';
import type { Capabilities, UserSession } from '../types';

interface AuthContextValue {
  user: UserSession | null;
  capabilities: Capabilities | null;
  loading: boolean;
  refreshUser: () => Promise<void>;
  switchOrg: (orgId: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserSession | null>(null);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const caps = await api.get<Capabilities>('status');
      setCapabilities(caps);
      if (!caps.authReady) {
        setUser(null);
        return;
      }
      try {
        const me = await api.get<UserSession>('me');
        setUser(me);
        setActiveOrganizationHeader(me.organization_id);
      } catch {
        setUser(null);
      }
    } catch {
      setCapabilities(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const switchOrg = async (orgId: string) => {
    await api.post('organizations/switch', { organization_id: orgId });
    setActiveOrganizationHeader(orgId);
    await refreshUser();
  };

  const logout = async () => {
    await api.post('auth/logout', {});
    setUser(null);
    setActiveOrganizationHeader(null);
  };

  return (
    <AuthContext.Provider value={{ user, capabilities, loading, refreshUser, switchOrg, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
