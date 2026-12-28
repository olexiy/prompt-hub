/**
 * /api/templates: the signed-in user's own prompt templates (#100). The built-in ones live in
 * `packages/core`. Every query is limited to the owner; closed to API tokens.
 */
import { errorBody, MAX_TEMPLATES, syncDefinitions, templateCreateSchema } from "@prompt-hub/core";
import { and, eq, promptTemplate, sql } from "@prompt-hub/db";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../app-env";
import { requireUser } from "../auth/middleware";
import { parseJson } from "../security/validate";
import { cleanDefs, isUniqueViolation, notFound } from "./routes";

/** The template `/:id` names, as a condition that also ties it to the signed-in user. */
function ownTemplate(c: Context<AppEnv>) {
  const id = z.uuid().safeParse(c.req.param("id"));
  return id.success
    ? and(eq(promptTemplate.id, id.data), eq(promptTemplate.ownerId, c.get("user").id))
    : undefined;
}

export const templateRoutes = new Hono<AppEnv>()
  .use("*", requireUser)
  .get("/", async (c) => {
    const templates = await c
      .get("db")
      .select({ id: promptTemplate.id, name: promptTemplate.name })
      .from(promptTemplate)
      .where(eq(promptTemplate.ownerId, c.get("user").id))
      .orderBy(sql`lower(${promptTemplate.name})`, promptTemplate.id);
    return c.json({ templates });
  })
  .get("/:id", async (c) => {
    const where = ownTemplate(c);
    if (!where) return notFound(c);
    const [row] = await c
      .get("db")
      .select({
        body: promptTemplate.body,
        sections: promptTemplate.sections,
        variables: promptTemplate.variables,
        tags: promptTemplate.tags,
        meta: promptTemplate.meta,
      })
      .from(promptTemplate)
      .where(where);
    return row ? c.json(row) : notFound(c);
  })
  .post("/", async (c) => {
    const input = await parseJson(c, templateCreateSchema, "checkTemplate");
    const db = c.get("db");
    const ownerId = c.get("user").id;
    const [count] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(promptTemplate)
      .where(eq(promptTemplate.ownerId, ownerId));
    if ((count?.n ?? 0) >= MAX_TEMPLATES) return c.json(errorBody("tooManyTemplates"), 409);
    try {
      const [row] = await db
        .insert(promptTemplate)
        .values({
          ...input,
          ownerId,
          variables: cleanDefs(syncDefinitions(input.body, input.variables)),
        })
        .returning({ id: promptTemplate.id, name: promptTemplate.name });
      return c.json(row, 201);
    } catch (err) {
      if (isUniqueViolation(err)) return c.json(errorBody("templateNameTaken"), 409);
      throw err;
    }
  })
  .delete("/:id", async (c) => {
    const where = ownTemplate(c);
    if (!where) return notFound(c);
    const [row] = await c
      .get("db")
      .delete(promptTemplate)
      .where(where)
      .returning({ id: promptTemplate.id });
    return row ? c.body(null, 204) : notFound(c);
  });
