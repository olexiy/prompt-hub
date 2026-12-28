/**
 * /api/projects/* — projects, folders and prompts of the signed-in user (#40, folders #48).
 *
 * Items are addressed by path like the web URLs: `/:handle/:project/path/<folder…>/<prompt>`.
 * A folder and a prompt never share a slug in the same parent, so a path is unambiguous.
 *
 * Authorisation: every query is scoped by the signed-in owner. A `:handle` that is not the
 * signed-in user's, or a project/item they do not own, answers 404 — the same as "does not
 * exist", so nothing leaks. Public reads by other users come with #53.
 *
 * Public reads (#53): `publicProjectRoutes` serve PUBLIC, non-archived projects to anyone,
 * signed in or not, through the same path resolution but with `toPublic*` redaction: the live
 * version only, no history, version numbers or the private `note` meta field.
 *
 * Lifecycle (#51): project settings (rename, new slug, description, archive), final project
 * delete (cascades), prompt duplicate. A changed slug is not redirected: old URLs answer 404.
 */
import {
  type Access,
  errorBody,
  folderCreateSchema,
  type FolderListing,
  isValidSlug,
  itemPatchSchema,
  MAX_ITEM_DEPTH,
  projectCreateSchema,
  projectPatchSchema,
  type ProjectSummary,
  type ProjectTree,
  promptCopySchema,
  promptCreateSchema,
  promptMarkSchema,
  restoredMessage,
  type FolderContents,
  type ProjectItem,
  type PromptDetail,
  type PromptSection,
  cleanDefinition,
  syncDefinitions,
  type VariableDef,
  versionContentSchema,
  versionCreateSchema,
  versionLabelsSchema,
  type VersionDetail,
  type VersionSummary,
  type Visibility,
} from "@prompt-hub/core";
import {
  and,
  asc,
  desc,
  eq,
  appUser,
  createDb,
  folder,
  inArray,
  isNotNull,
  isNull,
  ne,
  project,
  prompt,
  projectTag,
  promptTag,
  promptUse,
  promptVersion,
  sql,
  tag,
  type Db,
} from "@prompt-hub/db";
import type { Context } from "hono";
import { Hono } from "hono";
import type { AppEnv } from "../app-env";
import { requireUser } from "../auth/middleware";
import { rateLimit } from "../security/rate-limit";
import { parseJson } from "../security/validate";

/** True for a Postgres unique violation anywhere in the error's cause chain (drizzle wraps it). */
export function isUniqueViolation(err: unknown): boolean {
  for (let e = err; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === "23505") return true;
  }
  return false;
}

export const notFound = (c: Context<AppEnv>) => c.json(errorBody("notFound"), 404);
const nameTaken = (c: Context<AppEnv>) => c.json(errorBody("itemSlugTaken"), 409);

/** Variable definitions as we store and return them. */
export const cleanDefs = (defs: readonly VariableDef[]) => defs.map(cleanDefinition);

// Written with explicit table names: inside a subquery drizzle's column refs are unqualified, so
// "id" would resolve to prompt.id instead of the outer project.id.
const promptCount = sql<number>`(select count(*)::int from "prompt" where "prompt"."project_id" = "project"."id")`;

// Tag names of a project / prompt as a sorted JSON array (explicit names, as above).
const projectTags = sql<
  string[]
>`(select coalesce(jsonb_agg("tag"."name" order by "tag"."name"), '[]'::jsonb) from "project_tag" join "tag" on "tag"."id" = "project_tag"."tag_id" where "project_tag"."project_id" = "project"."id")`;
const promptTags = sql<
  string[]
>`(select coalesce(jsonb_agg("tag"."name" order by "tag"."name"), '[]'::jsonb) from "prompt_tag" join "tag" on "tag"."id" = "prompt_tag"."tag_id" where "prompt_tag"."prompt_id" = "prompt"."id")`;

/** Project summary columns; shared with the search route. */
export const summaryColumns = {
  id: project.id,
  slug: project.slug,
  name: project.name,
  description: project.description,
  visibility: project.visibility,
  archivedAt: project.archivedAt,
  tags: projectTags,
  promptCount,
  updatedAt: project.updatedAt,
};

type ProjectRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  visibility: string;
  archivedAt: Date | null;
  tags: string[];
  promptCount: number;
  updatedAt: Date;
};

