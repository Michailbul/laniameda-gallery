"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { Home, Layers, LayoutGrid, Moon, Search, Plus, Shuffle, Sun, User, X } from "lucide-react";
import { TelegramLoginButton } from "./telegram-login-button";
import { useTheme } from "@/lib/use-theme";
import { isGalleryPath } from "@/lib/gallery-routes";

interface MobileBottomNavUser {
  firstName?: string | null;
  email?: string | null;
  photoUrl?: string | null;
  username?: string | null;
}

interface MobileBottomNavProps {
  onAddClick?: () => void;
  /** Opens the browse sheet (search, worlds, shelves, sections). */
  onSearchClick?: () => void;
  searchActive?: boolean;
  /** Home also leaves any open tab (Moodboards, Storybooks…) for the grid. */
  onHomeClick?: () => void;
  /** Opens the Moodboards tab; the item shows only when set. */
  onMoodboardsClick?: () => void;
  moodboardsActive?: boolean;
  user?: MobileBottomNavUser | null;
  onSignOut?: () => void;
  /** Open Inbox decisions across worlds; undefined hides the Decisions item. */
  inboxOpenCount?: number;
}

export function MobileBottomNav({ onAddClick, onSearchClick, searchActive = false, onHomeClick, onMoodboardsClick, moodboardsActive = false, user, onSignOut, inboxOpenCount }: MobileBottomNavProps) {
  const pathname = usePathname();
  // The gallery lives at /, /w/…, /storybooks/… and so on; Home is lit on all
  // of them and, there, resets the view in place instead of reloading the page.
  const onGallery = isGalleryPath(pathname);
  const homeActive = onGallery && !moodboardsActive;
  const [profileOpen, setProfileOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();

  const handleSearch = () => {
    if (onSearchClick) {
      onSearchClick();
      return;
    }
    const target = document.getElementById("top-tag-system");
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <>
      <nav
        className="animate-bottom-nav-slide-up fixed bottom-0 left-0 right-0 z-50 flex items-center justify-around border-t md:hidden"
        style={{
          height: "var(--mobile-bottom-nav-height)",
          background:
            "linear-gradient(180deg, rgba(var(--pillar-r), var(--pillar-g), var(--pillar-b), 0.06) 0%, color-mix(in srgb, var(--paper) 95%, transparent) 100%)",
          backdropFilter: "blur(24px) saturate(180%)",
          WebkitBackdropFilter: "blur(24px) saturate(180%)",
          borderColor: "var(--border-subtle)",
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        {/* Home */}
        <Link
          href="/"
          onClick={(event) => {
            if (onHomeClick && onGallery) event.preventDefault();
            onHomeClick?.();
          }}
          className="relative flex flex-col items-center gap-0.5 px-3 py-1 transition-colors"
          style={{
            color: homeActive ? "var(--amber-9)" : "var(--text-ghost)",
            transitionDuration: "var(--duration-instant)",
          }}
        >
          <Home className="h-5 w-5" />
          <span className="text-[9px] font-medium tracking-wide">Home</span>
          {homeActive && (
            <span
              className="absolute -bottom-0.5 block h-[3px] w-[3px] rounded-full"
              style={{
                backgroundColor: "var(--amber-9)",
                boxShadow: "0 0 6px rgba(var(--pillar-r), var(--pillar-g), var(--pillar-b), 0.55)",
              }}
            />
          )}
        </Link>

        {/* Search: the browse sheet (worlds, shelves, sections, pieces) */}
        <button
          type="button"
          onClick={handleSearch}
          aria-label="Search"
          aria-expanded={onSearchClick ? searchActive : undefined}
          className="relative flex flex-col items-center gap-0.5 px-3 py-1 transition-colors"
          style={{
            color: searchActive ? "var(--amber-9)" : "var(--text-ghost)",
            transitionDuration: "var(--duration-instant)",
          }}
        >
          <Search className="h-5 w-5" />
          <span className="text-[9px] font-medium tracking-wide">Search</span>
        </button>

        {/* Decisions: the worlds' Inboxes */}
        {inboxOpenCount !== undefined && (
          <Link
            href="/inbox"
            className="relative flex flex-col items-center gap-0.5 px-3 py-1 transition-colors"
            style={{ color: "var(--text-ghost)", transitionDuration: "var(--duration-instant)" }}
            aria-label={inboxOpenCount > 0 ? `Decisions, ${inboxOpenCount} waiting` : "Decisions"}
          >
            <Layers className="h-5 w-5" />
            <span className="text-[9px] font-medium tracking-wide">Decide</span>
            {inboxOpenCount > 0 && (
              <span
                className="absolute right-1 top-0 min-w-[16px] px-1 py-[1px] text-center text-[9px] font-bold leading-[14px]"
                style={{ fontFamily: "var(--lm-font)", borderRadius: "var(--lm-radius)", background: "var(--lm-coral)", color: "var(--lm-paper)" }}
              >
                {inboxOpenCount}
              </span>
            )}
          </Link>
        )}

        {/* Add */}
        <button
          type="button"
          onClick={onAddClick}
          className="flex h-11 w-11 items-center justify-center rounded-full transition-transform active:scale-90"
          style={{
            background: "linear-gradient(135deg, var(--amber-9), var(--warm-accent))",
            boxShadow: "0 4px 16px rgba(var(--pillar-r), var(--pillar-g), var(--pillar-b), 0.3)",
            transitionDuration: "var(--duration-fast)",
          }}
          aria-label="Add to library"
        >
          <Plus
            className="h-5 w-5"
            style={{ color: "var(--amber-contrast)" }}
          />
        </button>

        {/* Moodboards */}
        {onMoodboardsClick && (
          <button
            type="button"
            onClick={onMoodboardsClick}
            aria-pressed={moodboardsActive}
            className="relative flex flex-col items-center gap-0.5 px-3 py-1 transition-colors"
            style={{
              color: moodboardsActive ? "var(--amber-9)" : "var(--text-ghost)",
              transitionDuration: "var(--duration-instant)",
            }}
          >
            <LayoutGrid className="h-5 w-5" />
            <span className="text-[9px] font-medium tracking-wide">Boards</span>
            {moodboardsActive && (
              <span
                className="absolute -bottom-0.5 block h-[3px] w-[3px] rounded-full"
                style={{
                  backgroundColor: "var(--amber-9)",
                  boxShadow: "0 0 6px rgba(var(--pillar-r), var(--pillar-g), var(--pillar-b), 0.55)",
                }}
              />
            )}
          </button>
        )}

        {/* Profile / Login */}
        <button
          type="button"
          onClick={() => setProfileOpen(true)}
          className="relative flex flex-col items-center gap-0.5 px-3 py-1 transition-colors"
          style={{
            color: user ? "var(--amber-9)" : "var(--text-ghost)",
            transitionDuration: "var(--duration-instant)",
          }}
          aria-label={user ? "Profile" : "Sign in"}
        >
          {user?.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={user.photoUrl}
              alt={user.firstName ?? "User"}
              className="h-5 w-5 rounded-full object-cover"
            />
          ) : (
            <User className="h-5 w-5" />
          )}
          <span className="text-[9px] font-medium tracking-wide">
            {user ? "Profile" : "Sign in"}
          </span>
        </button>
      </nav>

      {/* Profile / Login Sheet */}
      {profileOpen && (
        <div className="fixed inset-0 z-70 md:hidden">
          <div
            className="absolute inset-0 backdrop-blur-sm animate-fade-in"
            style={{ backgroundColor: "var(--lm-scrim)" }}
            onClick={() => setProfileOpen(false)}
            aria-hidden="true"
          />
          <div
            className="absolute inset-x-0 bottom-0 rounded-t-3xl border-t animate-sheet-slide-up"
            style={{
              background: "linear-gradient(180deg, var(--paper-muted) 0%, var(--paper) 100%)",
              borderColor: "var(--border-subtle)",
              paddingBottom: "env(safe-area-inset-bottom)",
            }}
          >
            {/* Drag handle */}
            <div className="flex justify-center pt-3 pb-1">
              <div
                className="h-1 w-10 rounded-full"
                style={{ backgroundColor: "var(--border-strong)" }}
              />
            </div>

            <div className="px-5 pb-6 pt-2">
              {/* Header */}
              <div className="mb-4 flex items-center justify-between">
                <h3
                  className="font-display text-lg italic"
                  style={{ color: "var(--text-primary)" }}
                >
                  {user ? "Profile" : "Sign in"}
                </h3>
                <button
                  type="button"
                  onClick={() => setProfileOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full"
                  style={{ color: "var(--text-ghost)" }}
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Appearance — available signed in or out */}
              <button
                type="button"
                onClick={toggleTheme}
                role="switch"
                aria-checked={theme === "light"}
                aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
                className="mb-4 flex w-full items-center gap-3 py-2 text-[10px] font-semibold uppercase tracking-[0.18em]"
                style={{
                  fontFamily: "var(--font-mono)",
                  color: "var(--text-tertiary)",
                  borderTop: "1px solid var(--border-subtle)",
                  borderBottom: "1px solid var(--border-subtle)",
                }}
              >
                {theme === "dark" ? (
                  <Moon className="h-3.5 w-3.5" />
                ) : (
                  <Sun className="h-3.5 w-3.5" />
                )}
                <span>theme</span>
                <span className="ml-auto" style={{ color: "var(--text-secondary)" }}>
                  {theme}
                </span>
              </button>

              {/* The swipe sorter: the vault one frame at a time, one thumb */}
              {inboxOpenCount !== undefined && (
                <Link
                  href="/swipe"
                  onClick={() => setProfileOpen(false)}
                  className="-mt-4 mb-4 flex w-full items-center gap-3 py-2 text-[10px] font-semibold uppercase tracking-[0.18em]"
                  style={{ fontFamily: "var(--font-mono)", color: "var(--text-tertiary)", borderBottom: "1px solid var(--border-subtle)" }}
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  <span>swipe</span>
                  <span className="ml-auto" style={{ color: "var(--text-secondary)" }}>sort the gallery</span>
                </Link>
              )}

              {user ? (
                <div className="flex flex-col gap-4">
                  <div className="flex items-center gap-3">
                    {user.photoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={user.photoUrl}
                        alt={user.firstName ?? "User"}
                        className="h-12 w-12 rounded-full object-cover"
                        style={{ border: "2px solid var(--border-default)" }}
                      />
                    ) : (
                      <div
                        className="flex h-12 w-12 items-center justify-center rounded-full text-sm font-semibold"
                        style={{
                          backgroundColor: "var(--surface-3)",
                          border: "2px solid var(--border-default)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        {(user.firstName?.[0] ?? user.email?.[0] ?? "U").toUpperCase()}
                      </div>
                    )}
                    <div>
                      <p className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
                        {user.username ? `@${user.username}` : user.firstName ?? user.email ?? "User"}
                      </p>
                      {user.email && (
                        <p className="text-xs" style={{ color: "var(--text-ghost)" }}>
                          {user.email}
                        </p>
                      )}
                    </div>
                  </div>
                  {onSignOut && (
                    <button
                      type="button"
                      onClick={() => {
                        onSignOut();
                        setProfileOpen(false);
                      }}
                      className="self-start py-1 text-[10px] font-semibold uppercase tracking-[0.18em] transition-colors hover:text-[var(--coral)]"
                      style={{
                        fontFamily: "var(--font-mono)",
                        backgroundColor: "transparent",
                        color: "var(--text-tertiary)",
                      }}
                    >
                      sign out
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <TelegramLoginButton size="medium" />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
