import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { getMe, login as loginApi, logout as logoutApi } from "../api/auth";
import { extractErrorMessage, registerUnauthorizedHandler } from "../api/client";
import { tokenStorage } from "../api/tokenStorage";
import type { User } from "../types";

interface AuthContextValue {
  user: User | null;
  /** true while we're restoring the session on first load (calling /auth/me) */
  restoring: boolean;
  loginError: string | null;
  loggingIn: boolean;
  login: (username: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const clearSession = useCallback(() => {
    tokenStorage.clear();
    setUser(null);
  }, []);

  // Restore session on load: if a token is already stored, validate it with
  // GET /auth/me before showing the dashboard. If that 401s, the client's
  // interceptor already clears the token and calls this same handler.
  useEffect(() => {
    registerUnauthorizedHandler(clearSession);

    const token = tokenStorage.get();
    if (!token) {
      setRestoring(false);
      return;
    }

    getMe()
      .then((me) => setUser(me))
      .catch(() => {
        // interceptor already cleared the token on 401; this covers other
        // failures (network, 500, etc.) by simply not restoring the session.
        setUser(null);
      })
      .finally(() => setRestoring(false));
  }, [clearSession]);

  const login = useCallback(async (username: string, password: string) => {
    setLoggingIn(true);
    setLoginError(null);
    try {
      const { access_token } = await loginApi(username, password);
      tokenStorage.set(access_token);
      const me = await getMe();
      setUser(me);
      return true;
    } catch (err) {
      setLoginError(extractErrorMessage(err, "Invalid username or password."));
      return false;
    } finally {
      setLoggingIn(false);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await logoutApi();
    } catch {
      // even if the server call fails, clear the local session
    } finally {
      clearSession();
    }
  }, [clearSession]);

  return (
    <AuthContext.Provider value={{ user, restoring, loginError, loggingIn, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
