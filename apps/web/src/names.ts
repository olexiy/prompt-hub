/**
 * Display names of the projects, folders and prompts seen so far, by URL path (#91). The page
 * that loads an item reports them, and the breadcrumb shows them instead of the URL slugs.
 */
import { useSyncExternalStore } from "react";

let names: ReadonlyMap<string, string> = new Map();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** `crumbs[i]` is the name of the item `i` steps below `/{handle}`. */
export function learnNames(handle: string, slugs: string[], crumbs: string[]): void {
  const next = new Map(names);
  slugs.forEach((_, i) => {
    const name = crumbs[i];
    if (name) next.set(`/${[handle, ...slugs.slice(0, i + 1)].join("/")}`, name);
  });
  names = next;
  for (const listener of listeners) listener();
}

export const useNames = () => useSyncExternalStore(subscribe, () => names);
