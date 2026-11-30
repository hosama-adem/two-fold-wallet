"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

import { api, assertOk } from "@/lib/api/client";
import { clearAccessToken, getAccessToken, setAccessToken } from "@/lib/api/session";

type AuthContextValue = {
  accessToken: string | null;
  isAuthenticated: boolean;
  setSession: (accessToken: string) => void;
  clearSession: () => void;
  refresh: () => Promise<boolean>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [accessToken, setTokenState] = useState<string | null>(() => getAccessToken());

  const setSession = useCallback((token: string) => {
    setAccessToken(token);
    setTokenState(token);
  }, []);

  const clearSession = useCallback(() => {
    clearAccessToken();
    setTokenState(null);
  }, []);

  const refresh = useCallback(async () => {
    const res = await api.POST("/v1/auth/refresh", { body: { refresh_token: "" } });
    if (!res.response.ok || !res.data?.access_token) {
      clearSession();
      return false;
    }
    setSession(res.data.access_token);
    return true;
  }, [clearSession, setSession]);

  const logout = useCallback(async () => {
    try {
      await api.POST("/v1/auth/logout", { body: { refresh_token: "" } });
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      accessToken,
      isAuthenticated: Boolean(accessToken),
      setSession,
      clearSession,
      refresh,
      logout,
    }),
    [accessToken, setSession, clearSession, refresh, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}

export async function loginRequest(phone: string, password: string) {
  const res = await api.POST("/v1/auth/login", { body: { phone, password } });
  return assertOk(res);
}
