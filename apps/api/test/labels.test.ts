import type { VersionSummary } from "@prompt-hub/core";
import { describe, expect, it } from "vitest";
import { request, withNewUser } from "./helpers";

describe("version labels (#102)", () => {
  it("are set and removed by the owner, survive a save and never show in public", async () => {
    await withNewUser(async (s) => {
      const base = `/api/projects/${s.handle}/p`;
      const url = `${base}/versions/shot`;
      const send = (method: string, path: string, body?: unknown) =>
        request(method, path, body, s.cookie);
      const labels = async () =>
        (await (await send("GET", url)).json<{ versions: VersionSummary[] }>()).versions.map(
          (v) => v.labels,
        );
      await send("POST", "/api/projects", { slug: "p", name: "P" });
      await send("POST", `${base}/prompts`, { slug: "shot", title: "Shot", body: "one" });
      await send("POST", url, { body: "two" });
      expect(await labels()).toEqual([[], []]);

      const best = { name: "topsecretlabel", color: "done" };
      const final = { name: "Финал", color: "accent" };
      expect((await send("PATCH", `${url}?n=2`, { labels: [best, final] })).status).toBe(204);
      expect((await send("PATCH", `${url}?n=1`, { labels: [final] })).status).toBe(204);
      expect(await labels()).toEqual([[best, final], [final]]);
      // Saving the live version in place keeps its labels; a new or restored one starts without.
      await send("PUT", url, { body: "two, better" });
      await send("POST", url, { restore: 2 });
      expect(await labels()).toEqual([[], [best, final], [final]]);
      expect((await send("PATCH", `${url}?n=1`, { labels: [] })).status).toBe(204);

      for (const bad of [
        [{ name: " ", color: "done" }],
        [{ name: "x", color: "pink" }],
        [best, { name: "TopSecretLabel", color: "accent" }],
      ]) {
        expect((await send("PATCH", `${url}?n=1`, { labels: bad })).status).toBe(400);
      }
      expect((await send("PATCH", `${url}?n=9`, { labels: [] })).status).toBe(404);
      expect((await send("PATCH", url, { labels: [] })).status).toBe(404);

      await send("PATCH", `${url}?n=3`, { labels: [best] });
      await send("PATCH", base, { visibility: "PUBLIC" });
      await withNewUser(async (other) => {
        const foreign = await request("PATCH", `${url}?n=3`, { labels: [] }, other.cookie);
        expect(foreign.status).toBe(404);
        expect((await request("GET", url, undefined, other.cookie)).status).toBe(404);
      });
      const open = `/api/public/projects/${s.handle}/p`;
      const seen = await request("GET", `${open}/path/shot`);
      expect(seen.status).toBe(200);
      expect(await seen.text()).not.toContain("topsecretlabel");
      expect((await request("GET", `${open}/versions/shot`)).status).toBe(404);
    });
  });
});
