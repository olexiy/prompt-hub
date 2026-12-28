import type { TemplateContent, TemplateSummary } from "@prompt-hub/core";
import { describe, expect, it } from "vitest";
import { request, withNewUser } from "./helpers";

const content = {
  body: "{{who}}\n\nblur",
  sections: [
    { name: "Positive", body: "{{who}}" },
    { name: "Negative", body: "blur" },
  ],
  variables: [{ name: "who", default: "a cat" }],
  tags: ["image"],
  meta: { Steps: "30" },
};

describe("own templates (#100)", () => {
  it("are saved, listed by name, read and deleted by their owner only", async () => {
    await withNewUser(async (s) => {
      const url = "/api/templates";
      const send = (method: string, path: string, body?: unknown) =>
        request(method, path, body, s.cookie);
      const saved = await send("POST", url, { name: "portrait", ...content });
      expect(saved.status).toBe(201);
      const { id } = await saved.json<TemplateSummary>();
      expect((await send("POST", url, { name: "Letter", body: "Hi" })).status).toBe(201);
      expect((await send("POST", url, { name: "portrait", body: "x" })).status).toBe(409);
      expect((await send("POST", url, { name: " ", body: "x" })).status).toBe(400);

      const list = await (await send("GET", url)).json<{ templates: TemplateSummary[] }>();
      expect(list.templates.map((t) => t.name)).toEqual(["Letter", "portrait"]);
      expect(await (await send("GET", `${url}/${id}`)).json<TemplateContent>()).toEqual(content);

      await withNewUser(async (other) => {
        const foreign = async (method: string) =>
          (await request(method, `${url}/${id}`, undefined, other.cookie)).status;
        expect(await foreign("GET")).toBe(404);
        expect(await foreign("DELETE")).toBe(404);
        const theirs = await request("GET", url, undefined, other.cookie);
        expect(await theirs.json()).toEqual({ templates: [] });
        // Names are per user.
        const same = { name: "portrait", body: "x" };
        expect((await request("POST", url, same, other.cookie)).status).toBe(201);
      });

      expect((await send("GET", `${url}/nonsense`)).status).toBe(404);
      expect((await send("DELETE", `${url}/${id}`)).status).toBe(204);
      expect((await send("GET", `${url}/${id}`)).status).toBe(404);
    });
  });
});
