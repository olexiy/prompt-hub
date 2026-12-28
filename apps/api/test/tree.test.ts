import type { ProjectTree } from "@prompt-hub/core";
import { describe, expect, it } from "vitest";
import { request, withNewUser } from "./helpers";

describe("navigation tree (#46)", () => {
  it("lists folders and prompts of a project by path, for its owner only", async () => {
    await withNewUser(async (s) => {
      const base = `/api/projects/${s.handle}/p`;
      const send = (method: string, path: string, body?: unknown) =>
        request(method, path, body, s.cookie);
      await send("POST", "/api/projects", { slug: "p", name: "P" });
      await send("POST", `${base}/folders`, { slug: "rain", name: "Дождь" });
      await send("POST", `${base}/folders`, { parent: ["rain"], slug: "night", name: "Night" });
      await send("POST", `${base}/prompts`, {
        folder: ["rain", "night"],
        slug: "girl",
        title: "Girl",
        body: "secret text",
      });
      await send("POST", `${base}/prompts`, { slug: "tram", title: "Tram", body: "x" });

      const res = await send("GET", `${base}/tree`);
      expect(res.status).toBe(200);
      const tree = await res.json<ProjectTree>();
      expect(tree.folders).toEqual([
        { path: ["rain"], name: "Дождь" },
        { path: ["rain", "night"], name: "Night" },
      ]);
      expect(tree.prompts).toHaveLength(2);
      expect(tree.prompts).toContainEqual({ path: ["rain", "night", "girl"], title: "Girl" });
      expect(tree.prompts).toContainEqual({ path: ["tram"], title: "Tram" });

      await send("PATCH", base, { visibility: "PUBLIC" });
      await withNewUser(async (other) => {
        const foreign = await request("GET", `${base}/tree`, undefined, other.cookie);
        expect(foreign.status).toBe(404);
      });
    });
  });
});
