/**
 * Starting points for a new prompt (feature 87, #100): four built-in ones and the user's own.
 * The built-in texts are English in every language of the app, because that is what the models
 * read best; their names are translated in the web app. Their tag says what the prompt is for
 * (video, image, …), so the tag filter doubles as a filter by type.
 */
import { z } from "zod";
import { metaSchema, type Meta } from "./meta";
import { joinSections, sectionsSchema, withJoinedText, type PromptSection } from "./sections";
import { tagsSchema } from "./tags";
import { MAX_PROMPT_BODY, variableDefsSchema, type VariableDef } from "./variables";

export const MAX_TEMPLATES = 50;
export const TEMPLATE_NAME_MAX = 100;

/** Everything a new prompt takes over from a template. */
export interface TemplateContent {
  body: string;
  sections: PromptSection[] | null;
  variables: VariableDef[];
  tags: string[];
  meta: Meta;
}

export interface TemplateSummary {
  id: string;
  name: string;
}

export const templateCreateSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(TEMPLATE_NAME_MAX),
    body: z.string().max(MAX_PROMPT_BODY),
    sections: sectionsSchema.nullable().default(null),
    variables: variableDefsSchema.default([]),
    tags: tagsSchema.default([]),
    meta: metaSchema.default({}),
  })
  .transform(withJoinedText);

const template = (
  tag: string,
  sections: PromptSection[],
  variables: VariableDef[],
  meta: Meta = {},
): TemplateContent => ({
  body: joinSections(sections),
  sections,
  variables,
  tags: [tag],
  meta,
});

export const BUILT_IN_TEMPLATES = {
  video: template(
    "video",
    [
      {
        name: "Subject",
        body: "{{subject}}. Keep face, hair and clothes the same in every shot.",
      },
      { name: "Setting", body: "{{place}}, {{daytime}}. The background does not change." },
      {
        name: "Shots",
        body: "Shot 1 (0-3 s): wide shot, the subject enters.\nShot 2 (3-6 s): medium shot, the main action.\nShot 3 (6-9 s): close-up, the reaction.",
      },
      { name: "Camera", body: "{{camera}}" },
      { name: "Light and style", body: "Natural light, realistic, film look." },
      { name: "Negative", body: "text, watermark, extra people, sudden cuts" },
    ],
    [
      { name: "subject", description: "Who or what is in the picture" },
      { name: "place", default: "an empty tram stop" },
      { name: "daytime", default: "evening" },
      { name: "camera", default: "slow dolly in" },
    ],
    { Duration: "9 s", "Aspect ratio": "16:9" },
  ),
  image: template(
    "image",
    [
      { name: "Positive", body: "{{subject}}, {{style}}, {{light}}, sharp focus, detailed" },
      { name: "Negative", body: "blurry, low quality, deformed hands, text, watermark" },
    ],
    [
      { name: "subject", description: "Who or what is in the picture" },
      { name: "style", default: "photo, 85 mm lens" },
      { name: "light", default: "soft window light" },
    ],
    {
      Size: "1024x1024",
      Steps: "30",
      note: "Flux works without a negative prompt by default: copy only the Positive part.",
    },
  ),
  system: template(
    "llm",
    [
      { name: "Role", body: "You are {{role}}. You help {{audience}}." },
      { name: "Task", body: "{{task}}" },
      {
        name: "Rules",
        body: "- Ask when something important is missing; do not guess.\n- Say so when you are not sure.\n- Answer in {{language}}.",
      },
      { name: "Output format", body: "A short answer first, then the details as a list." },
    ],
    [
      { name: "role", default: "an experienced editor" },
      { name: "audience", default: "people without prior knowledge" },
      { name: "task", description: "What the model has to do, in one or two sentences" },
      { name: "language", default: "the language of the question" },
    ],
  ),
  coding: template(
    "coding",
    [
      { name: "Goal", body: "{{goal}}" },
      { name: "Context", body: "Project: {{project}}. Read {{files}} before changing anything." },
      {
        name: "Constraints",
        body: "- Change only what the goal needs.\n- Follow the style of the existing code.\n- No new dependencies without asking.",
      },
      {
        name: "Done when",
        body: "- {{check}}\n- Tests and linters pass.\n- Report what was changed and what was not verified.",
      },
    ],
    [
      { name: "goal", description: "The result, not the steps" },
      { name: "project", description: "Name and stack" },
      { name: "files", default: "README.md" },
      { name: "check", description: "How to see that it works" },
    ],
  ),
} satisfies Record<string, TemplateContent>;

export type BuiltInTemplateId = keyof typeof BUILT_IN_TEMPLATES;
export const BUILT_IN_TEMPLATE_IDS = Object.keys(BUILT_IN_TEMPLATES) as BuiltInTemplateId[];
