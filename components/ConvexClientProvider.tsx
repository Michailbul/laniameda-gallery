"use client";

import { ReactNode, useCallback, useEffect, useMemo } from "react";
import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react";
import { ConvexQueryCacheProvider } from "convex-helpers/react/cache";
import { useTelegramAuth } from "@/components/TelegramAuthProvider";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

if (!convexUrl) {
  throw new Error("NEXT_PUBLIC_CONVEX_URL is not configured.");
}

const client = new ConvexReactClient(convexUrl);

/** How long a query the app stopped using stays live, so going back is instant. */
const QUERY_CACHE_MS = 2 * 60 * 1000;
const QUERY_CACHE_SIZE = 40;

// A browser that was signed in last time asks for its token while the session
// is still being checked, instead of after it. The server decides from the
// cookie either way; the mark only saves signed-out visitors a request.
const SIGNED_IN_MARK = "lm-signed-in";
const requestToken = () => fetch("/api/auth/convex-token", { cache: "no-store" });
const readMark = () => {
  try {
    return window.localStorage.getItem(SIGNED_IN_MARK) === "1";
  } catch {
    return false;
  }
};
let earlyToken: Promise<Response> | null = typeof window !== "undefined" && readMark() ? requestToken() : null;
earlyToken?.catch(() => {});

// Convex learns who the browser is from a short-lived token minted by
// /api/auth/convex-token for the Telegram session. Anonymous visitors get no
// token and can still read the public showcase queries.
function useGalleryConvexAuth() {
  const { user, isLoading } = useTelegramAuth();
  const ownerUserId = user?.ownerUserId;

  const fetchAccessToken = useCallback(async () => {
    if (!ownerUserId) return null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const early = earlyToken;
        earlyToken = null;
        // An early "no" may be from before a sign-in: ask again.
        const first = await early?.catch(() => null);
        const response = first?.ok ? first : await requestToken();
        if (response.ok) {
          const data = (await response.json()) as { token?: string | null };
          return data.token ?? null;
        }
        // 401 means the session is genuinely gone; don't retry.
        if (response.status === 401) return null;
      } catch {
        // Retry once on transient network errors.
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    return null;
  }, [ownerUserId]);

  useEffect(() => {
    if (isLoading) return;
    try {
      if (ownerUserId) window.localStorage.setItem(SIGNED_IN_MARK, "1");
      else {
        earlyToken = null;
        window.localStorage.removeItem(SIGNED_IN_MARK);
      }
    } catch {
      // Private window: the token waits for the session check.
    }
  }, [isLoading, ownerUserId]);

  return useMemo(
    () => ({
      isLoading,
      isAuthenticated: Boolean(ownerUserId),
      fetchAccessToken,
    }),
    [isLoading, ownerUserId, fetchAccessToken],
  );
}

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  return (
    <ConvexProviderWithAuth client={client} useAuth={useGalleryConvexAuth}>
      <ConvexQueryCacheProvider expiration={QUERY_CACHE_MS} maxIdleEntries={QUERY_CACHE_SIZE}>
        {children}
      </ConvexQueryCacheProvider>
    </ConvexProviderWithAuth>
  );
}
