import { describe, expect, it } from "vitest";
import { projectCreateSchema, restoredFrom, restoredMessage } from "./projects";

describe("restore label", () => {
  it("gives the version number back", () => {
    expect(restoredFrom(restoredMessage(12))).toBe("12");
  });
  it.each(["", "Restored", "Restored v1 by hand", "restored v1"])("ignores %j", (message) => {
    expect(restoredFrom(message)).toBeUndefined();
  });
});

describe("projectCreateSchema", () => {
  it("is private unless asked otherwise", () => {
    expect(projectCreateSchema.parse({ slug: "a", name: "A" }).visibility).toBe("PRIVATE");
    expect(projectCreateSchema.safeParse({ slug: "a", name: "A", visibility: "x" }).success).toBe(
      false,
    );
  });
});
