/** Labels on versions (feature 6, #102): "best", "final" or any name, to find a good one again. */
import { z } from "zod";

export const MAX_LABELS = 10;
export const LABEL_NAME_MAX = 30;

/** Primer label colours; its green is left to the live version's badge. */
export const LABEL_COLORS = [
  "accent",
  "done",
  "attention",
  "severe",
  "danger",
  "sponsors",
] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

export interface VersionLabel {
  name: string;
  color: LabelColor;
}

/** All labels of one version; names differ even when upper and lower case are ignored. */
export const versionLabelsSchema = z.strictObject({
  labels: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(LABEL_NAME_MAX),
        color: z.enum(LABEL_COLORS),
      }),
    )
    .max(MAX_LABELS)
    .refine(
      (labels) => new Set(labels.map((l) => l.name.toLowerCase())).size === labels.length,
      "Duplicate label",
    ),
});
