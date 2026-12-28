import type { Db } from "@prompt-hub/db";
import type { AppUser } from "./auth/users";

/** Hono context types: Worker bindings plus per-request values set by middleware. */
export interface AppEnv {
  Bindings: Env;
  Variables: {
    db: Db;
    user: AppUser;
    /** Set for API tokens (#84): the project the token is limited to, null for all. */
    tokenProject?: string | null;
  };
}
