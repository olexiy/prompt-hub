import { describe, expect, it } from "vitest";
import {
  cleanDefinition,
  variableProblem,
  type VariableDef,
  invalidPlaceholders,
  isVariableName,
  parseVariables,
  renderPrompt,
  syncDefinitions,
  tokenizePrompt,
  variableDefsSchema,
} from "./variables";

describe("parseVariables", () => {
  it("finds names in order of first use, once each, with optional spaces", () => {
    expect(parseVariables("{{a}} {{ b }} {{a}} {{  c\t}}")).toEqual(["a", "b", "c"]);
  });

  it("accepts Cyrillic, German and other Unicode names", () => {
    expect(parseVariables("Сцена: {{тема}}, Größe {{Größe}}, {{ŝtato_2}}, {{über-art}}")).toEqual([
      "тема",
      "Größe",
      "ŝtato_2",
      "über-art",
    ]);
  });

  it("leaves malformed or invalid placeholders as text", () => {
    expect(parseVariables("{{}} {{ }} {{a b}} {{-x}} {{x.y}} {a} {{{b}}} {{c} }} {{d}")).toEqual([
      "b",
    ]);
  });

  it("limits names to 64 characters", () => {
    expect(parseVariables(`{{${"x".repeat(64)}}}`)).toHaveLength(1);
    expect(parseVariables(`{{${"x".repeat(65)}}}`)).toEqual([]);
  });

  it("isVariableName matches the parser", () => {
    expect(isVariableName("тема")).toBe(true);
    expect(isVariableName("a b")).toBe(false);
    expect(isVariableName("")).toBe(false);
  });
});

describe("renderPrompt", () => {
  it("fills values, then defaults, and keeps unfilled placeholders", () => {
    const result = renderPrompt(
      "Shot of {{subject}} at {{ time }}, {{style}}. Again: {{subject}}.",
      { subject: "a bus stop" },
      [{ name: "time", default: "dusk" }, { name: "style" }],
    );
    expect(result.text).toBe("Shot of a bus stop at dusk, {{style}}. Again: a bus stop.");
    expect(result.unfilled).toEqual(["style"]);
  });

  it("works with Cyrillic and German names and values", () => {
    const result = renderPrompt("Напиши письмо на тему «{{тема}}». Größe: {{Größe}}.", {
      тема: "отпуск в Мюнхене",
      Größe: "groß, ÄÖÜ ß",
    });
    expect(result).toEqual({
      text: "Напиши письмо на тему «отпуск в Мюнхене». Größe: groß, ÄÖÜ ß.",
      unfilled: [],
      invalid: [],
    });
  });

  it("never inserts a value that does not fit the type, nor the default in its place (#101)", () => {
    const defs: VariableDef[] = [
      { name: "lens", type: "select", options: ["35 mm", "85 mm"], default: "35 mm" },
      { name: "age", type: "number", min: 18, max: 99 },
    ];
    const render = (values: Record<string, string>) =>
      renderPrompt("{{lens}} {{age}}", values, defs);
    expect(render({ lens: "85 mm", age: "18" })).toEqual({
      text: "85 mm 18",
      unfilled: [],
      invalid: [],
    });
    expect(render({ lens: "50 mm" })).toEqual({
      text: "{{lens}} {{age}}",
      unfilled: ["age"],
      invalid: ["lens"],
    });
    for (const age of ["17", "100", "1e1", "abc", " 20"]) {
      expect(render({ age })).toMatchObject({ text: "35 mm {{age}}", invalid: ["age"] });
    }
  });

  it("treats an empty value as not given", () => {
    expect(renderPrompt("{{a}}", { a: "" }, [{ name: "a", default: "d" }]).text).toBe("d");
    expect(renderPrompt("{{a}}", { a: "" }).unfilled).toEqual(["a"]);
  });

  it("inserts values literally: no $-patterns, no recursion, no evaluation", () => {
    const result = renderPrompt("{{a}} {{b}}", { a: "$& $1 $$", b: "{{a}} ${process}" });
    expect(result.text).toBe("$& $1 $$ {{a}} ${process}");
  });

  it("leaves text without placeholders unchanged", () => {
    const body = "No variables here, just {braces} and {{ }}.";
    expect(renderPrompt(body, {})).toEqual({ text: body, unfilled: [], invalid: [] });
  });
});