export function toSummary(row: Omit<ProjectRow, "id">): ProjectSummary {
  return {
    slug: row.slug,
    name: row.name,
    description: row.description,
    visibility: row.visibility as Visibility,
    archived: row.archivedAt !== null,
    tags: row.tags,
    promptCount: row.promptCount,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Keeps a request by an API token inside the project the token is limited to (#84). */
const withinToken = (c: Context<AppEnv>) => {
  const only = c.get("tokenProject");
  return only ? eq(project.id, only) : undefined;
};

/** The signed-in user's project named in the URL, or null (wrong handle, missing, not theirs). */
export async function ownProject(c: Context<AppEnv>): Promise<ProjectRow | null> {
  const user = c.get("user");
  if (c.req.param("handle") !== user.handle) return null;
  const [row] = await c
    .get("db")
    .select(summaryColumns)
    .from(project)
    .where(
      and(
        eq(project.ownerId, user.id),
        eq(project.slug, c.req.param("project") ?? ""),
        withinToken(c),
      ),
    );
  return row ?? null;
}

/**
 * Segments after `/<marker>/` (`path` or `versions`) behind the project slug; null when a segment
 * is not a slug or the path is too deep.
 */
function pathSegments(c: Context<AppEnv>, marker = "/path"): string[] | null {
  const projectAt = c.req.path.indexOf(`/${c.req.param("project") ?? ""}/`);
  if (projectAt < 0) return null;
  // Behind the project slug, which may itself be a word like "notes".
  const start = c.req.path.indexOf(`${marker}/`, projectAt + 1);
  if (start < 0) return null;
  const raw = c.req.path.slice(start + marker.length);
  const segments = raw.split("/").filter((s) => s !== "");
  if (segments.length > MAX_ITEM_DEPTH || !segments.every(isValidSlug)) return null;
  return segments;
}

const parentIs = (parentId: string | null) =>
  parentId === null ? isNull(folder.parentId) : eq(folder.parentId, parentId);
const inFolder = (folderId: string | null) =>
  folderId === null ? isNull(prompt.folderId) : eq(prompt.folderId, folderId);

/** Folder id for a folder path (null = project root), or undefined when it does not exist. */
async function findFolder(
  db: Db,
  projectId: string,
  path: readonly string[],
): Promise<{ id: string | null; name: string | null; names: string[] } | undefined> {
  let current: { id: string | null; name: string | null } = { id: null, name: null };
  const names: string[] = [];
  for (const slug of path) {
    const [row] = await db
      .select({ id: folder.id, name: folder.name })
      .from(folder)
      .where(and(eq(folder.projectId, projectId), parentIs(current.id), eq(folder.slug, slug)));
    if (!row) return undefined;
    current = row;
    names.push(row.name);
  }
  return { ...current, names };
}

async function slugUsedByFolder(db: Db, projectId: string, parentId: string | null, slug: string) {
  const rows = await db
    .select({ id: folder.id })
    .from(folder)
    .where(and(eq(folder.projectId, projectId), parentIs(parentId), eq(folder.slug, slug)));
  return rows.length > 0;
}

async function slugUsedByPrompt(db: Db, projectId: string, folderId: string | null, slug: string) {
  const rows = await db
    .select({ id: prompt.id })
    .from(prompt)
    .where(and(eq(prompt.projectId, projectId), inFolder(folderId), eq(prompt.slug, slug)));
  return rows.length > 0;
}

async function listing(
  c: Context<AppEnv>,
  proj: ProjectRow,
  path: string[],
  dir: { id: string | null; name: string | null },
  view: { owner: string; access: Access } = { owner: c.get("user").handle, access: "owner" },
): Promise<FolderListing> {
  const db = c.get("db");
  const [folders, prompts] = await Promise.all([
    db
      .select({ slug: folder.slug, name: folder.name })
      .from(folder)
      .where(and(eq(folder.projectId, proj.id), parentIs(dir.id)))
      .orderBy(asc(folder.name)),
    db
      .select({
        slug: prompt.slug,
        title: prompt.title,
        tags: promptTags,
        updatedAt: prompt.updatedAt,
      })
      .from(prompt)
      .where(and(eq(prompt.projectId, proj.id), inFolder(dir.id)))
      .orderBy(asc(prompt.title)),
  ]);
  return {
    kind: "folder",
    access: view.access,
    project: toSummary(proj),
    owner: view.owner,
    path,
    name: dir.name ?? proj.name,
    folders,
    prompts: prompts.map((p) => ({ ...p, updatedAt: p.updatedAt.toISOString() })),
  };
}

// Explicit names for the same reason as promptCount.
const versionCount = sql<number>`(select count(*)::int from "prompt_version" where "prompt_version"."prompt_id" = "prompt"."id")`;

// Only owners can star, and only their own prompts, so no user is needed here (#104).
const favourite = sql<boolean>`exists (select 1 from "prompt_use" where "prompt_use"."prompt_id" = "prompt"."id" and "prompt_use"."favourite_at" is not null)`;

/** The prompt at `folderPath/slug` with its current version, or null. */
async function promptAt(db: Db, projectId: string, folderId: string | null, slug: string) {
  const [row] = await db
    .select({
      id: prompt.id,
      slug: prompt.slug,
      title: prompt.title,
      tags: promptTags,
      meta: prompt.meta,
      updatedAt: prompt.updatedAt,
      versionId: promptVersion.id,
      number: promptVersion.number,
      body: promptVersion.body,
      sections: promptVersion.sections,
      variables: promptVersion.variables,
      message: promptVersion.message,
      createdAt: promptVersion.createdAt,
      versionCount,
      favourite,
    })
    .from(prompt)
    .innerJoin(promptVersion, eq(promptVersion.id, prompt.currentVersionId))
    .where(and(eq(prompt.projectId, projectId), inFolder(folderId), eq(prompt.slug, slug)));
  return row ?? null;
}

function toPromptDetail(
  row: NonNullable<Awaited<ReturnType<typeof promptAt>>>,
  folderPath: string[],
): PromptDetail {
  return {
    kind: "prompt",
    access: "owner",
    folder: folderPath,
    slug: row.slug,
    title: row.title,
    tags: row.tags,
    updatedAt: row.updatedAt.toISOString(),
    versionCount: row.versionCount,
    meta: row.meta,
    favourite: row.favourite,
    version: {
      number: row.number,
      body: row.body,
      sections: row.sections,
      variables: cleanDefs(row.variables),
      message: row.message,
      createdAt: row.createdAt.toISOString(),
    },
  };
}

/** What a path points at: a folder (also the root) or a prompt. */
async function resolve(c: Context<AppEnv>, proj: ProjectRow, path: string[]) {
  const db = c.get("db");
  const dir = await findFolder(db, proj.id, path);
  if (dir) return { kind: "folder" as const, path, dir };
  const parentPath = path.slice(0, -1);
  const slug = path.at(-1);
  const parent = await findFolder(db, proj.id, parentPath);
  if (!parent || !slug) return null;
  const row = await promptAt(db, proj.id, parent.id, slug);
  return row
    ? {
        kind: "prompt" as const,
        parentPath,
        parentId: parent.id,
        parentNames: parent.names,
        row,
      }
    : null;
}

/** Names along the path of a resolved item, for the breadcrumb (#91). */
const crumbsOf = (proj: ProjectRow, item: NonNullable<Awaited<ReturnType<typeof resolve>>>) =>
  item.kind === "folder"
    ? [proj.name, ...item.dir.names]
    : [proj.name, ...item.parentNames, item.row.title];

/** Marks the project as changed; takes the db or a transaction. */
/** Every folder of a project with its path, sorted; built in memory (projects are small). */
async function foldersOf(db: Db, projectId: string) {
  const rows = await db
    .select({ id: folder.id, parentId: folder.parentId, slug: folder.slug, name: folder.name })
    .from(folder)
    .where(eq(folder.projectId, projectId));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const pathOf = (id: string | null): string[] => {
    const row = id === null ? undefined : byId.get(id);
    return row ? [...pathOf(row.parentId), row.slug] : [];
  };
  const folders = rows
    .map((r) => ({ path: pathOf(r.id), name: r.name }))
    .sort((a, b) => a.path.join("/").localeCompare(b.path.join("/")));
  return { folders, pathOf };
}

/** The user's own prompt that a `/versions/`, `/notes/` or `/values/` URL names, or null. */
export async function ownPrompt(c: Context<AppEnv>, marker: "/versions" | "/notes" | "/values") {
  const proj = await ownProject(c);
  const path = pathSegments(c, marker);
  if (!proj || !path || path.length === 0) return null;
  const item = await resolve(c, proj, path);
  return item?.kind === "prompt" ? { proj, item } : null;
}

/**
 * What a visitor of a public project sees of a prompt: the live text and variables, meta
 * without `note`; the version number, message and history size are blanked (ADR #53).
 */
function toPublicPrompt(detail: PromptDetail): PromptDetail {
  const meta = Object.fromEntries(Object.entries(detail.meta).filter(([k]) => k !== "note"));
  return {
    ...detail,
    access: "public",
    meta,
    versionCount: 0,
    favourite: false,
    version: { ...detail.version, number: 0, message: "" },
  };
}

/** A PUBLIC, non-archived project by owner handle and slug, or null; for anyone. */
async function publicProject(c: Context<AppEnv>): Promise<ProjectRow | null> {
  const [row] = await c
    .get("db")
    .select(summaryColumns)
    .from(project)
    .innerJoin(appUser, eq(appUser.id, project.ownerId))
    .where(
      and(
        eq(appUser.handle, c.req.param("handle") ?? ""),
        eq(project.slug, c.req.param("project") ?? ""),
        eq(project.visibility, "PUBLIC"),
        isNull(project.archivedAt),
      ),
    );
  return row ?? null;
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Replaces the tag set of a project or prompt (#54): creates the owner's missing tags, relinks,
 * then drops the owner's tags that nothing uses any more.
 */
async function setTags(
  tx: Tx,
  ownerId: string,
  target: { project: string } | { prompt: string },
  names: readonly string[],
) {
  if (names.length > 0) {
    await tx
      .insert(tag)
      .values(names.map((name) => ({ ownerId, name })))
      .onConflictDoNothing();
  }
  const ids =
    names.length === 0
      ? []
      : await tx
          .select({ id: tag.id })
          .from(tag)
          .where(and(eq(tag.ownerId, ownerId), inArray(tag.name, [...names])));
  if ("project" in target) {
    await tx.delete(projectTag).where(eq(projectTag.projectId, target.project));
    if (ids.length > 0) {
      await tx
        .insert(projectTag)
        .values(ids.map((t) => ({ projectId: target.project, tagId: t.id })));
    }
  } else {
    await tx.delete(promptTag).where(eq(promptTag.promptId, target.prompt));
    if (ids.length > 0) {
      await tx.insert(promptTag).values(ids.map((t) => ({ promptId: target.prompt, tagId: t.id })));
    }
  }
  await dropUnusedTags(tx, ownerId);
}

/** Deletes the owner's tags that no project or prompt carries (after unlinking or deletes). */
const dropUnusedTags = (db: Pick<Db, "delete">, ownerId: string) =>
  db
    .delete(tag)
    .where(
      and(
        eq(tag.ownerId, ownerId),
        sql`not exists (select 1 from "project_tag" where "project_tag"."tag_id" = "tag"."id")`,
        sql`not exists (select 1 from "prompt_tag" where "prompt_tag"."tag_id" = "tag"."id")`,
      ),
    );

const touchProject = (db: Pick<Db, "update">, projectId: string) =>
  db.update(project).set({ updatedAt: new Date() }).where(eq(project.id, projectId));

export const projectRoutes = new Hono<AppEnv>()
  .use("*", requireUser)
  .get("/", async (c) => {
    // `?archived=1` lists the archived projects instead of the active ones.
    const archived = c.req.query("archived") === "1";
    // `?tag=` keeps the projects that carry this tag (#54).
    const tagFilter = c.req.query("tag");
    const rows = await c
      .get("db")
      .select(summaryColumns)
      .from(project)
      .where(
        and(
          eq(project.ownerId, c.get("user").id),
          withinToken(c),
          archived ? isNotNull(project.archivedAt) : isNull(project.archivedAt),
          tagFilter === undefined
            ? undefined
            : sql`exists (select 1 from "project_tag" join "tag" on "tag"."id" = "project_tag"."tag_id" where "project_tag"."project_id" = "project"."id" and "tag"."name" = ${tagFilter})`,
        ),
      )
      .orderBy(desc(project.updatedAt));
    return c.json({ projects: rows.map(toSummary) });
  })
  .post("/", async (c) => {
    const input = await parseJson(c, projectCreateSchema, "checkProject");
    try {
      const [row] = await c
        .get("db")
        .insert(project)
        .values({ ownerId: c.get("user").id, ...input })
        .returning();
      if (!row) throw new Error("project insert returned nothing");
      return c.json(toSummary({ ...row, tags: [], promptCount: 0 }), 201);
    } catch (err) {
      if (isUniqueViolation(err)) {
        return c.json(errorBody("projectSlugTaken"), 409);
      }
      throw err;
    }
  })
  .get("/:handle/:project", async (c) => {
    const proj = await ownProject(c);
    if (!proj) return notFound(c);
    const root = await listing(c, proj, [], { id: null, name: null });
    return c.json({ ...root, crumbs: [proj.name] } satisfies ProjectItem);
  })
  .patch("/:handle/:project", async (c) => {
    const proj = await ownProject(c);
    if (!proj) return notFound(c);
    const { archived, tags, ...fields } = await parseJson(
      c,
      projectPatchSchema,
      "checkProjectSettings",
    );
    const changes = {
      ...fields,
      ...(archived === undefined
        ? {}
        : { archivedAt: archived ? (proj.archivedAt ?? new Date()) : null }),
    };
    try {
      const row = await c.get("db").transaction(async (tx) => {
        const [updated] =
          Object.keys(changes).length > 0
            ? await tx.update(project).set(changes).where(eq(project.id, proj.id)).returning()
            : await tx.select().from(project).where(eq(project.id, proj.id));
        if (tags !== undefined) await setTags(tx, c.get("user").id, { project: proj.id }, tags);
        return updated;
      });
      if (!row) return notFound(c);
      return c.json(toSummary({ ...row, tags: tags ?? proj.tags, promptCount: proj.promptCount }));
    } catch (err) {
      if (isUniqueViolation(err)) {
        return c.json(errorBody("projectSlugTaken"), 409);
      }
      throw err;
    }
  })
  .delete("/:handle/:project", async (c) => {
    // Final (feature 15): folders, prompts, versions and tags go with it by cascade. The web app
    // asks to type the project name first.
    const proj = await ownProject(c);
    if (!proj) return notFound(c);
    await c.get("db").delete(project).where(eq(project.id, proj.id));
    await dropUnusedTags(c.get("db"), c.get("user").id);
    return c.body(null, 204);
  })
  .get("/:handle/:project/path/*", async (c) => {
    const proj = await ownProject(c);
    const path = pathSegments(c);
    if (!proj || !path) return notFound(c);
    const item = await resolve(c, proj, path);
    if (!item) return notFound(c);
    const found =
      item.kind === "folder"
        ? await listing(c, proj, path, item.dir)
        : toPromptDetail(item.row, item.parentPath);
    return c.json({ ...found, crumbs: crumbsOf(proj, item) } satisfies ProjectItem);
  })
  .get("/:handle/:project/folders", async (c) => {
    // Every folder as a path, for "move to" pickers; built in memory (projects are small).
    const proj = await ownProject(c);
    if (!proj) return notFound(c);
    const { folders } = await foldersOf(c.get("db"), proj.id);
    return c.json({ folders });
  })
  .get("/:handle/:project/tree", async (c) => {
    const proj = await ownProject(c);
    if (!proj) return notFound(c);
    const db = c.get("db");
    const [{ folders, pathOf }, rows] = await Promise.all([
      foldersOf(db, proj.id),
      db
        .select({ folderId: prompt.folderId, slug: prompt.slug, title: prompt.title })
        .from(prompt)
        .where(eq(prompt.projectId, proj.id)),
    ]);
    const prompts = rows.map((r) => ({ path: [...pathOf(r.folderId), r.slug], title: r.title }));
    return c.json({ folders, prompts } satisfies ProjectTree);
  })
  .put("/:handle/:project/mark/*", async (c) => {
    // Star, unstar or "just copied" (#104); not an edit, so the prompt's own dates stay.
    const proj = await ownProject(c);
    const path = pathSegments(c, "/mark");
    if (!proj || !path) return notFound(c);
    const mark = await parseJson(c, promptMarkSchema, "invalidChange");
    const item = await resolve(c, proj, path);
    if (item?.kind !== "prompt") return notFound(c);
    const now = new Date();
    const change =
      "copied" in mark ? { copiedAt: now } : { favouriteAt: mark.favourite ? now : null };
    await c
      .get("db")
      .insert(promptUse)
      .values({ userId: c.get("user").id, promptId: item.row.id, ...change })
      .onConflictDoUpdate({ target: [promptUse.userId, promptUse.promptId], set: change });
    return c.body(null, 204);
  })
  .get("/:handle/:project/contents/*", async (c) => {
    // How much a folder holds, for the question before it is deleted (#92).
    const proj = await ownProject(c);
    const path = pathSegments(c, "/contents");
    if (!proj || !path || path.length === 0) return notFound(c);
    const db = c.get("db");
    const dir = await findFolder(db, proj.id, path);
    if (!dir?.id) return notFound(c);
    const [counts] = await db.execute<Record<keyof FolderContents, number>>(sql`
      with recursive tree as (
        select id from folder where id = ${dir.id}
        union all
        select f.id from folder f join tree on f.parent_id = tree.id
      ), inside as (select id from prompt where folder_id in (select id from tree))
      select (select count(*)::int from tree) - 1 as folders,
             (select count(*)::int from inside) as prompts,
             (select count(*)::int from prompt_version where prompt_id in (select id from inside))
               as versions`);
    if (!counts) throw new Error("count returned nothing");
    return c.json({ ...counts } satisfies FolderContents);
  })
  .post("/:handle/:project/folders", async (c) => {
    const proj = await ownProject(c);
    if (!proj) return notFound(c);
    const input = await parseJson(c, folderCreateSchema, "checkFolder");
    const db = c.get("db");
    const parent = await findFolder(db, proj.id, input.parent);
    if (!parent) return notFound(c);
    if (input.parent.length + 1 >= MAX_ITEM_DEPTH) {
      return c.json(errorBody("tooDeep"), 400);
    }
    if (await slugUsedByPrompt(db, proj.id, parent.id, input.slug)) return nameTaken(c);
    try {
      await db
        .insert(folder)
        .values({ projectId: proj.id, parentId: parent.id, slug: input.slug, name: input.name });
    } catch (err) {
      if (isUniqueViolation(err)) return nameTaken(c);
      throw err;
    }
    await touchProject(db, proj.id);
    const path = [...input.parent, input.slug];
    const dir = await findFolder(db, proj.id, path);
    if (!dir) throw new Error("folder missing after insert");
    return c.json(await listing(c, proj, path, dir), 201);
  })
  .post("/:handle/:project/prompts", async (c) => {
    const proj = await ownProject(c);
    if (!proj) return notFound(c);
    const input = await parseJson(c, promptCreateSchema, "checkNewPrompt");
    const db = c.get("db");
    const parent = await findFolder(db, proj.id, input.folder);
    if (!parent) return notFound(c);
    if (await slugUsedByFolder(db, proj.id, parent.id, input.slug)) return nameTaken(c);
    const variables = cleanDefs(syncDefinitions(input.body, input.variables));
    const userId = c.get("user").id;
    try {
      await db.transaction(async (tx) => {
        const [p] = await tx
          .insert(prompt)
          .values({
            projectId: proj.id,
            folderId: parent.id,
            slug: input.slug,
            title: input.title,
            meta: input.meta,
            lastVersionNumber: 1,
          })
          .returning();
        if (!p) throw new Error("prompt insert returned nothing");
        const [v] = await tx
          .insert(promptVersion)
          .values({
            promptId: p.id,
            number: 1,
            body: input.body,
            sections: input.sections,
            variables,
            createdBy: userId,
          })
          .returning();
        if (!v) throw new Error("version insert returned nothing");
        await tx.update(prompt).set({ currentVersionId: v.id }).where(eq(prompt.id, p.id));
        // Tags and meta can come along on create (file import #56, zip import #57).
        if (input.tags.length > 0) await setTags(tx, userId, { prompt: p.id }, input.tags);
        await touchProject(tx, proj.id);
      });
    } catch (err) {
      if (isUniqueViolation(err)) return nameTaken(c);
      throw err;
    }
    const row = await promptAt(db, proj.id, parent.id, input.slug);
    if (!row) throw new Error("prompt missing after insert");
    return c.json(toPromptDetail(row, input.folder), 201);
  })
  .patch("/:handle/:project/path/*", async (c) => {
    const proj = await ownProject(c);
    const path = pathSegments(c);
    if (!proj || !path || path.length === 0) return notFound(c);
    const change = await parseJson(c, itemPatchSchema, "invalidChange");
    const db = c.get("db");
    const item = await resolve(c, proj, path);
    if (!item) return notFound(c);

    if (item.kind === "folder" && change.name !== undefined && item.dir.id) {
      await db.update(folder).set({ name: change.name }).where(eq(folder.id, item.dir.id));
      return c.json(await listing(c, proj, path, { ...item.dir, name: change.name }));
    }
    if (item.kind === "prompt" && change.to !== undefined) {
      const target = await findFolder(db, proj.id, change.to);
      if (!target) return notFound(c);
      if (await slugUsedByFolder(db, proj.id, target.id, item.row.slug)) return nameTaken(c);
      try {
        await db.update(prompt).set({ folderId: target.id }).where(eq(prompt.id, item.row.id));
      } catch (err) {
        if (isUniqueViolation(err)) return nameTaken(c);
        throw err;
      }
      return c.json(toPromptDetail(item.row, change.to));
    }
    if (item.kind === "prompt" && change.title !== undefined) {
      await db.update(prompt).set({ title: change.title }).where(eq(prompt.id, item.row.id));
      return c.json(toPromptDetail({ ...item.row, title: change.title }, item.parentPath));
    }
    if (item.kind === "prompt" && change.meta !== undefined) {
      // Replaces the whole map; values are stored as plain text and returned as such.
      await db
        .update(prompt)
        .set({ meta: change.meta, updatedAt: new Date() })
        .where(eq(prompt.id, item.row.id));
      return c.json(toPromptDetail({ ...item.row, meta: change.meta }, item.parentPath));
    }
    if (item.kind === "prompt" && change.tags !== undefined) {
      const names = change.tags;
      await db.transaction(async (tx) => {
        await setTags(tx, c.get("user").id, { prompt: item.row.id }, names);
        await tx.update(prompt).set({ updatedAt: new Date() }).where(eq(prompt.id, item.row.id));
      });
      return c.json(toPromptDetail({ ...item.row, tags: names }, item.parentPath));
    }
    if (item.kind === "prompt" && change.slug !== undefined) {
      if (await slugUsedByFolder(db, proj.id, item.parentId, change.slug)) return nameTaken(c);
      try {
        await db.update(prompt).set({ slug: change.slug }).where(eq(prompt.id, item.row.id));
      } catch (err) {
        if (isUniqueViolation(err)) return nameTaken(c);
        throw err;
      }
      return c.json(toPromptDetail({ ...item.row, slug: change.slug }, item.parentPath));
    }
    return c.json(errorBody("invalidChange"), 400);
  })
  .delete("/:handle/:project/path/*", async (c) => {
    const proj = await ownProject(c);
    const path = pathSegments(c);
    if (!proj || !path || path.length === 0) return notFound(c);
    const db = c.get("db");
    const item = await resolve(c, proj, path);
    if (!item) return notFound(c);
    // Deletes are final (feature 15); folders take their subfolders and prompts with them.
    if (item.kind === "folder" && item.dir.id) {
      await db.delete(folder).where(eq(folder.id, item.dir.id));
    } else if (item.kind === "prompt") {
      await db.delete(prompt).where(eq(prompt.id, item.row.id));
    }
    await dropUnusedTags(db, c.get("user").id);
    await touchProject(db, proj.id);
    return c.body(null, 204);
  })
  .post("/:handle/:project/copy/*", async (c) => {
    // Duplicate a prompt next to the original: its current version becomes v1 of the copy.
    const proj = await ownProject(c);
    const path = pathSegments(c, "/copy");
    if (!proj || !path || path.length === 0) return notFound(c);
    const input = await parseJson(c, promptCopySchema, "checkCopy");
    const db = c.get("db");
    const item = await resolve(c, proj, path);
    if (item?.kind !== "prompt") return notFound(c);
    const { parentId, parentPath, row: source } = item;
    if (await slugUsedByFolder(db, proj.id, parentId, input.slug)) return nameTaken(c);
    const [meta] = await db
      .select({ meta: prompt.meta, type: prompt.type })
      .from(prompt)
      .where(eq(prompt.id, source.id));
    try {
      await db.transaction(async (tx) => {
        const [p] = await tx
          .insert(prompt)
          .values({
            projectId: proj.id,
            folderId: parentId,
            slug: input.slug,
            title: input.title,
            type: meta?.type ?? "TEXT",
            meta: meta?.meta ?? {},
            lastVersionNumber: 1,
          })
          .returning();
        if (!p) throw new Error("prompt insert returned nothing");
        const [v] = await tx
          .insert(promptVersion)
          .values({
            promptId: p.id,
            number: 1,
            body: source.body,
            sections: source.sections,
            variables: cleanDefs(source.variables),
            message: `Copied from ${source.slug} v${String(source.number)}`,
            createdBy: c.get("user").id,
          })
          .returning();
        if (!v) throw new Error("version insert returned nothing");
        await tx.update(prompt).set({ currentVersionId: v.id }).where(eq(prompt.id, p.id));
        await setTags(tx, c.get("user").id, { prompt: p.id }, source.tags);
        await touchProject(tx, proj.id);
      });
    } catch (err) {
      if (isUniqueViolation(err)) return nameTaken(c);
      throw err;
    }
    const row = await promptAt(db, proj.id, parentId, input.slug);
    if (!row) throw new Error("prompt missing after copy");
    return c.json(toPromptDetail(row, parentPath), 201);
  })
  .get("/:handle/:project/versions/*", async (c) => {
    // `?n=` reads one version; otherwise the history, newest first.
    const found = await ownPrompt(c, "/versions");
    if (!found) return notFound(c);
    const db = c.get("db");
    const n = c.req.query("n");
    if (n !== undefined) {
      const number = Number(n);
      if (!Number.isInteger(number) || number < 1) return notFound(c);
      const [v] = await db
        .select()
        .from(promptVersion)
        .where(
          and(eq(promptVersion.promptId, found.item.row.id), eq(promptVersion.number, number)),
        );
      if (!v) return notFound(c);
      const detail: VersionDetail = {
        number: v.number,
        body: v.body,
        sections: v.sections,
        variables: cleanDefs(v.variables),
        message: v.message,
        createdAt: v.createdAt.toISOString(),
      };
      return c.json(detail);
    }
    const rows = await db
      .select({
        id: promptVersion.id,
        number: promptVersion.number,
        message: promptVersion.message,
        createdAt: promptVersion.createdAt,
        labels: promptVersion.labels,
      })
      .from(promptVersion)
      .where(eq(promptVersion.promptId, found.item.row.id))
      .orderBy(desc(promptVersion.number));
    const versions: VersionSummary[] = rows.map((r) => ({
      number: r.number,
      message: r.message,
      createdAt: r.createdAt.toISOString(),
      current: r.id === found.item.row.versionId,
      labels: r.labels,
    }));
    return c.json({ versions });
  })
  .post("/:handle/:project/versions/*", async (c) => {
    // A new current version: the edited state, or an old version restored as the newest.
    const found = await ownPrompt(c, "/versions");
    if (!found) return notFound(c);
    const input = await parseJson(c, versionCreateSchema, "checkPromptText");
    const db = c.get("db");
    const promptId = found.item.row.id;
    let content: {
      body: string;
      sections: PromptSection[] | null;
      variables: ReturnType<typeof cleanDefs>;
      message: string;
    };
    if ("restore" in input) {
      const [old] = await db
        .select()
        .from(promptVersion)
        .where(and(eq(promptVersion.promptId, promptId), eq(promptVersion.number, input.restore)));
      if (!old) return notFound(c);
      content = {
        body: old.body,
        sections: old.sections,
        variables: cleanDefs(old.variables),
        message: restoredMessage(old.number),
      };
    } else {
      // Versions carry no user message; only restores get an automatic label.
      content = {
        body: input.body,
        sections: input.sections,
        variables: cleanDefs(syncDefinitions(input.body, input.variables)),
        message: "",
      };
    }
    try {
      await db.transaction(async (tx) => {
        // The counter on the prompt row hands out numbers: never reused after deletes, and the
        // row lock serialises two saves of the same prompt.
        const [counter] = await tx
          .update(prompt)
          .set({ lastVersionNumber: sql`${prompt.lastVersionNumber} + 1` })
          .where(eq(prompt.id, promptId))
          .returning({ n: prompt.lastVersionNumber });
        if (!counter) throw new Error("prompt missing while saving");
        const [v] = await tx
          .insert(promptVersion)
          .values({
            promptId,
            number: counter.n,
            ...content,
            createdBy: c.get("user").id,
          })
          .returning({ id: promptVersion.id });
        if (!v) throw new Error("version insert returned nothing");
        await tx
          .update(prompt)
          .set({ currentVersionId: v.id, updatedAt: new Date() })
          .where(eq(prompt.id, promptId));
        await touchProject(tx, found.proj.id);
      });
    } catch (err) {
      // Two saves at the same moment picked the same number.
      if (isUniqueViolation(err)) {
        return c.json(errorBody("concurrentSave"), 409);
      }
      throw err;
    }
    const row = await promptAt(db, found.proj.id, found.item.parentId, found.item.row.slug);
    if (!row) throw new Error("prompt missing after save");
    return c.json(toPromptDetail(row, found.item.parentPath), 201);
  })
  .put("/:handle/:project/versions/*", async (c) => {
    // A plain save: the current version is edited in place, its number and the count stay.
    const found = await ownPrompt(c, "/versions");
    if (!found) return notFound(c);
    const input = await parseJson(c, versionContentSchema, "checkPromptText");
    const db = c.get("db");
    await db.transaction(async (tx) => {
      await tx
        .update(promptVersion)
        .set({
          body: input.body,
          sections: input.sections,
          variables: cleanDefs(syncDefinitions(input.body, input.variables)),
        })
        .where(eq(promptVersion.id, found.item.row.versionId));
      await tx
        .update(prompt)
        .set({ updatedAt: new Date() })
        .where(eq(prompt.id, found.item.row.id));
      await touchProject(tx, found.proj.id);
    });
    const row = await promptAt(db, found.proj.id, found.item.parentId, found.item.row.slug);
    if (!row) throw new Error("prompt missing after save");
    return c.json(toPromptDetail(row, found.item.parentPath));
  })
  .patch("/:handle/:project/versions/*", async (c) => {
    // The labels of version `?n=` (#102): the whole set. The version itself stays as it is.
    const found = await ownPrompt(c, "/versions");
    const number = Number(c.req.query("n"));
    if (!found || !Number.isInteger(number) || number < 1) return notFound(c);
    const { labels } = await parseJson(c, versionLabelsSchema, "checkLabels");
    const [row] = await c
      .get("db")
      .update(promptVersion)
      .set({ labels })
      .where(and(eq(promptVersion.promptId, found.item.row.id), eq(promptVersion.number, number)))
      .returning({ id: promptVersion.id });
    return row ? c.body(null, 204) : notFound(c);
  })
  .delete("/:handle/:project/versions/*", async (c) => {
    // Deletes one version for good (feature 73); the last remaining version cannot go.
    const found = await ownPrompt(c, "/versions");
    if (!found) return notFound(c);
    const number = Number(c.req.query("n"));
    if (!Number.isInteger(number) || number < 1) return notFound(c);
    const db = c.get("db");
    const promptId = found.item.row.id;
    const [v] = await db
      .select({ id: promptVersion.id })
      .from(promptVersion)
      .where(and(eq(promptVersion.promptId, promptId), eq(promptVersion.number, number)));
    if (!v) return notFound(c);
    const deleted = await db.transaction(async (tx) => {
      // Lock the prompt row, then count: two deletes at once must not both pass the check and
      // leave a prompt without versions (#61). The live version id is reread under the lock.
      const [locked] = await tx
        .select({ currentVersionId: prompt.currentVersionId })
        .from(prompt)
        .where(eq(prompt.id, promptId))
        .for("update");
      const [left] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(promptVersion)
        .where(eq(promptVersion.promptId, promptId));
      if (!locked || (left?.n ?? 0) <= 1) return false;
      if (v.id === locked.currentVersionId) {
        // The live version goes: the newest remaining one becomes live.
        const [next] = await tx
          .select({ id: promptVersion.id })
          .from(promptVersion)
          .where(and(eq(promptVersion.promptId, promptId), ne(promptVersion.id, v.id)))
          .orderBy(desc(promptVersion.number))
          .limit(1);
        await tx
          .update(prompt)
          .set({ currentVersionId: next?.id ?? null })
          .where(eq(prompt.id, promptId));
      }
      const gone = await tx
        .delete(promptVersion)
        .where(eq(promptVersion.id, v.id))
        .returning({ id: promptVersion.id });
      return gone.length > 0;
    });
    if (!deleted) {
      // Either the last version, or another request deleted this one a moment ago.
      return c.json(errorBody("lastVersion"), 400);
    }
    return c.body(null, 204);
  });

/**
 * /api/public/projects/* — read-only, no session (#53). Private, archived or missing projects
 * all answer the same 404. Rate-limited per client IP like writes, since anyone can call it.
 */
export const publicProjectRoutes = new Hono<AppEnv>()
  .use("*", rateLimit("WRITE_LIMITER", "public"))
  .use("*", async (c, next) => {
    c.set("db", createDb(c.env.HYPERDRIVE.connectionString).db);
    await next();
  })
  .get("/:handle/:project", async (c) => {
    const proj = await publicProject(c);
    if (!proj) return notFound(c);
    const view = { owner: c.req.param("handle"), access: "public" as const };
    const root = await listing(c, proj, [], { id: null, name: null }, view);
    return c.json({ ...root, crumbs: [proj.name] } satisfies ProjectItem);
  })
  .get("/:handle/:project/path/*", async (c) => {
    const proj = await publicProject(c);
    const path = pathSegments(c);
    if (!proj || !path) return notFound(c);
    const item = await resolve(c, proj, path);
    if (!item) return notFound(c);
    const view = { owner: c.req.param("handle"), access: "public" as const };
    const found =
      item.kind === "folder"
        ? await listing(c, proj, path, item.dir, view)
        : toPublicPrompt(toPromptDetail(item.row, item.parentPath));
    return c.json({ ...found, crumbs: crumbsOf(proj, item) } satisfies ProjectItem);
  });

/** /api/tags — the signed-in user's tags in use, with how many projects and prompts carry each. */
export const tagRoutes = new Hono<AppEnv>().use("*", requireUser).get("/", async (c) => {
  const rows = await c
    .get("db")
    .select({
      name: tag.name,
      projects: sql<number>`(select count(*)::int from "project_tag" where "project_tag"."tag_id" = "tag"."id")`,
      prompts: sql<number>`(select count(*)::int from "prompt_tag" where "prompt_tag"."tag_id" = "tag"."id")`,
    })
    .from(tag)
    .where(eq(tag.ownerId, c.get("user").id))
    .orderBy(asc(tag.name));
  return c.json({ tags: rows });
});
