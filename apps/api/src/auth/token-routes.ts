/**
 * /api/tokens — the signed-in user's own API tokens (#84): list, create, revoke. Reached with the
 * session cookie only; a token cannot manage tokens (it is not in `TOKEN_ROUTES`).
 */
import {
  errorBody,
  MAX_TOKENS,
  tokenCreateSchema,
  type TokenCreated,
  type TokenScope,
  type TokenSummary,
} from "@prompt-hub/core";
import { and, apiToken, desc, eq, project, sql } from "@prompt-hub/db";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../app-env";
import { log } from "../security/log";
import { clientIp, rateLimit } from "../security/rate-limit";
import { parseJson } from "../security/validate";
import { readSession } from "./cookies";
import { verifyAccessToken } from "./jwt";
import { requireUser } from "./middleware";
import { AuthError, signInWithPassword, signOut } from "./supabase";
import { hashToken, newToken } from "./tokens";

/** Everything but the hash, which never leaves the database. */
const columns = {
  id: apiToken.id,
  name: apiToken.name,
  scopes: apiToken.scopes,
  createdAt: apiToken.createdAt,
  expiresAt: apiToken.expiresAt,
  lastUsedAt: apiToken.lastUsedAt,
};

type Row = {
  id: string;
  name: string;
  scopes: string[];
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt: Date | null;
};

const toSummary = (row: Row, limitedTo: TokenSummary["project"]): TokenSummary => ({
  id: row.id,
  name: row.name,
  scopes: row.scopes as TokenScope[],
  project: limitedTo,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
});

export const tokenRoutes = new Hono<AppEnv>()
  .use("*", requireUser)
  .get("/", async (c) => {
    const rows = await c
      .get("db")
      .select({ ...columns, projectSlug: project.slug, projectName: project.name })
      .from(apiToken)
      .leftJoin(project, eq(project.id, apiToken.projectId))
      .where(eq(apiToken.ownerId, c.get("user").id))
      .orderBy(desc(apiToken.createdAt));
    const tokens = rows.map(({ projectSlug, projectName, ...row }) =>
      toSummary(
        row,
        projectSlug !== null && projectName !== null
          ? { slug: projectSlug, name: projectName }
          : null,
      ),
    );
    return c.json({ tokens });
  })
  .post("/", rateLimit("AUTH_LIMITER", "pat-create"), async (c) => {
    const input = await parseJson(c, tokenCreateSchema, "checkToken");
    const db = c.get("db");
    const user = c.get("user");

    const claims = await verifyAccessToken(readSession(c).access, c.env.SUPABASE_URL);
    if (!claims) return c.json(errorBody("unauthorized"), 401);
    try {
      const check = await signInWithPassword(c.env, claims.email, input.password);
      // The check opened a second session that nobody needs.
      await signOut(c.env, check.accessToken);
    } catch (err) {
      if (!(err instanceof AuthError) || err.status !== 401) throw err;
      log.warn("pat_create_refused", { user: user.id, ip: clientIp(c.req) });
      return c.json(errorBody("wrongPassword"), 403);
    }

    let limitedTo: { id: string; slug: string; name: string } | null = null;
    if (input.project !== null) {
      const [row] = await db
        .select({ id: project.id, slug: project.slug, name: project.name })
        .from(project)
        .where(and(eq(project.ownerId, user.id), eq(project.slug, input.project)));
      if (!row) return c.json(errorBody("notFound"), 404);
      limitedTo = row;
    }

    const [count] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(apiToken)
      .where(eq(apiToken.ownerId, user.id));
    if ((count?.n ?? 0) >= MAX_TOKENS) return c.json(errorBody("tooManyTokens"), 409);

    const token = newToken();
    const [row] = await db
      .insert(apiToken)
      .values({
        ownerId: user.id,
        projectId: limitedTo?.id ?? null,
        name: input.name,
        tokenHash: await hashToken(token),
        scopes: input.scopes,
        expiresAt: new Date(Date.now() + input.days * 86_400_000),
      })
      .returning(columns);
    if (!row) throw new Error("Token was not stored");
    log.info("pat_created", { pat: row.id, user: user.id, scopes: input.scopes });
    const summary = toSummary(row, limitedTo && { slug: limitedTo.slug, name: limitedTo.name });
    return c.json({ ...summary, token } satisfies TokenCreated, 201);
  })
  .delete("/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json(errorBody("notFound"), 404);
    const user = c.get("user");
    const [gone] = await c
      .get("db")
      .delete(apiToken)
      .where(and(eq(apiToken.id, id.data), eq(apiToken.ownerId, user.id)))
      .returning({ id: apiToken.id });
    if (!gone) return c.json(errorBody("notFound"), 404);
    log.info("pat_revoked", { pat: gone.id, user: user.id });
    return c.json({ ok: true });
  });
