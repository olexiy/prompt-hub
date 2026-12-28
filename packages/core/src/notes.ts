/**
 * The owner's private notes on a prompt (feature 25, #106): what worked, which seed, ideas.
 * The limits keep all notes of one prompt inside one file of a project archive (256 KB).
 */
import { z } from "zod";

export const NOTE_MAX = 1500;
export const MAX_NOTES = 50;

const text = z.string().trim().min(1).max(NOTE_MAX);

export const noteCreateSchema = z.strictObject({
  text,
  /** Number of the version the note is about. */
  version: z.number().int().positive().nullable().default(null),
});
export const notePatchSchema = z.strictObject({ text });

export interface PromptNote {
  id: string;
  text: string;
  /** Null: about the prompt as a whole, or the version has been deleted. */
  version: number | null;
  createdAt: string;
  updatedAt: string;
}

/** Notes in a project archive, oldest first. An import has one version, so the link is dropped. */
export const bundleNotesSchema = z
  .array(
    z.strictObject({
      text,
      version: z.number().int().positive().nullable().default(null),
      createdAt: z.iso.datetime(),
    }),
  )
  .max(MAX_NOTES);
export type BundleNote = z.output<typeof bundleNotesSchema>[number];
