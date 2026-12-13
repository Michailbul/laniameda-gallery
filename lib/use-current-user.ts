"use client";

import type { AppUser } from "@/lib/auth-types";
import { useTelegramAuth } from "@/components/TelegramAuthProvider";

interface UseCurrentUserResult {
  user: AppUser | null;
  isLoading: boolean;
  authError: string | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

export function useCurrentUser(): UseCurrentUserResult {
  const { user, isLoading, authError, refresh, logout } =
    useTelegramAuth();

  return {
    user,
    isLoading,
    authError,
    refresh,
    signOut: logout,
  };
}
