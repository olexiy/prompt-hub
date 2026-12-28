/**
 * /api/prompts — the signed-in user's own prompts across all active projects (#104): favourites,
 * or the first few by last edit, last copy or title.
 */
import { PROMPT_SORTS, type PromptRef } from "@prompt-hub/core";
import { sql } from "@prompt-hub/db";
import { Hono } from "hono";
import type { AppEnv } from "../app-env";
import { requireUser } from "../auth/middleware";

const FAVOURITES = 100;
const RECENT = 10;

// A type alias, not an interface: `db.execute` wants a Record-compatible row type.
type Row = {
  project: string;
  project_name: string;
  folder: string[] | null;
  slug: string;
  title: string;
};

export const promptRoutes = new Hono<AppEnv>().use("*", requireUser).get("/", async (c) => {
  const favourites = c.req.query("favourite") === "1";
  const sort = PROMPT_SORTS.find((s) => s === c.req.query("sort")) ?? "edited";
  const userId = c.get("user").id;
  const order = {
    edited: sql`p."updated_at" desc`,
    copied: sql`u."copied_at" desc`,
    title: sql`lower(p."title"), p."id"`,
  }[sort];
  const only = favourites
    ? sql`u."favourite_at" is not null`
    : sort === "copied"
      ? sql`u."copied_at" is not null`
      : sql`true`;
  const rows = await c.get("db").execute<Row>(sql`
    with recursive fp(id, path) as (
      select f."id", array[f."slug"]::text[] from "folder" f
        join "project" pr on pr."id" = f."project_id"
        where pr."owner_id" = ${userId} and f."parent_id" is null
      union all
      select f."id", fp.path || f."slug" from "folder" f join fp on f."parent_id" = fp.id
    )
    select pr."slug" as project, pr."name" as project_name, to_jsonb(fp.path) as folder,
      p."slug", p."title"
    from "prompt" p
      join "project" pr on pr."id" = p."project_id"
      left join fp on fp.id = p."folder_id"
      left join "prompt_use" u on u."prompt_id" = p."id" and u."user_id" = ${userId}
    where pr."owner_id" = ${userId} and pr."archived_at" is null and ${only}
    order by ${order}
    limit ${favourites ? FAVOURITES : RECENT}
  `);
  const prompts: PromptRef[] = rows.map((r) => ({
    project: r.project,
    projectName: r.project_name,
    folder: r.folder ?? [],
    slug: r.slug,
    title: r.title,
  }));
  return c.json({ prompts });
});
