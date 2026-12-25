"use client";

/* eslint-disable @next/next/no-img-element */
import type { ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import Link from "next/link";
import { Archive, ChevronRight, FolderArchive, Keyboard, LogOut, MessageSquarePlus, Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "@/lib/use-theme";
import type { ThemePreference } from "@/lib/theme";
import { OPEN_FEEDBACK_EVENT } from "@/components/feedback/feedback-button";
import { useArchiveTray } from "@/components/gallery/asset-review-controls";
import type { HomeModel, HomePlace, HomeUser } from "./types";
import { openShortcuts } from "./shortcuts";

const THEMES: Array<{ value: ThemePreference; label: string; icon: typeof Sun }> = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Auto", icon: Monitor },
];

export function Avatar({ user }: { user: HomeUser | null }) {
  return user?.photoUrl
    ? <img className="home-avatar" src={user.photoUrl} alt="" width={28} height={28} />
    : <span className="home-avatar" aria-hidden>{user?.initial ?? "?"}</span>;
}

export function PlaceItem({ place }: { place: HomePlace }) {
  const { icon: Icon, label, hint, href, onOpen } = place;
  const inside = <><Icon aria-hidden /><span className="home-menu-text">{label}{hint ? <small>{hint}</small> : null}</span></>;
  return href
    ? <DropdownMenu.Item asChild className="home-menu-item"><Link href={href}>{inside}</Link></DropdownMenu.Item>
    : <DropdownMenu.Item className="home-menu-item" onSelect={() => onOpen?.()}>{inside}</DropdownMenu.Item>;
}

/** Everything about the account and the app itself, behind the profile picture. */
export function ProfileMenu({ model, side = "bottom", align = "end", className, children }: {
  model: HomeModel;
  side?: "top" | "bottom" | "right";
  align?: "start" | "end";
  className?: string;
  /** The button's inside; the picture alone when unset. */
  children?: ReactNode;
}) {
  const { preference, setPreference } = useTheme();
  const tray = useArchiveTray();
  const { user } = model;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className={className ?? "home-avatar-button"} aria-label={`Profile and settings${user ? `, ${user.name}` : ""}`}>
          {children ?? <Avatar user={user} />}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="home home-menu home-profile" side={side} align={align} sideOffset={8} collisionPadding={12}>
          {user ? (
            <div className="home-profile-head">
              <Avatar user={user} />
              <span><strong>{user.name}</strong>{user.handle ? <small>{user.handle}</small> : null}</span>
            </div>
          ) : null}
          <div className="home-theme" role="group" aria-label="Appearance">
            {THEMES.map(({ value, label, icon: Icon }) => (
              <button key={value} type="button" aria-pressed={preference === value} onClick={() => setPreference(value)}><Icon aria-hidden />{label}</button>
            ))}
          </div>
          <DropdownMenu.Separator className="home-menu-line" />
          {model.account.map((place) => <PlaceItem key={place.key} place={place} />)}
          <DropdownMenu.Separator className="home-menu-line" />
          {tray ? (
            <DropdownMenu.Item className="home-menu-item" onSelect={tray.open}>
              <Archive aria-hidden /><span className="home-menu-text">Recently archived</span><span className="home-menu-count">{tray.count}</span>
            </DropdownMenu.Item>
          ) : null}
          <DropdownMenu.Item className="home-menu-item" onSelect={openShortcuts}>
            <Keyboard aria-hidden /><span className="home-menu-text">Keyboard shortcuts</span><kbd className="home-kbd">?</kbd>
          </DropdownMenu.Item>
          <DropdownMenu.Item className="home-menu-item" onSelect={() => window.dispatchEvent(new Event(OPEN_FEEDBACK_EVENT))}>
            <MessageSquarePlus aria-hidden /><span className="home-menu-text">Send feedback</span><kbd className="home-kbd">`</kbd>
          </DropdownMenu.Item>
          {model.archivedPages.length > 0 ? (
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger className="home-menu-item">
                <FolderArchive aria-hidden /><span className="home-menu-text">Archived pages</span><ChevronRight className="home-menu-tick" aria-hidden />
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent className="home home-menu" sideOffset={6} collisionPadding={12}>
                  {model.archivedPages.map((place) => <PlaceItem key={place.key} place={place} />)}
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
          ) : null}
          {model.signOut ? (
            <>
              <DropdownMenu.Separator className="home-menu-line" />
              <DropdownMenu.Item className="home-menu-item" onSelect={() => model.signOut?.()}><LogOut aria-hidden />Sign out</DropdownMenu.Item>
            </>
          ) : null}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** A quiet menu of pages: "Library", "Tools". */
export function PlacesMenu({ label, places, children, className, align = "start" }: {
  label: string; places: HomePlace[]; children: ReactNode; className?: string; align?: "start" | "end";
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className={className ?? "home-button"} aria-label={label}>{children}</button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="home home-menu" align={align} sideOffset={8} collisionPadding={12}>
          {places.map((place) => (
            <PlaceItem key={place.key} place={place} />
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

