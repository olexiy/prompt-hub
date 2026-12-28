/** Saved values for the variables of a prompt (feature 19, #101): "Maren, studio, 85 mm". */
import { z } from "zod";
import { isVariableName, MAX_VARIABLES } from "./variables";

export const MAX_VALUE_SETS = 50;
export const VALUE_SET_NAME_MAX = 100;

const name = z.string().trim().min(1).max(VALUE_SET_NAME_MAX);

/** Empty values are left out: applying the set then falls back to the default. */
const values = z
  .record(z.string().refine(isVariableName), z.string().max(10_000))
  .transform((v) => Object.fromEntries(Object.entries(v).filter(([, value]) => value !== "")))
  .refine((v) => Object.keys(v).length <= MAX_VARIABLES, "Too many values");

export const valueSetCreateSchema = z.strictObject({ name, values });
export const valueSetPatchSchema = z.strictObject({ name });

export interface ValueSet {
  id: string;
  name: string;
  values: Record<string, string>;
}
