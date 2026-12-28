/**
 * GitHub-like URLs of the web app: `/{handle}/{project}/{folder…}/{prompt}`.
 * Reserved words (`settings`, `auth`, …) are app routes; every other segment must be a valid slug,
 * so a malformed URL becomes "not found" instead of reaching the API.
 */
import { isValidSlug } from "./slug";

export type Route =
  | { name: "home" }
  | { name: "settings" }
  | { name: "search" }
  | { name: "resetCallback" }
  | { name: "user"; handle: string }
  | { name: "project"; handle: string; project: string }
  | { name: "item"; handle: string; project: string; path: string[] }
  | { name: "notFound" };

/** Deepest folder nesting plus the prompt itself; deeper URLs are not found. */
export const MAX_ITEM_DEPTH = 8;

export function parseRoute(pathname: string): Route {
  const segments = pathname.split("/").filter((s) => s !== "");
  if (segments.length === 0) return { name: "home" };
  if (segments.length === 1 && segments[0] === "settings") return { name: "settings" };
  // The query lives in `?q=` (#55); the route only names the page.
  if (segments.length === 1 && segments[0] === "search") return { name: "search" };
  if (segments.length === 2 && segments[0] === "auth" && segments[1] === "callback") {
    return { name: "resetCallback" };
  }
  if (!segments.every(isValidSlug)) return { name: "notFound" };

  const [handle, project, ...path] = segments as [string, ...string[]];
  if (project === undefined) return { name: "user", handle };
  if (path.length === 0) return { name: "project", handle, project };
  if (path.length > MAX_ITEM_DEPTH) return { name: "notFound" };
  return { name: "item", handle, project, path };
}

/** Path of a route, the inverse of `parseRoute` for links. */
export function routePath(route: Route): string {
  switch (route.name) {
    case "home":
      return "/";
    case "settings":
      return "/settings";
    case "search":
      return "/search";
    case "resetCallback":
      return "/auth/callback";
    case "user":
      return `/${route.handle}`;
    case "project":
      return `/${route.handle}/${route.project}`;
    case "item":
      return `/${[route.handle, route.project, ...route.path].join("/")}`;
    case "notFound":
      return "/";
  }
}

/**
 * Where to go after signing in (`?next=`, #91): a page of this app, or "/" for anything else.
 * The value comes from the URL, so it must not be able to lead to another site.
 */
export function safeNext(next: string): string {
  // "//host" and "/\\host" are other sites to a browser.
  if (!/^\/(?![/\\])/.test(next)) return "/";
  let url: URL;
  try {
    url = new URL(next, "https://app.invalid");
  } catch {
    return "/";
  }
  const { name } = parseRoute(url.pathname);
  if (url.origin !== "https://app.invalid" || name === "notFound" || name === "resetCallback") {
    return "/";
  }
  return url.pathname + url.search;
}

/** The sign-in page, returning to `path` afterwards. */
export const signInPath = (path: string): string =>
  path === "/" ? "/" : `/?next=${encodeURIComponent(path)}`;
