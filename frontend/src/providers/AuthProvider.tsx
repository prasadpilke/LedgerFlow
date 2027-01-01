import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient, ApiClientError, LOGIN_ENDED, setApiOrganizationId } from '../services/apiClient';
import type { AuthMeData, OrganizationMembershipSummary } from '../types/api';

interface AuthContextValue {
  isLoading: boolean;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  sessionExpired: boolean;
  serviceUnavailable: boolean;
  data: AuthMeData | null;
  activeOrg: OrganizationMembershipSummary | null;
  /** True when the user holds at least one of the given codes (owners always do). */
  hasPermission: (...anyOf: string[]) => boolean;
  /** `silent` re-reads the user in place, without the full-page loading screen. */
  refreshSession: (options?: { silent?: boolean }) => Promise<void>;
  switchOrganization: (organizationId: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [isLoading, setIsLoading] = useState(true);
  const [data, setData] = useState<AuthMeData | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [serviceUnavailable, setServiceUnavailable] = useState(false);
  const qc = useQueryClient();
  const inFlightRefresh = useRef<Promise<void> | null>(null);

  const refreshSession = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    if (inFlightRefresh.current) {
      if (silent) return inFlightRefresh.current;
      // That answer may still be about the business that was open before, so ask once more after it.
      await inFlightRefresh.current;
    }

    const task = (async () => {
      if (!silent) setIsLoading(true);
      setServiceUnavailable(false);
      try {
        const me = await apiClient.get<AuthMeData>('/auth/me');
        setApiOrganizationId(me.activeOrganizationId);
        setData(me);
        setSessionExpired(false);
      } catch (err) {
        // A failed background refresh keeps the current session on screen
        if (silent && !(err instanceof ApiClientError && err.status === 401)) return;
        if (err instanceof ApiClientError) {
          if (err.status === 401) {
            setData(null);
            setApiOrganizationId(null);
          } else if (err.status === 503) {
            setServiceUnavailable(true);
            setData(null);
          } else {
            setData(null);
          }
        } else {
          setData(null);
        }
      } finally {
        setIsLoading(false);
        inFlightRefresh.current = null;
      }
    })();

    inFlightRefresh.current = task;
    return task;
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  // The login ended while somebody was working: leave nothing of theirs on the screen.
  const isLoggedIn = Boolean(data);
  useEffect(() => {
    if (!isLoggedIn) return undefined;
    const end = () => {
      setSessionExpired(true);
      setData(null);
      setApiOrganizationId(null);
      qc.clear();
    };
    window.addEventListener(LOGIN_ENDED, end);
    return () => window.removeEventListener(LOGIN_ENDED, end);
  }, [isLoggedIn, qc]);

  const switchOrganization = useCallback(
    async (organizationId: string) => {
      await apiClient.post('/auth/switch-organization', { organizationId });
      // Tenant boundary: abort in-flight reads and drop every cached record of the previous
      // business before anything is fetched for the new one.
      await qc.cancelQueries();
      setApiOrganizationId(organizationId);
      qc.clear();
      await refreshSession();
      qc.clear();
    },
    [refreshSession, qc],
  );

  const logout = useCallback(async () => {
    try {
      await apiClient.post('/auth/logout');
    } finally {
      setApiOrganizationId(null);
      setData(null);
      setSessionExpired(false);
      qc.clear();
    }
  }, [qc]);

  const hasPermission = useCallback(
    (...anyOf: string[]): boolean => {
      if (!data) return false;
      const membership = data.memberships.find((m) => m.organizationId === data.activeOrganizationId);
      if (membership?.isOwner) return true;
      return anyOf.some((code) => data.permissions.includes(code));
    },
    [data],
  );

  const activeOrg =
    data?.memberships.find((m) => m.organizationId === data.activeOrganizationId) ?? null;
  const isSuperAdmin =
    data?.role === 'SUPER_ADMIN' || data?.user?.role === 'SUPER_ADMIN';

  const value = useMemo<AuthContextValue>(
    () => ({
      isLoading,
      isAuthenticated: Boolean(data?.user),
      isSuperAdmin,
      sessionExpired,
      serviceUnavailable,
      data,
      activeOrg,
      hasPermission,
      refreshSession,
      switchOrganization,
      logout,
    }),
    [
      isLoading,
      isSuperAdmin,
      sessionExpired,
      serviceUnavailable,
      data,
      activeOrg,
      hasPermission,
      refreshSession,
      switchOrganization,
      logout,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
