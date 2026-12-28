/**
 * Personal API tokens (#84): `Authorization: Bearer phub_…` instead of the session cookie, for
 * scripts and agents.
 *
 * Default deny: `TOKEN_ROUTES` is the complete list of what a token can do. A new API route is
 * closed to tokens until it is added here. Writing is add-only (new prompt, new version).
 */
import { errorBody, isApiToken, TOKEN_PREFIX, type TokenScope } from "@prompt-hub/core";
import { apiToken, appUser, createDb, eq, sql } from "@prompt-hub/db";
import type { Context, Next } from "hono";
import type { AppEnv } from "../app-env";
import { log } from "../security/log";
import { clientIp } from "../security/rate-limit";

const TOKEN_ROUTES: readonly { method: string; path: RegExp; scope: TokenScope }[] = [
  { method: "GET", path: /^\/api\/projects$/, scope: "read" },
  { method: "GET", path: /^\/api\/projects\/[^/]+\/[^/]+$/, scope: "read" },
  { method: "GET", path: /^\/api\/projects\/[^/]+\/[^/]+\/folders$/, scope: "read" },
  { method: "GET", path: /^\/api\/projects\/[^/]+\/[^/]+\/(path|versions)\/.+$/, scope: "read" },
  { method: "POST", path: /^\/api\/projects\/[^/]+\/[^/]+\/prompts$/, scope: "write:prompts" },
  { method: "POST", path: /^\/api\/projects\/[^/]+\/[^/]+\/versions\/.+$/, scope: "write:prompts" },
];

/** The scope a token needs for this request; undefined: no token may do it. */
export function tokenScope(method: string, path: string): TokenScope | undefined {
  return TOKEN_ROUTES.find((r) => r.method === method && r.path.test(path))?.scope;
}

/** SHA-256 in hex. No salt or slow hash needed: the input is 256 random bits, not a password. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const text = btoa(String.fromCharCode(...bytes));
  return TOKEN_PREFIX + text.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/**
 * Signs a request in by its `Authorization` header. The session cookie is never looked at here,
 * not even when the token is refused, so the header cannot be used to get around the same-origin
 * check. Wrong, revoked and expired tokens all get the same 401.
 */
export async function requireToken(c: Context<AppEnv>, header: string, next: Next) {
  const ip = clientIp(c.req);
  const token = /^Bearer +(\S+)$/i.exec(header)?.[1] ?? "";
  const { db } = createDb(c.env.HYPERDRIVE.connectionString);
  const [row] = isApiToken(token)
    ? await db
        .select({ token: apiToken, user: appUser })
        .from(apiToken)
        .innerJoin(appUser, eq(appUser.id, apiToken.ownerId))
        .where(eq(apiToken.tokenHash, await hashToken(token)))
    : [];
  if (!row || row.token.expiresAt.getTime() <= Date.now()) {
    // Only failures count here, so guessing is slowed down and working scripts are not.
    const { success } = await c.env.AUTH_LIMITER.limit({ key: `pat:${ip}` });
    log.warn("pat_refused", { reason: row ? "expired" : "unknown", ip, path: c.req.path });
    if (!success) {
      c.header("Retry-After", "60");
      return c.json(errorBody("tooManyRequests"), 429);
    }
    return c.json(errorBody("unauthorized"), 401);
  }

  const { id, scopes, projectId, lastUsedAt } = row.token;
  const fields = { pat: id, user: row.user.id, ip, method: c.req.method, path: c.req.path };
  const { success } = await c.env.WRITE_LIMITER.limit({ key: `pat:${id}` });
  if (!success) {
    log.warn("rate_limited", { limiter: "WRITE_LIMITER", scope: "pat", ...fields });
    c.header("Retry-After", "60");
    return c.json(errorBody("tooManyRequests"), 429);
  }
  const needed = tokenScope(c.req.method, c.req.path);
  if (!needed || !scopes.includes(needed)) {
    log.warn("pat_forbidden", fields);
    return c.json(errorBody("tokenNotAllowed"), 403);
  }

  log.info("pat_used", fields);
  // Once a minute is precise enough and saves a write per request.
  if (!lastUsedAt || Date.now() - lastUsedAt.getTime() > 60_000) {
    await db
      .update(apiToken)
      .set({ lastUsedAt: sql`now()` })
      .where(eq(apiToken.id, id));
  }
  c.set("db", db);
  c.set("user", row.user);
  c.set("tokenProject", projectId);
  await next();
}
