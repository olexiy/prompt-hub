/**
 * Value sets of a prompt (#101), for its owner only: every query goes through `ownPrompt`.
 * Closed to API tokens (not in `TOKEN_ROUTES`).
 */
import {
  errorBody,
  MAX_VALUE_SETS,
  valueSetCreateSchema,
  valueSetPatchSchema,
  type ValueSet,
} from "@prompt-hub/core";
import { and, eq, promptValueSet, sql } from "@prompt-hub/db";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../app-env";
import { requireUser } from "../auth/middleware";
import { parseJson } from "../security/validate";
import { isUniqueViolation, notFound, ownPrompt } from "./routes";

/** The sets of a prompt by name. */
const setsOf = (c: Context<AppEnv>, promptId: string): Promise<ValueSet[]> =>
  c
    .get("db")
    .select({ id: promptValueSet.id, name: promptValueSet.name, values: promptValueSet.values })
    .from(promptValueSet)
    .where(eq(promptValueSet.promptId, promptId))
    .orderBy(sql`lower(${promptValueSet.name})`, promptValueSet.id);

/** The set named by `?id=`, as a condition that also ties it to the prompt in the URL. */
function thisSet(c: Context<AppEnv>, promptId: string) {
  const id = z.uuid().safeParse(c.req.query("id"));
  return id.success
    ? and(eq(promptValueSet.id, id.data), eq(promptValueSet.promptId, promptId))
    : undefined;
}

export const valueSetRoutes = new Hono<AppEnv>()
  .use("*", requireUser)
  .get("/:handle/:project/values/*", async (c) => {
    const found = await ownPrompt(c, "/values");
    return found ? c.json({ sets: await setsOf(c, found.item.row.id) }) : notFound(c);
  })
  .post("/:handle/:project/values/*", async (c) => {
    const found = await ownPrompt(c, "/values");
    if (!found) return notFound(c);
    const input = await parseJson(c, valueSetCreateSchema, "checkValueSet");
    const db = c.get("db");
    const promptId = found.item.row.id;
    const [count] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(promptValueSet)
      .where(eq(promptValueSet.promptId, promptId));
    if ((count?.n ?? 0) >= MAX_VALUE_SETS) return c.json(errorBody("tooManyValueSets"), 409);
    try {
      await db.insert(promptValueSet).values({ promptId, ...input });
    } catch (err) {
      if (isUniqueViolation(err)) return c.json(errorBody("valueSetNameTaken"), 409);
      throw err;
    }
    return c.json({ sets: await setsOf(c, promptId) }, 201);
  })
  .patch("/:handle/:project/values/*", async (c) => {
    const found = await ownPrompt(c, "/values");
    const where = found && thisSet(c, found.item.row.id);
    if (!found || !where) return notFound(c);
    const { name } = await parseJson(c, valueSetPatchSchema, "checkValueSet");
    try {
      const [row] = await c
        .get("db")
        .update(promptValueSet)
        .set({ name })
        .where(where)
        .returning({ id: promptValueSet.id });
      if (!row) return notFound(c);
    } catch (err) {
      if (isUniqueViolation(err)) return c.json(errorBody("valueSetNameTaken"), 409);
      throw err;
    }
    return c.json({ sets: await setsOf(c, found.item.row.id) });
  })
  .delete("/:handle/:project/values/*", async (c) => {
    const found = await ownPrompt(c, "/values");
    const where = found && thisSet(c, found.item.row.id);
    if (!found || !where) return notFound(c);
    const [row] = await c
      .get("db")
      .delete(promptValueSet)
      .where(where)
      .returning({ id: promptValueSet.id });
    return row ? c.body(null, 204) : notFound(c);
  });
