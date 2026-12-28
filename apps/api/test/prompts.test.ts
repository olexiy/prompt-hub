import type { PromptDetail, PromptRef } from "@prompt-hub/core";
import { describe, expect, it } from "vitest";
import { request, withNewUser, type TestSession } from "./helpers";

/** Two projects: `clips` with "a" and, in the folder `rain`, "b"; `old` with "c". */
async function seed(s: TestSession) {
  const post = async (path: string, body: unknown) => {
    expect((await request("POST", `/api/projects${path}`, body, s.cookie)).status).toBe(201);
  };
  await post("", { slug: "clips", name: "Clips" });
  await post("", { slug: "old", name: "Old" });
  await post(`/${s.handle}/clips/folders`, { slug: "rain", name: "Rain" });
  await post(`/${s.handle}/clips/prompts`, { slug: "a", title: "Beta", body: "x" });
  await post(`/${s.handle}/clips/prompts`, {
    folder: ["rain"],
    slug: "b",
    title: "alpha",
    body: "x",
  });
  await post(`/${s.handle}/old/prompts`, { slug: "c", title: "Gamma", body: "x" });
}

const mark = (s: TestSession, path: string, body: unknown, handle = s.handle) =>
  request("PUT", `/api/projects/${handle}/${path}`, body, s.cookie);

async function list(s: TestSession, query: string) {
  const res = await request("GET", `/api/prompts?${query}`, undefined, s.cookie);
  expect(res.status).toBe(200);
  return (await res.json<{ prompts: PromptRef[] }>()).prompts;
}
const slugs = async (s: TestSession, query: string) => (await list(s, query)).map((p) => p.slug);

describe("favourites and recent prompts (#104)", () => {
  it("stars, records copies and sorts", async () => {
    await withNewUser(async (s) => {
      await seed(s);
      expect(await slugs(s, "favourite=1")).toEqual([]);
      expect(await slugs(s, "sort=copied")).toEqual([]);
      expect(await slugs(s, "sort=title")).toEqual(["b", "a", "c"]);
      expect(await slugs(s, "sort=edited")).toEqual(["c", "b", "a"]);

      expect((await mark(s, "clips/mark/rain/b", { favourite: true })).status).toBe(204);
      expect((await mark(s, "clips/mark/a", { copied: true })).status).toBe(204);
      expect((await mark(s, "clips/mark/rain/b", { copied: true })).status).toBe(204);
      expect(await list(s, "favourite=1")).toEqual([
        { project: "clips", projectName: "Clips", folder: ["rain"], slug: "b", title: "alpha" },
      ]);
      expect(await slugs(s, "sort=copied")).toEqual(["b", "a"]);
      // Marking is not editing.
      expect(await slugs(s, "sort=edited")).toEqual(["c", "b", "a"]);

      const url = `/api/projects/${s.handle}/clips/path/rain/b`;
      const detail = await (await request("GET", url, undefined, s.cookie)).json<PromptDetail>();
      expect(detail.favourite).toBe(true);

      // Unstarring keeps the copy time; archived projects leave the lists.
      expect((await mark(s, "clips/mark/rain/b", { favourite: false })).status).toBe(204);
      expect(await slugs(s, "favourite=1")).toEqual([]);
      expect(await slugs(s, "sort=copied")).toEqual(["b", "a"]);
      const project = `/api/projects/${s.handle}/old`;
      expect((await request("PATCH", project, { archived: true }, s.cookie)).status).toBe(200);
      expect(await slugs(s, "sort=title")).toEqual(["b", "a"]);
    });
  });

  it("refuses folders, bad input and other people's prompts", async () => {
    await withNewUser(async (owner) => {
      await seed(owner);
      expect((await mark(owner, "clips/mark/rain", { favourite: true })).status).toBe(404);
      expect((await mark(owner, "clips/mark/a", { copied: false })).status).toBe(400);
      expect((await mark(owner, "clips/mark/a", { favourite: true })).status).toBe(204);
      const open = { visibility: "PUBLIC" };
      const project = `/api/projects/${owner.handle}/clips`;
      expect((await request("PATCH", project, open, owner.cookie)).status).toBe(200);
      await withNewUser(async (other) => {
        const res = await mark(other, "clips/mark/a", { favourite: true }, owner.handle);
        expect(res.status).toBe(404);
        expect(await list(other, "sort=title")).toEqual([]);
        // A visitor does not learn what the owner starred.
        const url = `/api/public/projects/${owner.handle}/clips/path/a`;
        const seen = await (
          await request("GET", url, undefined, other.cookie)
        ).json<PromptDetail>();
        expect(seen.favourite).toBe(false);
      });
    });
  });
});
