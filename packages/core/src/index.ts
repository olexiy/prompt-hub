/**
 * Shared domain code used by both the web app and the API: schemas, types and the
 * `{{variable}}` renderer.
 */

export * from "./comfy";
export * from "./diff";
export * from "./errors";
export * from "./id";
export * from "./mediameta";
export * from "./labels";
export * from "./meta";
export * from "./prefs";
export * from "./promptfile";
export * from "./projects";
export * from "./projectzip";
export * from "./notes";
export * from "./routes";
export * from "./search";
export * from "./valuesets";
export * from "./variables";
export * from "./sections";
export * from "./slug";
export * from "./tags";
export * from "./templates";
export * from "./tokens";

/** Product name shown in the UI and in API responses until the final name is chosen (#7). */
export const APP_NAME = "Prompt Hub";

/** Shape of the API health response, shared so the web app and the API cannot drift apart. */
export interface HealthResponse {
  status: "ok";
  app: typeof APP_NAME;
}
