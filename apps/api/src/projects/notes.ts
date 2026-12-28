/**
 * Notes on a prompt (#106), for its owner only: every query goes through `ownPrompt`, and no
 * public route reads this table. Closed to API tokens (not in `TOKEN_ROUTES`).
 */
import {
  errorBody,
  MAX_NOTES,
  noteCreateSchema,
  notePatchSchema,
  type PromptNote,
} from "@prompt-hub/core";
import { and, desc, eq, promptNote, promptVersion, sql } from "@prompt-hub/db";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../app-env";
import { requireUser } from "../auth/middleware";
import { parseJson } from "../security/validate";
import { notFound, ownPrompt } from "./routes";

const columns = {
  id: promptNote.id,
  text: promptNote.text,
  version: promptVersion.number,
  createdAt: promptNote.createdAt,
  updatedAt: promptNote.updatedAt,
};

/** The notes of a prompt, newest first. */
async function notesOf(c: Context<AppEnv>, promptId: string): Promise<PromptNote[]> {
  const rows = await c
    .get("db")
    .select(columns)
    .from(promptNote)
    .leftJoin(promptVersion, eq(promptVersion.id, promptNote.versionId))
    .where(eq(promptNote.promptId, promptId))
    .orderBy(desc(promptNote.createdAt), desc(promptNote.id));
  return rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

/** The note named by `?id=`, as a condition that also ties it to the prompt in the URL. */
function thisNote(c: Context<AppEnv>, promptId: string) {
  const id = z.uuid().safeParse(c.req.query("id"));
  return id.success
    ? and(eq(promptNote.id, id.data), eq(promptNote.promptId, promptId))
    : undefined;
}

export const noteRoutes = new Hono<AppEnv>()
  .use("*", requireUser)
  .get("/:handle/:project/notes/*", async (c) => {
    const found = await ownPrompt(c, "/notes");
    if (!found) return notFound(c);
    return c.json({ notes: await notesOf(c, found.item.row.id) });
  })
  .post("/:handle/:project/notes/*", async (c) => {
    const found = await ownPrompt(c, "/notes");
    if (!found) return notFound(c);
    const input = await parseJson(c, noteCreateSchema, "checkNote");
    const db = c.get("db");
    const promptId = found.item.row.id;
    let versionId: string | null = null;
    if (input.version !== null) {
      const [version] = await db
        .select({ id: promptVersion.id })
        .from(promptVersion)
        .where(and(eq(promptVersion.promptId, promptId), eq(promptVersion.number, input.version)));
      if (!version) return notFound(c);
      versionId = version.id;
    }
    const [count] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(promptNote)
      .where(eq(promptNote.promptId, promptId));
    if ((count?.n ?? 0) >= MAX_NOTES) return c.json(errorBody("tooManyNotes"), 409);
    await db.insert(promptNote).values({ promptId, versionId, text: input.text });
    return c.json({ notes: await notesOf(c, promptId) }, 201);
  })
  .patch("/:handle/:project/notes/*", async (c) => {
    const found = await ownPrompt(c, "/notes");
    const where = found && thisNote(c, found.item.row.id);
    if (!found || !where) return notFound(c);
    const { text } = await parseJson(c, notePatchSchema, "checkNote");
    const [row] = await c
      .get("db")
      .update(promptNote)
      .set({ text, updatedAt: new Date() })
      .where(where)
      .returning({ id: promptNote.id });
    if (!row) return notFound(c);
    return c.json({ notes: await notesOf(c, found.item.row.id) });
  })
  .delete("/:handle/:project/notes/*", async (c) => {
    const found = await ownPrompt(c, "/notes");
    const where = found && thisNote(c, found.item.row.id);
    if (!found || !where) return notFound(c);
    const [row] = await c
      .get("db")
      .delete(promptNote)
      .where(where)
      .returning({ id: promptNote.id });
    if (!row) return notFound(c);
    return c.body(null, 204);
  });
