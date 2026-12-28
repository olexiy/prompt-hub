import type { PromptDetail, ValueSet } from "@prompt-hub/core";
import { describe, expect, it } from "vitest";
import { request, withNewUser, type TestSession } from "./helpers";

/** Project "notes": its name is also a word our routes use, which must not confuse the paths. */
async function seed(s: TestSession) {
  const base = `/api/projects/${s.handle}/notes`;
  await request("POST", "/api/projects", { slug: "notes", name: "Notes" }, s.cookie);
  for (const slug of ["girl", "tram"]) {
    const created = await request(
      "POST",
      `${base}/prompts`,
      {
        slug,
        title: slug,
        body: "{{lens}} {{age}}",
        variables: [
          { name: "lens", type: "select", options: ["35 mm", "85 mm"], default: "85 mm" },
          { name: "age", type: "number", min: 18, max: 99 },
        ],
      },
      s.cookie,
    );
    expect(created.status).toBe(201);
  }
  return base;
}

const sets = async (res: Response) => (await res.json<{ sets: ValueSet[] }>()).sets;

describe("typed variables and value sets (#101)", () => {
  it("stores types and refuses definitions that contradict themselves", async () => {
    await withNewUser(async (s) => {
      const base = await seed(s);
      const got = await request("GET", `${base}/path/girl`, undefined, s.cookie);
      expect((await got.json<PromptDetail>()).version.variables).toEqual([
        { name: "lens", type: "select", default: "85 mm", options: ["35 mm", "85 mm"] },
        { name: "age", type: "number", min: 18, max: 99 },
      ]);
      for (const bad of [
        { name: "lens", type: "select", options: [] },
        { name: "lens", type: "select", options: ["a"], default: "b" },
        { name: "lens", type: "number", min: 2, max: 1 },
        { name: "lens", type: "script" },
      ]) {
        const body = { body: "{{lens}}", variables: [bad] };
        const res = await request("PUT", `${base}/versions/girl`, body, s.cookie);
        expect(res.status).toBe(400);
      }
    });
  });

  it("saves, renames and deletes sets, for the owner only", async () => {
    await withNewUser(async (s) => {
      const base = await seed(s);
      const url = `${base}/values/girl`;
      const send = (method: string, path: string, body?: unknown) =>
        request(method, path, body, s.cookie);

      const values = { lens: "35 mm", age: "" };
      const [first] = await sets(await send("POST", url, { name: "studio", values }));
      expect(first).toMatchObject({ name: "studio", values: { lens: "35 mm" } });
      expect(first?.values).not.toHaveProperty("age");
      await send("POST", url, { name: "Maren", values: { age: "30" } });
      expect((await send("POST", url, { name: "Maren", values: {} })).status).toBe(409);
      expect((await send("POST", url, { name: "", values: {} })).status).toBe(400);
      expect((await send("POST", url, { name: "x", values: { "a b": "1" } })).status).toBe(400);

      const at = `${url}?id=${first?.id ?? ""}`;
      expect((await send("PATCH", at, { name: "Maren" })).status).toBe(409);
      const renamed = await sets(await send("PATCH", at, { name: "Atelier" }));
      expect(renamed.map((v) => v.name)).toEqual(["Atelier", "Maren"]);
      // The id counts only together with its own prompt.
      expect((await send("DELETE", at.replace("/girl", "/tram"))).status).toBe(404);

      await send("PATCH", base, { visibility: "PUBLIC" });
      await withNewUser(async (other) => {
        for (const [method, path, body] of [
          ["GET", url, undefined],
          ["POST", url, { name: "x", values: {} }],
          ["PATCH", at, { name: "x" }],
          ["DELETE", at, undefined],
        ] as const) {
          expect((await request(method, path, body, other.cookie)).status).toBe(404);
        }
      });

      expect((await send("DELETE", at)).status).toBe(204);
      expect(await sets(await send("GET", url))).toHaveLength(1);
    });
  });
});
