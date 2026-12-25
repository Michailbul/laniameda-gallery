"use client";

import { Images, SearchX } from "lucide-react";

/** Nothing to show: what that means and the one thing to do about it. */
export function HomeEmpty({ kind, search, onClear, onAdd }: { kind: "search" | "filters" | "folder" | "gallery"; search?: string; onClear?: () => void; onAdd?: () => void }) {
  const narrowed = kind === "search" || kind === "filters";
  const Icon = narrowed ? SearchX : Images;
  return (
    <div className="home-empty" role="status">
      <Icon aria-hidden />
      <p>{kind === "search" ? `Nothing found for “${search}”` : kind === "filters" ? "No piece matches these filters" : kind === "folder" ? "Nothing in here yet" : "Your gallery is empty"}</p>
      {narrowed && onClear ? <button type="button" className="home-button" onClick={onClear}>{kind === "search" ? "Clear the search" : "Clear the filters"}</button> : null}
      {!narrowed && onAdd ? <button type="button" className="home-button" onClick={onAdd}>Add pieces</button> : null}
    </div>
  );
}
