"use client";

import { useState, type ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import { Check, Copy, Ellipsis, ExternalLink, FolderPlus, Pencil, Trash2 } from "lucide-react";
import { AskDialog } from "./ask-dialog";
import type { HomeCollection, HomeCollectionAction, HomeModel } from "./types";

/**
 * Everything that can be done to a world, collection or folder, in one menu:
 * the same menu on a cover, a side row and an open world's header.
 */
export function CollectionMenu({ model, collection, className, children, align = "end" }: {
  model: HomeModel;
  collection: HomeCollection;
  className?: string;
  /** The button's inside; three dots when unset. */
  children?: ReactNode;
  align?: "start" | "end";
}) {
  const [ask, setAsk] = useState<"rename" | "folder" | "delete" | null>(null);
  const [asked, setAsked] = useState<HomeCollectionAction | null>(null);
  const isRoot = !collection.parentId;
  const actions = model.actionsFor(collection);
  const { createFolder, rename, remove } = model;
  return (
    <>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <button type="button" className={`home-icon-button ${className ?? ""}`} aria-label={`More for ${collection.name}`}>
            {children ?? <Ellipsis aria-hidden />}
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="home home-menu" align={align} sideOffset={6} collisionPadding={12}>
            <DropdownMenu.Item className="home-menu-item" onSelect={() => window.open(collection.href, "_blank", "noopener")}>
              <ExternalLink aria-hidden />Open in a new tab
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className="home-menu-item"
              onSelect={() => void navigator.clipboard?.writeText(new URL(collection.href, window.location.origin).toString())}
            >
              <Copy aria-hidden />Copy link
            </DropdownMenu.Item>
            {isRoot && createFolder ? (
              <DropdownMenu.Item className="home-menu-item" onSelect={() => setAsk("folder")}>
                <FolderPlus aria-hidden />New folder inside
              </DropdownMenu.Item>
            ) : null}
            {rename ? (
              <DropdownMenu.Item className="home-menu-item" onSelect={() => setAsk("rename")}>
                <Pencil aria-hidden />Rename
              </DropdownMenu.Item>
            ) : null}
            {actions.length > 0 ? <DropdownMenu.Separator className="home-menu-line" /> : null}
            {actions.map((action) => {
              const { key, label, hint, icon: Icon, checked, disabled, danger, confirm } = action;
              const onSelect = () => { if (confirm) setAsked(action); else action.onSelect?.(); };
              return checked === undefined ? (
                <DropdownMenu.Item key={key} className="home-menu-item" title={hint} disabled={disabled} data-danger={danger || undefined} onSelect={onSelect}>
                  <Icon aria-hidden />{label}
                </DropdownMenu.Item>
              ) : (
                <DropdownMenu.CheckboxItem key={key} className="home-menu-item" title={hint} disabled={disabled} checked={checked} onCheckedChange={onSelect}>
                  <Icon aria-hidden />{label}
                  <DropdownMenu.ItemIndicator className="home-menu-tick"><Check aria-hidden /></DropdownMenu.ItemIndicator>
                </DropdownMenu.CheckboxItem>
              );
            })}
            {remove ? (
              <>
                <DropdownMenu.Separator className="home-menu-line" />
                <DropdownMenu.Item className="home-menu-item" data-danger onSelect={() => setAsk("delete")}>
                  <Trash2 aria-hidden />Delete…
                </DropdownMenu.Item>
              </>
            ) : null}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {ask === "rename" && rename ? (
        <AskDialog title={`Rename ${collection.name}`} field="Name" initial={collection.name} confirm="Rename" onClose={() => setAsk(null)}
          onConfirm={(name) => rename(collection.id, name)} />
      ) : null}
      {ask === "folder" && createFolder ? (
        <AskDialog title={`New folder in ${collection.name}`} field="Name" confirm="Create" onClose={() => setAsk(null)}
          onConfirm={async (name) => { if (!(await createFolder(collection.id, name))) throw new Error("The folder could not be created."); }} />
      ) : null}
      {asked?.confirm ? (
        <AskDialog title={asked.confirm.title} body={asked.confirm.body} confirm={asked.confirm.button} onClose={() => setAsked(null)} onConfirm={() => asked.onSelect?.()} />
      ) : null}
      {ask === "delete" && remove ? (
        <AskDialog
          danger
          title={`Delete ${collection.name}?`}
          body={collection.childCount > 0
            ? `Its pieces stay in the gallery. Its ${collection.childCount} folders move to the top level.`
            : "Its pieces stay in the gallery."}
          confirm="Delete"
          onClose={() => setAsk(null)}
          onConfirm={() => remove(collection.id)}
        />
      ) : null}
    </>
  );
}
