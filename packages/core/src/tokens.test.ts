import { describe, expect, it } from "vitest";
import { isApiToken, tokenCreateSchema } from "./tokens";

describe("isApiToken", () => {
  it("accepts only the exact format", () => {
    expect(isApiToken(`phub_${"aA0-_".repeat(8)}abc`)).toBe(true);
    for (const bad of ["", "phub_", `phub_${"a".repeat(42)}`, `phub_${"a".repeat(44)}`]) {
      expect(isApiToken(bad)).toBe(false);
    }
    expect(isApiToken(`xhub_${"a".repeat(43)}`)).toBe(false);
    expect(isApiToken(`phub_${"a".repeat(43)}\n`)).toBe(false);
  });
});

describe("tokenCreateSchema", () => {
  const ok = { name: "Comfy", scopes: ["read"], project: null, days: 30, password: "x" };
  it("needs a scope, a known lifetime and the password", () => {
    expect(tokenCreateSchema.safeParse(ok).success).toBe(true);
    expect(tokenCreateSchema.parse({ ...ok, scopes: ["read", "read"] }).scopes).toEqual(["read"]);
    for (const bad of [
      { scopes: [] },
      { scopes: ["admin"] },
      { days: 0 },
      { days: 4000 },
      { days: null },
      { password: "" },
      { name: " " },
      { project: "../x" },
      { ownerId: "someone" },
    ]) {
      expect(tokenCreateSchema.safeParse({ ...ok, ...bad }).success).toBe(false);
    }
  });
});
