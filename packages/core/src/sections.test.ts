import { describe, expect, it } from "vitest";
import { parsePromptFile, serializePromptFile, type PromptFile } from "./promptfile";
import { versionContentSchema } from "./projects";
import { joinSections, sectionChanges, sectionsSchema, splitSections } from "./sections";

const sections = [
  { name: "Positive", body: "A {{girl}} in the rain\n\nsoft light" },
  { name: "Negative", body: "" },
  { name: "Камера", body: "85 mm" },
];

describe("sections", () => {
  it("join into the full text without gaps for empty ones", () => {
    expect(joinSections(sections)).toBe("A {{girl}} in the rain\n\nsoft light\n\n85 mm");
  });

  it("the server builds the text from the sections, whatever body was sent", () => {
    const parsed = versionContentSchema.parse({ body: "something else", sections });
    expect(parsed.body).toBe(joinSections(sections));
    expect(versionContentSchema.parse({ body: "one text" })).toMatchObject({
      body: "one text",
      sections: null,
    });
  });

  it.each([
    [[]],
    [[{ name: " ", body: "" }]],
    [[{ name: "a\nb", body: "" }]],
    [[{ name: "a -->", body: "" }]],
    [
      [
        { name: "Camera", body: "" },
        { name: "camera ", body: "" },
      ],
    ],
  ])("refuses %j", (bad) => {
    expect(sectionsSchema.safeParse(bad).success).toBe(false);
  });

  it("limits the whole text, not only each part", () => {
    const half = "x".repeat(60_000);
    const two = ["a", "b"].map((name) => ({ name, body: half }));
    expect(versionContentSchema.safeParse({ body: "", sections: two }).success).toBe(false);
  });

  it("round-trips through a .md file", () => {
    const file: PromptFile = {
      title: "T",
      body: joinSections(sections),
      sections,
      tags: [],
      variables: [],
      meta: {},
    };
    expect(parsePromptFile("t.md", serializePromptFile(file))).toEqual({ ok: true, file });
  });

  it("reports added, removed and renamed parts between versions", () => {
    const after = [
      { name: "Prompt", body: sections[0]?.body ?? "" },
      { name: "Light", body: "soft" },
      { name: "Камера", body: "35 mm" },
    ];
    expect(sectionChanges(sections, after)).toEqual({
      added: ["Light"],
      removed: ["Negative"],
      renamed: [{ from: "Positive", to: "Prompt" }],
    });
    expect(sectionChanges(null, null)).toEqual({ added: [], removed: [], renamed: [] });
  });

  it("text before the first marker is never lost", () => {
    const text = "intro\n<!-- section: A -->\nx";
    expect(splitSections(text, ["A"])).toBeNull();
  });

  it("a file without its markers is one text", () => {
    expect(splitSections("just text", ["Positive"])).toBeNull();
    const file = '---\ntitle: "T"\nsections: ["Positive"]\n---\njust text\n';
    expect(parsePromptFile("t.md", file)).toMatchObject({
      file: { body: "just text", sections: null, meta: {} },
    });
  });
});
