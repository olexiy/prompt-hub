/**
 * Keyboard shortcuts (feature 70, #105). A page marks its button or field with
 * `aria-keyshortcuts`, which also tells screen readers; the one listener here finds the marked
 * element and presses it. So a shortcut can do exactly what is on the screen and nothing else.
 */
import { Checkbox, Dialog, FormControl } from "@primer/react";
import { Fragment, useEffect, useRef, useState } from "react";
import { useI18n, type MessageKey } from "../i18n";
import { navigate } from "../router";

const HELP_EVENT = "ph:shortcuts";
const OFF_KEY = "ph:shortcuts-off";

const SHORTCUTS: readonly { keys: string[]; does: MessageKey }[] = [
  { keys: ["/"], does: "keys.search" },
  { keys: ["c"], does: "keys.copy" },
  { keys: ["e"], does: "keys.edit" },
  { keys: ["h"], does: "keys.history" },
  { keys: ["n"], does: "keys.new" },
  { keys: ["b"], does: "keys.tree" },
  { keys: ["g", "p"], does: "keys.projects" },
  { keys: ["?"], does: "keys.help" },
];

export function openShortcutHelp(): void {
  window.dispatchEvent(new Event(HELP_EVENT));
}

function isOff(): boolean {
  try {
    return localStorage.getItem(OFF_KEY) === "1";
  } catch {
    return false;
  }
}

function setOff(off: boolean): void {
  try {
    if (off) localStorage.setItem(OFF_KEY, "1");
    else localStorage.removeItem(OFF_KEY);
  } catch {
    // Without storage the choice cannot be kept.
  }
}

/** The key as on a Latin layout: "с" on a Russian keyboard is the C key. */
function latinKey(e: KeyboardEvent): string {
  if (/^[\x20-\x7e]$/.test(e.key)) return e.key;
  return /^Key([A-Z])$/.exec(e.code)?.[1]?.toLowerCase() ?? "";
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.closest("input, textarea, select") !== null);

const dialogOpen = () =>
  document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null;

export function Shortcuts() {
  const { t } = useI18n();
  const [help, setHelp] = useState(false);
  const [off, setOffState] = useState(isOff);
  /** When `g` was pressed, waiting for its second key. */
  const prefixAt = useRef(0);

  useEffect(() => {
    const show = () => {
      setHelp(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (off || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTyping(e.target) || dialogOpen()) return;
      const key = latinKey(e);
      const afterG = Date.now() - prefixAt.current < 1000;
      prefixAt.current = key === "g" ? Date.now() : 0;
      if (afterG && key === "p") navigate("/");
      else if (key === "?") show();
      else if (/^[a-z/]$/.test(key)) {
        const target = document.querySelector<HTMLElement>(`[aria-keyshortcuts="${key}"]`);
        if (!target) return;
        if (target instanceof HTMLInputElement) target.focus();
        else target.click();
      } else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    window.addEventListener(HELP_EVENT, show);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener(HELP_EVENT, show);
    };
  }, [off]);

  if (!help) return null;
  return (
    <Dialog
      title={t("keys.title")}
      onClose={() => {
        setHelp(false);
      }}
    >
      <dl className="ph-keys">
        {SHORTCUTS.map(({ keys, does }) => (
          <div key={does}>
            <dt>
              {keys.map((k, i) => (
                <Fragment key={k}>
                  {i > 0 && " "}
                  <kbd className="ph-kbd">{k}</kbd>
                </Fragment>
              ))}
            </dt>
            <dd>{t(does)}</dd>
          </div>
        ))}
      </dl>
      {/* Single-key shortcuts must be possible to turn off (WCAG 2.1.4): speech input types them. */}
      <FormControl>
        <Checkbox
          checked={!off}
          onChange={(e) => {
            setOff(!e.target.checked);
            setOffState(!e.target.checked);
          }}
        />
        <FormControl.Label>{t("keys.on")}</FormControl.Label>
        <FormControl.Caption>{t("keys.onHint")}</FormControl.Caption>
      </FormControl>
    </Dialog>
  );
}
