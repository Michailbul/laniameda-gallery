"use client";

import { useState } from "react";
import { Dialog, Popover } from "radix-ui";
import { ChevronRight, X } from "lucide-react";
import { MenuFilterAdmin } from "@/components/gallery/menu-filter-admin";
import { ViewsPanel, type ViewsPanelProps } from "@/components/gallery/filter-presets";
import type { HideableCollection, MenuFilterItem } from "@/components/gallery/filter-bar";

type Switch = { key: string; label: string; hint: string; on: boolean; set: (on: boolean) => void };

/** The view options behind one button: what used to fill the toolbar. */
export function MorePanel({ switches, similarity, views, leaveOut, admin, onPublishAll }: {
  switches: Switch[];
  /** Shown while Group similar is on: 0 tight, 1 loose. */
  similarity?: { value: number; set: (value: number) => void };
  views?: ViewsPanelProps;
  leaveOut?: { items: HideableCollection[]; out: string[]; toggle: (id: string) => void };
  admin?: { ownerUserId: string; menuFilters: MenuFilterItem[] };
  onPublishAll?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  return (
    <div className="home-options">
      {switches.map(({ key, label, hint, on, set }) => (
        <button key={key} type="button" role="switch" aria-checked={on} className="home-option" onClick={() => set(!on)}>
          <span>{label}<small>{hint}</small></span><i aria-hidden />
        </button>
      ))}
      {similarity ? (
        <label className="home-option-range">
          <span>Near copies</span>
          <input type="range" min={0} max={1} step={0.05} value={similarity.value} aria-label="How alike, from near copies to same subject" onChange={(event) => similarity.set(Number(event.target.value))} />
          <span>Same subject</span>
        </label>
      ) : null}
      {leaveOut && leaveOut.items.length > 0 ? (
        <>
          <button type="button" className="home-option" aria-expanded={choosing} onClick={() => setChoosing((open) => !open)}>
            <span>Leave out collections<small>{leaveOut.out.length > 0 ? `${leaveOut.out.length} left out of the grid` : "Their pieces stay out of the main grid"}</small></span>
            <ChevronRight aria-hidden data-turn={choosing || undefined} />
          </button>
          {choosing ? (
            <div className="home-chips home-options-chips">
              {leaveOut.items.map((entry) => (
                <button key={entry.id} type="button" className="home-chip" data-excluded={leaveOut.out.includes(entry.id) || undefined} aria-pressed={leaveOut.out.includes(entry.id)} onClick={() => leaveOut.toggle(entry.id)}>{entry.name}</button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
      {views ? <div className="home-options-views"><h3>Saved views</h3><ViewsPanel {...views} /></div> : null}
      {admin ? <button type="button" className="home-option" onClick={() => setEditing(true)}><span>Edit filter chips<small>Add, rename, reorder or remove them</small></span><ChevronRight aria-hidden /></button> : null}
      {onPublishAll ? (
        <Popover.Close asChild>
          <button type="button" className="home-option" onClick={onPublishAll}><span>Publish everything shown…<small>Counts the private pieces, then asks</small></span><ChevronRight aria-hidden /></button>
        </Popover.Close>
      ) : null}
      {admin && editing ? (
        <Dialog.Root open onOpenChange={setEditing}>
          <Dialog.Portal>
            <Dialog.Overlay className="home home-scrim" />
            <Dialog.Content className="home home-dialog home-admin" aria-describedby={undefined}>
              <Dialog.Title className="home-dialog-title">Filter chips</Dialog.Title>
              <Dialog.Close className="home-icon-button home-dialog-close" aria-label="Close"><X aria-hidden /></Dialog.Close>
              <MenuFilterAdmin ownerUserId={admin.ownerUserId} menuFilters={admin.menuFilters} onClose={() => setEditing(false)} />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      ) : null}
    </div>
  );
}
