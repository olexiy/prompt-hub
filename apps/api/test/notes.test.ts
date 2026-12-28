import { MAX_NOTES, readProjectZip, type PromptNote } from "@prompt-hub/core";
import { describe, expect, it } from "vitest";
import { request, withNewUser, type TestSession } from "./helpers";

async function seed(s: TestSession) {
  const post = async (path: string, body: unknown) => {
    expect((await request("POST", `/api/projects${path}`, body, s.cookie)).status).toBe(201);
  };
  await post("", { slug: "clips", name: "Clips" });
  await post(`/${s.handle}/clips/prompts`, { slug: "girl", title: "Girl", body: "one" });
  await post(`/${s.handle}/clips/prompts`, { slug: "tram", title: "Tram", body: "x" });
  await post(`/${s.handle}/clips/versions/girl`, { body: "two" });
  return `/api/projects/${s.handle}/clips`;
}

const notes = async (res: Response) => (await res.json<{ notes: PromptNote[] }>()).notes;

describe("notes on a prompt (#106)", () => {
  it("adds, changes and removes notes; a note outlives its version", async () => {
    await withNewUser(async (s) => {
      const base = await seed(s);
      const url = `${base}/notes/girl`;
      const send = (method: string, path: string, body?: unknown) =>
        request(method, path, body, s.cookie);

      expect(await notes(await send("GET", url))).toEqual([]);
      expect((await send("POST", url, { text: " Seed 42 ", version: 1 })).status).toBe(201);
      const list = await notes(await send("POST", url, { text: "Zu dunkel" }));
      expect(list.map((n) => [n.text, n.version])).toEqual([
        ["Zu dunkel", null],
        ["Seed 42", 1],
      ]);
      const [second, first] = list;
      const at = (id = "") => `${url}?id=${id}`;
      const changed = await notes(await send("PATCH", at(first?.id), { text: "Seed 43" }));
      expect(changed[1]).toMatchObject({ text: "Seed 43", version: 1 });

      expect((await send("DELETE", `${base}/versions/girl?n=1`)).status).toBeLessThan(300);
      expect((await notes(await send("GET", url)))[1]).toMatchObject({
        text: "Seed 43",
        version: null,
      });

      expect((await send("POST", url, { text: "  " })).status).toBe(400);
      expect((await send("POST", url, { text: "x".repeat(1501) })).status).toBe(400);
      expect((await send("POST", url, { text: "x", version: 99 })).status).toBe(404);
      expect((await send("DELETE", `${url}?id=nonsense`)).status).toBe(404);
      // The id counts only together with its own prompt.
      expect((await send("DELETE", `${base}/notes/tram?id=${second?.id ?? ""}`)).status).toBe(404);
      expect((await send("DELETE", at(second?.id))).status).toBe(204);
      expect((await send("DELETE", at(second?.id))).status).toBe(404);
      expect(await notes(await send("GET", url))).toHaveLength(1);
    });
  });

  it("are the owner's alone, also in a public project", async () => {
    await withNewUser(async (owner) => {
      const base = await seed(owner);
      const url = `${base}/notes/girl`;
      const [note] = await notes(await request("POST", url, { text: "my secret" }, owner.cookie));
      const at = `${url}?id=${note?.id ?? ""}`;
      expect((await request("PATCH", base, { visibility: "PUBLIC" }, owner.cookie)).status).toBe(
        200,
      );
      await withNewUser(async (other) => {
        expect((await request("GET", url, undefined, other.cookie)).status).toBe(404);
        expect((await request("POST", url, { text: "x" }, other.cookie)).status).toBe(404);
        expect((await request("PATCH", at, { text: "x" }, other.cookie)).status).toBe(404);
        expect((await request("DELETE", at, undefined, other.cookie)).status).toBe(404);
      });
      const open = `/api/public/projects/${owner.handle}/clips`;
      const seen = await request("GET", `${open}/path/girl`);
      expect(seen.status).toBe(200);
      expect(await seen.text()).not.toContain("my secret");
      expect((await request("GET", `${open}/notes/girl`)).status).toBe(404);
    });
  });

  it("travel with the project archive and stop at the limit", async () => {
    await withNewUser(async (s) => {
      const base = await seed(s);
      await request("POST", `${base}/notes/girl`, { text: "Seed 42", version: 2 }, s.cookie);
      const zip = await request("GET", `${base}/export`, undefined, s.cookie);
      const read = readProjectZip(new Uint8Array(await zip.arrayBuffer()), "clips.zip");
      if (!read.ok) throw new Error(read.error);
      const stored = read.bundle.prompts.find((p) => p.slug === "girl")?.notes ?? [];
      expect(stored).toMatchObject([{ text: "Seed 42", version: 2 }]);

      const full = Array.from({ length: MAX_NOTES }, () => ({ text: "x", ...stored[0] }));
      const bundle = {
        ...read.bundle,
        slug: "copy",
        prompts: read.bundle.prompts.map((p) => ({ ...p, notes: p.slug === "girl" ? full : [] })),
      };
      expect((await request("POST", "/api/projects/import", bundle, s.cookie)).status).toBe(201);
      const copy = `/api/projects/${s.handle}/copy/notes/girl`;
      const imported = await notes(await request("GET", copy, undefined, s.cookie));
      expect(imported).toHaveLength(MAX_NOTES);
      expect(imported[0]).toMatchObject({ version: null, createdAt: stored[0]?.createdAt });
      expect((await request("POST", copy, { text: "one more" }, s.cookie)).status).toBe(409);
    });
  });
});
