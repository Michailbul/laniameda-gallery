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

interface TelegramAuthContextValue {
  user: AppUser | null;
  isLoading: boolean;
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
  refresh: async () => {},
  logout: async () => {},
  startTelegramLogin: () => {},
  pendingLoginLink: null,
  loginError: null,
});

const LOGIN_POLL_MS = 2000;
const LOGIN_WAIT_MS = 10 * 60 * 1000;

type LoginPollResponse = { status: "signed_in" | "pending" | "none" | "error" };

export function useTelegramAuth() {
  return useContext(TelegramAuthContext);
}

const DEV_AUTH_BYPASS_ENABLED =
  process.env.NODE_ENV !== "production" &&
  (process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS_ENABLED ?? "").toLowerCase() === "true";

export function TelegramAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const fetchMe = useCallback(async (): Promise<AppUser | null> => {
    try {
      const data = await requestJson<AuthMeResponse>("/api/auth/me");
      setUser(data.user);
      return data.user;
    } catch {
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const me = await fetchMe();
      // Dev-mode auto-login: if no session and bypass is enabled, silently
      // create one server-side and re-fetch. Persists for 30 days; subsequent
      // dev restarts skip this entirely because the cookie is still valid.
      if (!cancelled && me === null && DEV_AUTH_BYPASS_ENABLED) {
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
    setUser(null);
  }, []);

  return (
    <TelegramAuthContext.Provider
      value={{
        user,
        isLoading,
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