describe("definitions", () => {
  it("syncDefinitions keeps known ones, adds new ones, drops unused ones", () => {
    expect(
      syncDefinitions("{{b}} {{c}}", [
        { name: "a", default: "x" },
        { name: "b", default: "y", description: "kept" },
      ]),
    ).toEqual([{ name: "b", default: "y", description: "kept" }, { name: "c" }]);
  });

  it("schema rejects duplicates, bad names and unknown fields", () => {
    expect(variableDefsSchema.safeParse([{ name: "тема", default: "x" }]).success).toBe(true);
    expect(variableDefsSchema.safeParse([{ name: "a" }, { name: "a" }]).success).toBe(false);
    expect(variableDefsSchema.safeParse([{ name: "a b" }]).success).toBe(false);
    expect(variableDefsSchema.safeParse([{ name: "a", color: "red" }]).success).toBe(false);
  });

  it("types: a choice needs options, a range must not be empty, the default has to fit (#101)", () => {
    const problem = (def: Omit<VariableDef, "name">) => variableProblem({ name: "a", ...def });
    expect(problem({ type: "select", options: ["x", "y"], default: "y" })).toBeNull();
    expect(problem({ type: "number", min: -1, max: 1, default: "0.5" })).toBeNull();
    expect(problem({ type: "select" })).toBe("options");
    expect(problem({ type: "select", options: ["x", "x"] })).toBe("options");
    expect(problem({ options: ["x"] })).toBe("options");
    expect(problem({ type: "number", min: 2, max: 1 })).toBe("range");
    expect(problem({ min: 1 })).toBe("range");
    expect(problem({ type: "select", options: ["x"], default: "z" })).toBe("default");
    expect(variableDefsSchema.safeParse([{ name: "a", type: "select" }]).success).toBe(false);
  });

  it("cleanDefinition drops empty fields and those of another type", () => {
    const def = { name: "a", default: "", description: "d", options: [" x ", "", "x"], min: 1 };
    expect(cleanDefinition({ ...def, type: "text" })).toEqual({ name: "a", description: "d" });
    expect(cleanDefinition({ ...def, type: "select" })).toEqual({
      name: "a",
      type: "select",
      description: "d",
      options: ["x"],
    });
    expect(cleanDefinition({ ...def, type: "number" })).toMatchObject({ type: "number", min: 1 });
  });
});

describe("tokenizePrompt", () => {
  it("splits text and placeholders and joins back to the body", () => {
    const body = "Hi {{ имя }}, {not} {{x}}{{x}} end";
    const segments = tokenizePrompt(body);
    expect(segments).toEqual([
      { text: "Hi " },
      { variable: "имя", placeholder: "{{ имя }}" },
      { text: ", {not} " },
      { variable: "x", placeholder: "{{x}}" },
      { variable: "x", placeholder: "{{x}}" },
      { text: " end" },
    ]);
    expect(segments.map((s) => ("text" in s ? s.text : s.placeholder)).join("")).toBe(body);
  });

  it("handles empty and placeholder-only bodies", () => {
    expect(tokenizePrompt("")).toEqual([]);
    expect(tokenizePrompt("{{a}}")).toEqual([{ variable: "a", placeholder: "{{a}}" }]);
  });
});

describe("invalidPlaceholders", () => {
  it("finds names that break the rules, each once", () => {
    expect(invalidPlaceholders("{{bad name}} {{ok}} {{ тема }} {{bad name}} {{}} {{-x}}")).toEqual([
      "{{bad name}}",
      "{{}}",
      "{{-x}}",
    ]);
    expect(invalidPlaceholders(`{{${"a".repeat(65)}}}`)).toHaveLength(1);
  });

  it("leaves single braces, open braces and line breaks alone", () => {
    expect(invalidPlaceholders("{a|b} {{ open\n}} { {x y} }")).toEqual([]);
  });
});
