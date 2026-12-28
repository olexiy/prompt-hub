/**
 * Named parts of a prompt (features 9 and 20, #99): positive, negative, camera, … The full text
 * of a prompt stays its `body`; when it has sections, the body is always their texts joined by
 * an empty line. Everything that reads the body (copy all, search, diff, public pages, variables)
 * therefore works the same with and without sections.
 */
import { z } from "zod";
import { MAX_PROMPT_BODY } from "./variables";

export const MAX_SECTIONS = 20;
export const SECTION_NAME_MAX = 50;

export interface PromptSection {
  name: string;
  body: string;
}

const key = (name: string) => name.trim().toLowerCase();

/** Names differ even when upper and lower case are ignored. */
export const hasDuplicateNames = (sections: readonly PromptSection[]): boolean =>
  new Set(sections.map((s) => key(s.name))).size < sections.length;

export const sectionsSchema = z
  .array(
    z.strictObject({
      // One line, because it becomes part of a marker line in `.md` files.
      name: z
        .string()
        .trim()
        .min(1)
        .max(SECTION_NAME_MAX)
        .regex(/^[^\r\n<>]*$/),
      body: z.string(),
    }),
  )
  .min(1)
  .max(MAX_SECTIONS)
  .refine((sections) => !hasDuplicateNames(sections), "Duplicate section name");

/** The full text. Empty sections leave no gap. */
export const joinSections = (sections: readonly PromptSection[]): string =>
  sections
    .map((s) => s.body)
    .filter((body) => body.trim() !== "")
    .join("\n\n");

/**
 * For schemas with `body` and `sections`: with sections the text is built from them, so the two
 * can never disagree; the length limit then applies to the whole text.
 */
export function withJoinedText<T extends { body: string; sections: PromptSection[] | null }>(
  input: T,
  ctx: z.RefinementCtx,
): T {
  const body = input.sections ? joinSections(input.sections) : input.body;
  if (body.length > MAX_PROMPT_BODY) ctx.addIssue({ code: "custom", message: "Text too long" });
  return { ...input, body };
}

export interface SectionChanges {
  added: string[];
  removed: string[];
  renamed: { from: string; to: string }[];
}

/** What happened to the parts between two versions; the order shows in the text itself. */
export function sectionChanges(
  before: readonly PromptSection[] | null,
  after: readonly PromptSection[] | null,
): SectionChanges {
  const old = before ?? [];
  const now = after ?? [];
  const removed = old.filter((s) => !now.some((n) => n.name === s.name));
  const added = now.filter((s) => !old.some((o) => o.name === s.name));
  const renamed: SectionChanges["renamed"] = [];
  // Same text under a new name: renamed.
  for (const gone of [...removed]) {
    const same = added.find((s) => s.body === gone.body && s.body.trim() !== "");
    if (!same) continue;
    renamed.push({ from: gone.name, to: same.name });
    removed.splice(removed.indexOf(gone), 1);
    added.splice(added.indexOf(same), 1);
  }
  return { added: added.map((s) => s.name), removed: removed.map((s) => s.name), renamed };
}

const marker = (name: string) => `<!-- section: ${name} -->`;

/** Text of a `.md` file: a marker line before each section. */
export const markSections = (sections: readonly PromptSection[]): string =>
  sections.map((s) => `${marker(s.name)}\n${s.body}`).join("\n\n");

/**
 * Reads `markSections` back. The names come from the front matter, so a line that only looks like
 * a marker stays text; null when a marker is missing (then the file is one plain text).
 */
export function splitSections(text: string, names: readonly string[]): PromptSection[] | null {
  const lines = text.split("\n");
  const starts: number[] = [];
  for (const name of names) {
    const at = lines.indexOf(marker(name), (starts.at(-1) ?? -1) + 1);
    if (at < 0) return null;
    starts.push(at);
  }
  // Text before the first marker belongs to no section: nothing may get lost.
  if (starts[0] !== 0) return null;
  return names.map((name, i) => {
    const end = starts[i + 1];
    const body = lines.slice((starts[i] ?? 0) + 1, end).join("\n");
    // The empty line before the next marker belongs to the layout.
    return { name, body: end === undefined ? body : body.replace(/\n$/, "") };
  });
}
