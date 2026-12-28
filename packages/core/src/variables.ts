/**
 * `{{variables}}` in prompt bodies (features 14–17, 21, 23): parsing, definitions and rendering.
 * Shared by the API (validation) and the web app (form, preview, copy), so both always agree.
 *
 * Syntax: `{{name}}` or `{{ name }}`. A name is 1–64 Unicode letters, digits, `_` or `-`
 * and starts with a letter, digit or `_` (so `{{тема}}` and `{{Größe}}` work). Anything else
 * between double braces is plain text and stays as written. Rendering is pure string
 * substitution: nothing is evaluated, and `$` patterns in values are inserted literally.
 */
import { z } from "zod";

export const VARIABLE_NAME_MAX = 64;
export const MAX_VARIABLES = 100;
/** Prompt bodies are text for an AI; 100k characters is far above any real prompt. */
export const MAX_PROMPT_BODY = 100_000;
const MAX_DEFAULT = 10_000;
const MAX_DESCRIPTION = 500;

const NAME = String.raw`[\p{L}\p{N}_][\p{L}\p{N}_-]{0,${String(VARIABLE_NAME_MAX - 1)}}`;
const NAME_PATTERN = new RegExp(`^${NAME}$`, "u");
/** New RegExp per use: global regexes carry `lastIndex` state between calls. */
const placeholderPattern = () => new RegExp(String.raw`\{\{\s*(${NAME})\s*\}\}`, "gu");

export function isVariableName(value: string): boolean {
  return NAME_PATTERN.test(value);
}

/** Variable names in order of first use, each once. */
export function parseVariables(body: string): string[] {
  const names = new Set<string>();
  for (const match of body.matchAll(placeholderPattern())) {
    if (match[1]) names.add(match[1]);
  }
  return [...names];
}

/**
 * `{{…}}` in one line that is not a placeholder because the name breaks the rules, as written and
 * each once (#88). It stays plain text on purpose; the editor points it out.
 */
export function invalidPlaceholders(body: string): string[] {
  const found = new Set<string>();
  for (const match of body.matchAll(/\{\{([^{}\n]{0,200})\}\}/g)) {
    if (!isVariableName((match[1] ?? "").trim())) found.add(match[0]);
  }
  return [...found];
}

export const VARIABLE_TYPES = ["text", "select", "number"] as const;
export type VariableType = (typeof VARIABLE_TYPES)[number];
export const MAX_OPTIONS = 50;
export const OPTION_MAX = 500;

export const variableDefSchema = z
  .strictObject({
    name: z.string().refine(isVariableName, "Invalid variable name"),
    /** None means text (#101). */
    type: z.enum(VARIABLE_TYPES).optional(),
    default: z.string().max(MAX_DEFAULT).optional(),
    description: z.string().max(MAX_DESCRIPTION).optional(),
    /** The choices of a `select`. */
    options: z.array(z.string().trim().min(1).max(OPTION_MAX)).max(MAX_OPTIONS).optional(),
    /** The range of a `number`, both ends included. */
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .refine((d) => variableProblem(d) === null, "Definition does not fit its type");
export interface VariableDef {
  name: string;
  type?: VariableType | undefined;
  default?: string | undefined;
  description?: string | undefined;
  options?: string[] | undefined;
  min?: number | undefined;
  max?: number | undefined;
}

/** Whether a variable accepts a value: one of its options, or a number in its range. */
export function acceptsValue(def: VariableDef | undefined, value: string): boolean {
  if (def?.type === "select") return (def.options ?? []).includes(value);
  if (def?.type !== "number") return true;
  if (!/^-?\d+(\.\d+)?$/.test(value)) return false;
  const n = Number(value);
  return n >= (def.min ?? -Infinity) && n <= (def.max ?? Infinity);
}

/** What is wrong with a definition: no usable options, an empty range, a default outside them. */
export function variableProblem(def: VariableDef): "options" | "range" | "default" | null {
  const { type = "text", options, min, max } = def;
  if (type === "select" ? !options?.length || new Set(options).size < options.length : options) {
    return "options";
  }
  const ranged = min !== undefined || max !== undefined;
  if (ranged && (type !== "number" || (min ?? -Infinity) > (max ?? Infinity))) return "range";
  return def.default && !acceptsValue(def, def.default) ? "default" : null;
}

/** A definition without empty or foreign fields, as it is stored and returned. */
export function cleanDefinition(def: VariableDef): VariableDef {
  const { name, type, description, min, max } = def;
  const options = [...new Set((def.options ?? []).map((o) => o.trim()).filter(Boolean))];
  return {
    name,
    ...(type && type !== "text" ? { type } : {}),
    ...(def.default ? { default: def.default } : {}),
    ...(description ? { description } : {}),
    ...(type === "select" ? { options } : {}),
    ...(type === "number" && min !== undefined ? { min } : {}),
    ...(type === "number" && max !== undefined ? { max } : {}),
  };
}

/** A version's definitions: at most 100, names unique. */
export const variableDefsSchema = z
  .array(variableDefSchema)
  .max(MAX_VARIABLES)
  .refine((defs) => new Set(defs.map((d) => d.name)).size === defs.length, "Duplicate variable");

/** Definitions for every variable in `body`, keeping existing ones and dropping unused ones. */
export function syncDefinitions(body: string, defs: readonly VariableDef[] = []): VariableDef[] {
  const byName = new Map(defs.map((d) => [d.name, d]));
  return parseVariables(body).map((name) => byName.get(name) ?? { name });
}

/** A prompt body split into plain text and placeholders, for highlighting in the UI. */
export type PromptSegment = { text: string } | { variable: string; placeholder: string };

export function tokenizePrompt(body: string): PromptSegment[] {
  const segments: PromptSegment[] = [];
  let last = 0;
  for (const match of body.matchAll(placeholderPattern())) {
    const [placeholder, name] = match;
    if (match.index > last) segments.push({ text: body.slice(last, match.index) });
    if (name) segments.push({ variable: name, placeholder });
    last = match.index + placeholder.length;
  }
  if (last < body.length) segments.push({ text: body.slice(last) });
  return segments;
}

export interface RenderResult {
  text: string;
  /** Variables with neither a value nor a default; their placeholders stay in `text`. */
  unfilled: string[];
  /** Variables given a value their type does not accept (#101); their placeholders stay too. */
  invalid: string[];
}

/** What goes in for a variable: the given value, else the default; null keeps the placeholder. */
export function valueToInsert(def: VariableDef | undefined, given: string | undefined) {
  const value = given || def?.default;
  if (!value) return { value: null, reason: "unfilled" as const };
  return acceptsValue(def, value) ? { value } : { value: null, reason: "invalid" as const };
}

/**
 * Fills placeholders: the given value, else the definition's default, else the placeholder
 * stays as written and the name is reported as unfilled. An empty string counts as not given; a
 * value that does not fit the variable's type is never inserted.
 */
export function renderPrompt(
  body: string,
  values: Readonly<Record<string, string | undefined>>,
  defs: readonly VariableDef[] = [],
): RenderResult {
  const byName = new Map(defs.map((d) => [d.name, d]));
  const missing = { unfilled: new Set<string>(), invalid: new Set<string>() };
  const text = body.replace(placeholderPattern(), (placeholder, name: string) => {
    const { value, reason } = valueToInsert(byName.get(name), values[name]);
    if (value !== null) return value;
    missing[reason].add(name);
    return placeholder;
  });
  return { text, unfilled: [...missing.unfilled], invalid: [...missing.invalid] };
}
