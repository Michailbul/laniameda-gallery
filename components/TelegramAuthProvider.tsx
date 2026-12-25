"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { AppUser, AuthMeResponse } from "@/lib/auth-types";
import { requestJson } from "@/lib/app-api";
import { describeAuthBackendError, isConvexPlanLimitError } from "@/lib/auth-errors";

interface TelegramAuthContextValue {
  user: AppUser | null;
  isLoading: boolean;
  /** Non-null when /api/auth/me failed (server/database outage), not signed out. */
  authError: string | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  /** Telegram sign-in handoff: open the bot and wait for its Approve tap. */
  startTelegramLogin: () => void;
  /** The bot link of the sign-in this tab is waiting on, or null. */
  pendingLoginLink: string | null;
  loginError: string | null;
}

const TelegramAuthContext = createContext<TelegramAuthContextValue>({
  user: null,
  isLoading: true,
  authError: null,
  refresh: async () => {},
  logout: async () => {},
  startTelegramLogin: () => {},
  pendingLoginLink: null,
  loginError: null,
});

/** Waits before the second, third and fourth try at reading the session. */
const SESSION_RETRY_MS = [250, 800, 2000];

const LOGIN_POLL_MS = 2000;
const LOGIN_WAIT_MS = 10 * 60 * 1000;

type LoginPollResponse = {
  status: "signed_in" | "pending" | "none" | "error";
  error?: string;
};

type FetchMeResult =
  | { ok: true; user: AppUser | null }
  | { ok: false };

export function useTelegramAuth() {
  return useContext(TelegramAuthContext);
}

const DEV_AUTH_BYPASS_ENABLED =
  process.env.NODE_ENV !== "production" &&
  (process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS_ENABLED ?? "").toLowerCase() === "true";

export function TelegramAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const fetchMe = useCallback(async (): Promise<FetchMeResult> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const data = await requestJson<AuthMeResponse>("/api/auth/me", {
          cache: "no-store",
        });
        setAuthError(null);
        setUser(data.user);
        return { ok: true, user: data.user };
      } catch (error) {
        // One slow connection from the server to the database is common and
        // over in a moment: ask again before saying the gallery is down.
        const wait = isConvexPlanLimitError(error) ? undefined : SESSION_RETRY_MS[attempt];
        if (wait !== undefined) {
          await new Promise((resolve) => window.setTimeout(resolve, wait));
          continue;
        }
        // Never treat a server/database error or transient blip as signed out:
        // keep any existing signed-in user and surface the error instead.
        setAuthError(describeAuthBackendError(error, "session"));
        return { ok: false };
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await fetchMe();
      // Dev-mode auto-login: if genuinely signed out and bypass is enabled,
      // silently create one server-side and re-fetch. Persists for 30 days;
      // subsequent dev restarts skip this because the cookie is still valid.
      if (!cancelled && result.ok && result.user === null && DEV_AUTH_BYPASS_ENABLED) {
        try {
          const res = await fetch("/api/auth/dev-login", { method: "POST" });
          if (res.ok && !cancelled) await fetchMe();
        } catch {
          // dev-login route disabled / hostname not allowed; fall through to UI
        }
      }
      if (!cancelled) setIsLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchMe]);

  // Telegram opens in another tab/app. When the owner returns to the original
  // login tab, pick up the new cookie without requiring a manual reload.
  useEffect(() => {
    if (user || isLoading) return;
    let checking = false;
    const checkSession = () => {
      if (document.visibilityState !== "visible" || checking) return;
      checking = true;
      void fetchMe().finally(() => { checking = false; });
    };
    window.addEventListener("focus", checkSession);
    document.addEventListener("visibilitychange", checkSession);
    return () => {
      window.removeEventListener("focus", checkSession);
      document.removeEventListener("visibilitychange", checkSession);
    };
  }, [fetchMe, isLoading, user]);

  // Telegram opens the bot's links in the computer's default browser, which is
  // often not the browser this tab is in. So this tab holds a one-time code
  // (httpOnly cookie set by /api/auth/telegram/start), the bot asks for an
  // Approve tap, and this tab polls until the approval turns into its session.
  const [pendingLogin, setPendingLogin] = useState<{ link: string; since: number } | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);

  const startTelegramLogin = useCallback(() => {
    // Open the tab inside the click so popup blockers allow it; point it at the
    // bot once the link is ready.
    const tab = window.open("about:blank", "_blank");
    setLoginError(null);
    void (async () => {
      try {
        const { link } = await requestJson<{ link: string }>("/api/auth/telegram/start", {
          method: "POST",
        });
        if (tab) tab.location.href = link;
        setPendingLogin({ link, since: Date.now() });
      } catch (error) {
        tab?.close();
        setLoginError(error instanceof Error ? error.message : "Could not start sign-in.");
      }
    })();
  }, []);

  useEffect(() => {
    if (!pendingLogin || user) return;
    let stopped = false;
    let inFlight = false;
    const poll = async () => {
      if (stopped || inFlight) return;
      if (Date.now() - pendingLogin.since > LOGIN_WAIT_MS) {
        setPendingLogin(null);
        setLoginError("Sign-in timed out. Click Log in again.");
        return;
      }
      inFlight = true;
      try {
        const response = await fetch("/api/auth/telegram/poll", { method: "POST", cache: "no-store" });
        const data = (await response.json().catch(() => null)) as LoginPollResponse | null;
        if (stopped) return;
        if (data?.status === "signed_in") {
          await fetchMe();
          setPendingLogin(null);
        } else if (data?.status === "none") {
          setPendingLogin(null);
        } else if (!response.ok || data?.status === "error") {
          setPendingLogin(null);
          setLoginError(describeAuthBackendError(data?.error, "login"));
        }
      } catch {
        // Offline for a moment: the next tick tries again.
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(() => void poll(), LOGIN_POLL_MS);
    window.addEventListener("focus", poll);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", poll);
    };
  }, [fetchMe, pendingLogin, user]);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    try {
      await fetchMe();
    } finally {
      setIsLoading(false);
    }
  }, [fetchMe]);

  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthError(null);
    setUser(null);
  }, []);

  return (
    <TelegramAuthContext.Provider
      value={{
        user,
        isLoading,
        authError,
        refresh,
        logout,
        startTelegramLogin,
        pendingLoginLink: user ? null : pendingLogin?.link ?? null,
        loginError,
      }}
    >
      {children}
    </TelegramAuthContext.Provider>
  );
}
