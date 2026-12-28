import { readProjectZip, type PromptDetail, type VersionDetail } from "@prompt-hub/core";
import { describe, expect, it } from "vitest";
import { request, withNewUser } from "./helpers";

const sections = [
  { name: "Positive", body: "A {{subject}} in the rain" },
  { name: "Negative", body: "blur" },
];
const text = "A {{subject}} in the rain\n\nblur";

describe("prompt sections (#99)", () => {
  it("are kept by create, save, new version, restore, copy, public view and archive", async () => {
    await withNewUser(async (s) => {
      const base = `/api/projects/${s.handle}/p`;
      const send = (method: string, path: string, body?: unknown) =>
        request(method, path, body, s.cookie);
      await send("POST", "/api/projects", { slug: "p", name: "P" });

      // The text comes from the sections, whatever body was sent.
      const created = await send("POST", `${base}/prompts`, {
        slug: "shot",
        title: "Shot",
        body: "ignored",
        sections,
        variables: [{ name: "subject", default: "girl" }],
      });
      expect(created.status).toBe(201);
      expect((await created.json<PromptDetail>()).version).toMatchObject({
        body: text,
        sections,
        variables: [{ name: "subject", default: "girl" }],
      });

      const renamed = [{ name: "Prompt", body: "{{subject}} at {{time}}" }];
      const put = await send("PUT", `${base}/versions/shot`, { body: "", sections: renamed });
      expect((await put.json<PromptDetail>()).version).toMatchObject({
        body: "{{subject}} at {{time}}",
        sections: renamed,
        variables: [{ name: "subject" }, { name: "time" }],
      });
      // One text again, then the old version back with its parts.
      const single = await send("POST", `${base}/versions/shot`, { body: "one text" });
      expect((await single.json<PromptDetail>()).version).toMatchObject({
        body: "one text",
        sections: null,
      });
      const restored = await send("POST", `${base}/versions/shot`, { restore: 1 });
      expect((await restored.json<PromptDetail>()).version.sections).toEqual(renamed);
      const first = await send("GET", `${base}/versions/shot?n=1`);
      expect((await first.json<VersionDetail>()).sections).toEqual(renamed);

      const copy = await send("POST", `${base}/copy/shot`, { slug: "copy", title: "Copy" });
      expect((await copy.json<PromptDetail>()).version.sections).toEqual(renamed);

      await send("PATCH", base, { visibility: "PUBLIC" });
      const open = await request("GET", `/api/public/projects/${s.handle}/p/path/shot`);
      expect((await open.json<PromptDetail>()).version.sections).toEqual(renamed);

      const zip = await send("GET", `${base}/export`);
      const read = readProjectZip(new Uint8Array(await zip.arrayBuffer()), "p.zip");
      if (!read.ok) throw new Error(read.error);
      expect(read.bundle.prompts.map((p) => p.sections)).toEqual([renamed, renamed]);
      const imported = await send("POST", "/api/projects/import", { ...read.bundle, slug: "q" });
      expect(imported.status).toBe(201);
      const again = await send("GET", `/api/projects/${s.handle}/q/path/shot`);
      expect((await again.json<PromptDetail>()).version.sections).toEqual(renamed);
    });
  });

  it("refuse repeated or empty names", async () => {
    await withNewUser(async (s) => {
      const base = `/api/projects/${s.handle}/p`;
      await request("POST", "/api/projects", { slug: "p", name: "P" }, s.cookie);
      for (const names of [["A", "a"], [""], []]) {
        const bad = names.map((name) => ({ name, body: "x" }));
        const res = await request(
          "POST",
          `${base}/prompts`,
          { slug: "x", title: "X", body: "", sections: bad },
          s.cookie,
        );
        expect(res.status).toBe(400);
      }
    });
  });
});
