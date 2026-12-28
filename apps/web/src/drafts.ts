/**
 * Unsaved edits of a prompt, kept in this browser (#103): they survive a closed tab, a crash and
 * the reload for a new app version. One draft per prompt; cleared when saved or discarded, and
 * all of them on sign-out, so that a shared computer keeps no private text.
 */
import type { PromptSection, VariableDef } from "@prompt-hub/core";

const PREFIX = "ph:draft:";

export interface Draft {
  title: string;
  slug: string;
  body: string;
  /** Missing in drafts from before sections existed (#99). */
  sections?: PromptSection[] | null;
  variables: VariableDef[];
  /** `updatedAt` of the prompt the edit started from: tells whether it has changed since. */
  base: string;
  savedAt: string;
}

/** Storage can be full, blocked or edited by hand: then there is simply no draft. */
function attempt<T>(action: () => T): T | null {
  try {
    return action();
  } catch {
    return null;
  }
}

const isDraft = (value: unknown): value is Draft => {
  const d = value as Partial<Record<keyof Draft, unknown>> | null;
  return (
    typeof d === "object" &&
    d !== null &&
    [d.title, d.slug, d.body, d.base, d.savedAt].every((v) => typeof v === "string") &&
    Array.isArray(d.variables) &&
    (d.sections === undefined || d.sections === null || Array.isArray(d.sections))
  );
};

export function readDraft(key: string): Draft | null {
  return attempt(() => {
    const value: unknown = JSON.parse(localStorage.getItem(PREFIX + key) ?? "null");
    return isDraft(value) ? value : null;
  });
}

export function writeDraft(key: string, draft: Omit<Draft, "savedAt">): void {
  attempt(() => {
    const value: Draft = { ...draft, savedAt: new Date().toISOString() };
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  });
}

export function clearDraft(key: string): void {
  attempt(() => {
    localStorage.removeItem(PREFIX + key);
  });
}

export function clearAllDrafts(): void {
  attempt(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(PREFIX)) localStorage.removeItem(key);
    }
  });
}
