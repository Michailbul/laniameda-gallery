"use client";

import { useEffect, useState } from "react";
import { Dialog } from "radix-ui";
import { X } from "lucide-react";
import { FRAME_KEYS } from "@/components/gallery/asset-review-controls";

const OPEN_EVENT = "lm-open-shortcuts";
export const openShortcuts = () => window.dispatchEvent(new Event(OPEN_EVENT));

export const typingIn = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

const FIND: Array<[string, string]> = [
  ["⌘ F", "Search"],
  ["⌘ F twice", "Find in page"],
  ["⌘ ↵", "Search every world"],
  ["Esc", "Close what is open"],
  ["P", "Only Pinterest saves"],
  ["⌘ A", "Select everything shown"],
  ["?", "This list"],
];

/** Every key in one place, instead of a bar across the pictures. */
export function ShortcutsDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "?" || event.metaKey || event.ctrlKey || event.altKey || typingIn(event.target)) return;
      event.preventDefault();
      setOpen((on) => !on);
    };
    window.addEventListener(OPEN_EVENT, show);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_EVENT, show);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="home home-scrim" />
        <Dialog.Content className="home home-dialog home-keys" aria-describedby={undefined}>
          <Dialog.Title className="home-dialog-title">Keyboard shortcuts</Dialog.Title>
          <Dialog.Close className="home-icon-button home-dialog-close" aria-label="Close"><X aria-hidden /></Dialog.Close>
          <div className="home-keys-columns">
            <section>
              <h3>Getting around</h3>
              <dl>{FIND.map(([key, label]) => <div key={key}><dt>{label}</dt><dd><kbd className="home-kbd">{key}</kbd></dd></div>)}</dl>
            </section>
            <section>
              <h3>With the pointer on a picture</h3>
              <dl>{FRAME_KEYS.map(({ key, label }) => <div key={key}><dt>{label}</dt><dd><kbd className="home-kbd">{key}</kbd></dd></div>)}</dl>
            </section>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
