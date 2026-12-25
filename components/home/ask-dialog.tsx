"use client";

import { useState, type FormEvent } from "react";
import { Dialog } from "radix-ui";

/** One small question: a name to type, or a yes to something that cannot be undone. */
export function AskDialog({ title, body, field, initial = "", confirm, danger = false, onConfirm, onClose }: {
  title: string;
  body?: string;
  /** Label of the text field; no field when unset. */
  field?: string;
  initial?: string;
  confirm: string;
  danger?: boolean;
  onConfirm: (value: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const ready = !field || value.trim().length > 0;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await onConfirm(value.trim());
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not work. Try again.");
      setBusy(false);
    }
  };
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="home home-scrim" />
        <Dialog.Content className="home home-dialog" aria-describedby={undefined}>
          <form onSubmit={submit}>
            <Dialog.Title className="home-dialog-title">{title}</Dialog.Title>
            {body ? <p className="home-dialog-body">{body}</p> : null}
            {field ? (
              <input className="home-input" aria-label={field} autoFocus value={value} maxLength={120}
                onFocus={(event) => event.target.select()} onChange={(event) => setValue(event.target.value)} />
            ) : null}
            {error ? <p className="home-dialog-error" role="alert">{error}</p> : null}
            <div className="home-dialog-actions">
              <button type="button" className="home-button" disabled={busy} onClick={onClose}>Cancel</button>
              <button type="submit" className="home-button" data-kind={danger ? "danger" : "primary"} disabled={!ready || busy}>{busy ? "Working…" : confirm}</button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
