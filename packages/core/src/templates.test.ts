import { describe, expect, it } from "vitest";
import { BUILT_IN_TEMPLATE_IDS, BUILT_IN_TEMPLATES, templateCreateSchema } from "./templates";
import { syncDefinitions } from "./variables";

describe("built-in templates (#100)", () => {
  it.each(BUILT_IN_TEMPLATE_IDS)("%s is a valid prompt and defines all its variables", (id) => {
    const content = BUILT_IN_TEMPLATES[id];
    expect(templateCreateSchema.parse({ name: id, ...content })).toEqual({ name: id, ...content });
    expect(syncDefinitions(content.body, content.variables)).toEqual(content.variables);
    for (const v of content.variables) expect(v.default ?? v.description).toBeTruthy();
  });
});
