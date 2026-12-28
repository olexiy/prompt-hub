import type { ProjectSummary, TokenCreated, TokenSummary } from "@prompt-hub/core";
import { apiToken, createDb, eq } from "@prompt-hub/db";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { tokenScope } from "../src/auth/tokens";
import { redact } from "../src/security/log";
import { ORIGIN, request, withNewUser, type TestSession } from "./helpers";

/** A request as a script sends it: no Origin, no cookie, only the token. */
function call(
  token: string,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return exports.default.fetch(`${ORIGIN}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "cf-connecting-ip": `203.0.113.${String(Math.floor(Math.random() * 250))}`,
      ...(method === "GET" ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const prompt = (slug: string) => ({ slug, title: slug, body: "Text of {{who}}" });

async function seed(s: TestSession) {
  for (const slug of ["comfy", "secret"]) {
    const res = await request("POST", "/api/projects", { slug, name: slug }, s.cookie);
    expect(res.status).toBe(201);
    const made = await request(
      "POST",
      `/api/projects/${s.handle}/${slug}/prompts`,
      prompt("first"),
      s.cookie,
    );
    expect(made.status).toBe(201);
  }
}

function create(s: TestSession, changes: Record<string, unknown> = {}) {
  return request(
    "POST",
    "/api/tokens",
    {
      name: "Agent",
      scopes: ["write:prompts"],
      project: "comfy",
      days: 30,
      password: s.password,
      ...changes,
    },
    s.cookie,
  );
}

async function newToken(s: TestSession, changes: Record<string, unknown> = {}) {
  const res = await create(s, changes);
  expect(res.status).toBe(201);
  return res.json<TokenCreated>();
}

const withDb = async (run: (db: ReturnType<typeof createDb>["db"]) => Promise<void>) => {
  await run(createDb(env.HYPERDRIVE.connectionString).db);
};

describe("a write token for one project", () => {
  it("adds prompts and versions there and can do nothing else", async () => {
    await withNewUser(async (s) => {
      await seed(s);
      const { token } = await newToken(s);
      const base = `/api/projects/${s.handle}`;

      expect((await call(token, "POST", `${base}/comfy/prompts`, prompt("second"))).status).toBe(
        201,
      );
      const version = await call(token, "POST", `${base}/comfy/versions/second`, { body: "v2" });
      expect(version.status).toBe(201);

      // The other project answers as if it did not exist.
      expect((await call(token, "POST", `${base}/secret/prompts`, prompt("x"))).status).toBe(404);
      expect(
        (await call(token, "POST", `${base}/secret/versions/first`, { body: "x" })).status,
      ).toBe(404);

      // Reading needs its own scope; everything that changes or removes things is closed.
      const denied: [string, string, unknown?][] = [
        ["GET", "/api/projects"],
        ["GET", `${base}/comfy`],
        ["GET", `${base}/comfy/path/first`],
        ["PUT", `${base}/comfy/versions/first`, { body: "overwritten" }],
        ["PATCH", `${base}/comfy/path/first`, { title: "x" }],
        ["DELETE", `${base}/comfy/path/first`],
        ["DELETE", `${base}/comfy`],
        ["PATCH", `${base}/comfy`, { visibility: "PUBLIC" }],
        ["POST", "/api/projects", { slug: "z", name: "z" }],
        ["GET", "/api/me"],
        ["PATCH", "/api/me", { theme: "dark" }],
        ["GET", "/api/tokens"],
        ["POST", "/api/tokens", { name: "more" }],
        ["GET", "/api/search?q=text"],
        ["GET", "/api/tags"],
        ["GET", `${base}/comfy/export`],
      ];
      for (const [method, path, body] of denied) {
        const res = await call(token, method, path, body, { origin: ORIGIN });
        expect([method, path, res.status]).toEqual([method, path, 403]);
      }
    });
  });

  it("cannot reach another user's project", async () => {
    await withNewUser(async (victim) => {
      await seed(victim);
      await withNewUser(async (s) => {
        await seed(s);
        const { token } = await newToken(s, { project: null, scopes: ["read", "write:prompts"] });
        const base = `/api/projects/${victim.handle}/comfy`;
        expect((await call(token, "GET", `${base}/path/first`)).status).toBe(404);
        expect((await call(token, "POST", `${base}/prompts`, prompt("x"))).status).toBe(404);
      });
    });
  });
});

describe("a read token", () => {
  it("reads only its project and writes nothing", async () => {
    await withNewUser(async (s) => {
      await seed(s);
      const { token } = await newToken(s, { scopes: ["read"] });
      const base = `/api/projects/${s.handle}`;
      const list = await call(token, "GET", "/api/projects");
      const { projects } = await list.json<{ projects: ProjectSummary[] }>();
      expect(projects.map((p) => p.slug)).toEqual(["comfy"]);
      expect((await call(token, "GET", `${base}/comfy/path/first`)).status).toBe(200);
      expect((await call(token, "GET", `${base}/secret/path/first`)).status).toBe(404);
      expect((await call(token, "POST", `${base}/comfy/prompts`, prompt("x"))).status).toBe(403);
    });
  });
});

describe("tokens that must not work", () => {
  it("answers 401 to unknown, malformed, revoked and expired tokens", async () => {
    await withNewUser(async (s) => {
      await seed(s);
      const path = `/api/projects/${s.handle}/comfy/prompts`;
      const status = async (token: string) =>
        (await call(token, "POST", path, prompt("late"))).status;
      expect(await status(`phub_${"a".repeat(43)}`)).toBe(401);
      expect(await status("' or 1=1 --")).toBe(401);
      expect(await status("")).toBe(401);

      const expired = await newToken(s);
      await withDb(async (db) => {
        await db
          .update(apiToken)
          .set({ expiresAt: new Date(Date.now() - 1000) })
          .where(eq(apiToken.id, expired.id));
      });
      expect(await status(expired.token)).toBe(401);

      const revoked = await newToken(s);
      expect(
        (await request("DELETE", `/api/tokens/${revoked.id}`, undefined, s.cookie)).status,
      ).toBe(200);
      expect(await status(revoked.token)).toBe(401);
    });
  });

  it("does not fall back to the cookie, and does not weaken the same-origin rule", async () => {
    await withNewUser(async (s) => {
      await seed(s);
      const path = `/api/projects/${s.handle}/comfy/prompts`;
      const evil = { cookie: s.cookie, origin: "https://evil.example" };
      // A bad header next to a good cookie is still refused.
      expect((await call("phub_x", "POST", path, prompt("x"), evil)).status).toBe(401);
      // Cookie alone from another site, and a header on a route closed to tokens.
      const { token } = await newToken(s);
      expect((await call(token, "DELETE", path, undefined, evil)).status).toBe(403);
      const plain = await exports.default.fetch(`${ORIGIN}${path}`, {
        method: "POST",
        headers: { ...evil, "content-type": "application/json" },
        body: JSON.stringify(prompt("x")),
      });
      expect(plain.status).toBe(403);
    });
  });

  it("limits one token to 60 requests a minute, whatever the address", async () => {
    await withNewUser(async (s) => {
      await seed(s);
      const { token } = await newToken(s, { scopes: ["read"] });
      const codes: number[] = [];
      // The limiter counts in fixed minutes. When one ends in the middle of the test, the first
      // requests do not count against the next, so it can take almost twice the limit.
      for (let batch = 0; batch < 13 && !codes.includes(429); batch++) {
        const answers = await Promise.all(
          Array.from({ length: 10 }, () => call(token, "GET", "/api/me")),
        );
        codes.push(...answers.map((r) => r.status));
      }
      expect(codes).toContain(429);
      const allowed = codes.filter((x) => x === 403).length;
      expect(allowed).toBeGreaterThanOrEqual(60);
      expect(allowed).toBeLessThan(120);
    });
  });
});

describe("managing tokens", () => {
  it("shows the token once and stores only its hash", async () => {
    await withNewUser(async (s) => {
      await seed(s);
      const created = await newToken(s);
      expect(created).toMatchObject({ name: "Agent", project: { slug: "comfy", name: "comfy" } });
      await call(created.token, "POST", `/api/projects/${s.handle}/comfy/prompts`, prompt("n"));

      const res = await request("GET", "/api/tokens", undefined, s.cookie);
      const text = await res.text();
      expect(text).not.toContain(created.token);
      expect(text).not.toMatch(/hash/i);
      const { tokens } = JSON.parse(text) as { tokens: TokenSummary[] };
      expect(tokens).toHaveLength(1);
      expect(tokens[0]?.lastUsedAt).not.toBeNull();

      await withDb(async (db) => {
        const [row] = await db.select().from(apiToken).where(eq(apiToken.id, created.id));
        expect(row?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
        expect(JSON.stringify(row)).not.toContain(created.token.slice(5));
      });
    });
  });

  it("asks for the password, checks the input and the project's owner", async () => {
    await withNewUser(async (s) => {
      await seed(s);
      expect((await create(s, { password: "wrong password" })).status).toBe(403);
      expect((await create(s, { scopes: ["admin"] })).status).toBe(400);
      expect((await create(s, { days: 100_000 })).status).toBe(400);
      expect((await create(s, { project: "not-mine" })).status).toBe(404);
      expect((await create({ ...s, cookie: "" })).status).toBe(401);
    });
  });

  it("does not let another user see or revoke a token", async () => {
    await withNewUser(async (owner) => {
      await seed(owner);
      const { id } = await newToken(owner);
      await withNewUser(async (other) => {
        const res = await request("DELETE", `/api/tokens/${id}`, undefined, other.cookie);
        expect(res.status).toBe(404);
        const list = await request("GET", "/api/tokens", undefined, other.cookie);
        expect(await list.json()).toEqual({ tokens: [] });
      });
    });
  });

  it("loses a token with its project instead of widening it", async () => {
    await withNewUser(async (s) => {
      await seed(s);
      const { token } = await newToken(s);
      await request("DELETE", `/api/projects/${s.handle}/comfy`, undefined, s.cookie);
      const path = `/api/projects/${s.handle}/secret/prompts`;
      expect((await call(token, "POST", path, prompt("x"))).status).toBe(401);
    });
  });
});

describe("helpers", () => {
  it("opens only the listed routes to tokens", () => {
    expect(tokenScope("POST", "/api/projects/a/b/prompts")).toBe("write:prompts");
    expect(tokenScope("GET", "/api/projects")).toBe("read");
    expect(tokenScope("POST", "/api/projects/import")).toBeUndefined();
    expect(tokenScope("POST", "/api/projects/a/b/copy/c")).toBeUndefined();
    expect(tokenScope("DELETE", "/api/projects/a/b/versions/c")).toBeUndefined();
    expect(tokenScope("POST", "/api/auth/sign-in")).toBeUndefined();
  });

  it("keeps tokens out of the log", () => {
    expect(redact({ note: `got phub_${"a".repeat(43)} here` })).toEqual({
      note: "got [api-token] here",
    });
  });
});
