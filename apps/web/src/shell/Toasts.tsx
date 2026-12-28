/**
 * Short confirmations after an action (#90): "Saved", "Moved to …" with an optional Undo. The
 * list lives outside React, so a page can report success and navigate away in the same step.
 */
import { CheckIcon, XIcon } from "@primer/octicons-react";
import { Button, IconButton } from "@primer/react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useI18n } from "../i18n";

interface Toast {
  id: number;
  text: string;
  undo?: (() => Promise<void>) | undefined;
}

let toasts: readonly Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function set(next: readonly Toast[]) {
  toasts = next;
  for (const listener of listeners) listener();
}

/** Shows a confirmation; the newest three stay visible. */
export function showToast(text: string, undo?: () => Promise<void>): void {
  set([...toasts, { id: nextId++, text, undo }].slice(-3));
}

const dismiss = (id: number) => {
  set(toasts.filter((t) => t.id !== id));
};

export function Toaster() {
  const shown = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => toasts,
  );
  return (
    // Always in the page: a live region announces only what is added to it.
    <div className="ph-toasts" role="status">
      {shown.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}

function ToastItem({ toast }: { toast: Toast }) {
  const { t } = useI18n();
  // Hovering or focusing keeps it open; with Undo there is more time to decide.
  const [held, setHeld] = useState(false);
  const [failed, setFailed] = useState(false);
  const { id, undo } = toast;

  useEffect(() => {
    if (held) return;
    const timer = window.setTimeout(
      () => {
        dismiss(id);
      },
      undo ? 10_000 : 5000,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [held, id, undo]);

  return (
    <div
      className="ph-toast"
      onMouseEnter={() => {
        setHeld(true);
      }}
      onMouseLeave={() => {
        setHeld(false);
      }}
      onFocus={() => {
        setHeld(true);
      }}
      onBlur={() => {
        setHeld(false);
      }}
    >
      <CheckIcon />
      <span>{failed ? t("toast.undoFailed") : toast.text}</span>
      {undo && !failed && (
        <Button
          size="small"
          onClick={() => {
            undo().then(
              () => {
                dismiss(id);
              },
              () => {
                setFailed(true);
              },
            );
          }}
        >
          {t("toast.undo")}
        </Button>
      )}
      <IconButton
        size="small"
        variant="invisible"
        icon={XIcon}
        aria-label={t("toast.dismiss")}
        onClick={() => {
          dismiss(id);
        }}
      />
    </div>
  );
}
