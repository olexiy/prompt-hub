/**
 * Personal API tokens (#84): shape of a token, its scopes, and the request to create one.
 * The token itself exists in clear text only in the answer that creates it.
 */
import { z } from "zod";
import { isValidSlug } from "./slug";

/** The scopes do not include each other: a `write:prompts` token cannot read. */
export const TOKEN_SCOPES = ["read", "write:prompts"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

export const TOKEN_PREFIX = "phub_";
/** 32 random bytes in base64url after the prefix. */
const TOKEN = new RegExp(`^${TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`);
export const isApiToken = (value: string): boolean => TOKEN.test(value);

/** Lifetimes offered in the form; a token without an end does not exist. */
export const TOKEN_DAYS = [7, 30, 90, 365] as const;
export const MAX_TOKENS = 20;

export const tokenCreateSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  scopes: z
    .array(z.enum(TOKEN_SCOPES))
    .min(1)
    .transform((scopes) => [...new Set(scopes)]),
  /** Slug of the only project the token may touch; null = all of the owner's projects. */
  project: z.string().refine(isValidSlug).nullable(),
  days: z.union(TOKEN_DAYS.map((d) => z.literal(d))),
  /** Asked again, so that a stolen session cannot leave a lasting key behind. */
  password: z.string().min(1).max(200),
});
export type TokenCreate = z.input<typeof tokenCreateSchema>;

export interface TokenSummary {
  id: string;
  name: string;
  scopes: TokenScope[];
  /** Slug and name of the project the token is limited to. */
  project: { slug: string; name: string } | null;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
}

/** Answer of `POST /api/tokens`, the only place where `token` ever appears. */
export interface TokenCreated extends TokenSummary {
  token: string;
}
