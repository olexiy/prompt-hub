import {
  orderMeta,
  suggestSlug,
  syncDefinitions,
  type TemplateContent,
  type VariableDef,
  type Visibility,
} from "@prompt-hub/core";
import {
  Banner,
  Button,
  FormControl,
  Heading,
  Radio,
  RadioGroup,
  Textarea,
  TextInput,
} from "@primer/react";
import { useState } from "react";
import { ApiError, post } from "../api";
import { useI18n } from "../i18n";
import { TagChips } from "../shell/Tags";
import { SectionsEditor, type PromptText } from "./SectionsEditor";
import { TemplatePicker } from "./TemplatePicker";
import { filledDefs, PlaceholderWarning, VariableDefs } from "./VariableDefs";

/**
 * "New project" and "New prompt" form: name/title, URL slug suggested from it (editable), and a
 * description or the prompt text with its variables (#88), empty or from a template (#100). The server validates again; its message is shown on failure.
 */
export function CreateForm({
  kind,
  action,
  extra = {},
  urlPrefix,
  place,
  onCreated,
  onCancel,
}: {
  kind: "project" | "folder" | "prompt";
  action: string;
  /** Fields sent along, e.g. the folder a prompt or subfolder goes into. */
  extra?: Record<string, unknown>;
  urlPrefix: string;
  /** Name of the project or folder it goes into; none for a project. */
  place?: string;
  onCreated: (slug: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [text, setText] = useState<PromptText>({ body: "", sections: null });
  /** Text of the template picked last, to tell edits from it. */
  const [start, setStart] = useState("");
  const [extras, setExtras] = useState<Pick<TemplateContent, "tags" | "meta">>({
    tags: [],
    meta: {},
  });
  const [visibility, setVisibility] = useState<Visibility>("PRIVATE");
  const [defs, setDefs] = useState<VariableDef[]>([]);
  const variables = kind === "prompt" ? syncDefinitions(text.body, defs) : [];
  const metaNames = orderMeta(extras.meta).map(([k]) => k);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const effectiveSlug = slugTouched ? slug : suggestSlug(name);

  async function submit() {
    setBusy(true);
    setError(null);
    const fields =
      kind === "project"
        ? { slug: effectiveSlug, name, description, visibility }
        : kind === "folder"
          ? { slug: effectiveSlug, name }
          : {
              slug: effectiveSlug,
              title: name,
              ...text,
              ...extras,
              variables: filledDefs(variables),
            };
    const body = { ...extra, ...fields };
    try {
      await post(action, body);
      onCreated(effectiveSlug);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("error.generic"));
      setBusy(false);
    }
  }

  return (
    <form
      className="ph-box ph-form ph-pad"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Heading as="h2" className="ph-h2">
        {kind === "project"
          ? t("dashboard.newProject")
          : t(kind === "folder" ? "folder.newIn" : "project.newPromptIn", { name: place ?? "" })}
      </Heading>
      {error && (
        <Banner variant="critical" title={error} hideTitle description={error} layout="compact" />
      )}
      <FormControl required>
        <FormControl.Label>
          {kind === "prompt" ? t("form.title") : t("form.name")}
        </FormControl.Label>
        <TextInput
          block
          // The form opens on a click, so its first field takes the focus (#38).
          autoFocus
          value={name}
          maxLength={kind === "prompt" ? 200 : 100}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </FormControl>
      <FormControl required>
        <FormControl.Label>{t("form.slug")}</FormControl.Label>
        <TextInput
          block
          className="ph-mono"
          value={effectiveSlug}
          maxLength={64}
          onChange={(e) => {
            setSlugTouched(true);
            setSlug(e.target.value);
          }}
        />
        <FormControl.Caption>
          {t("form.slugHint", { url: `${urlPrefix}/${effectiveSlug || "…"}` })}
        </FormControl.Caption>
      </FormControl>
      {kind === "project" && (
        <FormControl>
          <FormControl.Label>{t("form.description")}</FormControl.Label>
          <Textarea
            block
            rows={3}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
            }}
          />
        </FormControl>
      )}
      {kind === "prompt" && (
        <>
          <TemplatePicker
            touched={text.body !== start}
            onError={setError}
            onPick={({ body, sections, variables: picked, tags, meta }) => {
              setText({ body, sections });
              setStart(body);
              setDefs(picked);
              setExtras({ tags, meta });
            }}
          />
          <SectionsEditor required value={text} onChange={setText} rows={10} />
          {(extras.tags.length > 0 || metaNames.length > 0) && (
            <div className="ph-stack ph-small">
              <TagChips tags={extras.tags} />
              {metaNames.length > 0 && (
                <p className="ph-muted ph-m0">
                  {t("import.meta", { names: metaNames.join(", ") })}
                </p>
              )}
            </div>
          )}
        </>
      )}
      {kind === "project" && (
        <RadioGroup
          name="visibility"
          onChange={(value) => {
            setVisibility(value === "PUBLIC" ? "PUBLIC" : "PRIVATE");
          }}
        >
          <RadioGroup.Label>{t("project.visibility")}</RadioGroup.Label>
          {(["PRIVATE", "PUBLIC"] as const).map((v) => (
            <FormControl key={v}>
              <Radio value={v} checked={visibility === v} />
              <FormControl.Label>
                {v === "PUBLIC" ? t("dashboard.public") : t("dashboard.private")}
              </FormControl.Label>
              <FormControl.Caption>
                {v === "PUBLIC" ? t("settings.makePublicHint") : t("form.privateHint")}
              </FormControl.Caption>
            </FormControl>
          ))}
        </RadioGroup>
      )}
      {kind === "prompt" && <PlaceholderWarning body={text.body} />}
      {variables.length > 0 && <VariableDefs defs={variables} onChange={setDefs} />}
      <div className="ph-row">
        <Button type="submit" variant="primary" loading={busy}>
          {t("form.create")}
        </Button>
        <Button onClick={onCancel}>{t("form.cancel")}</Button>
      </div>
    </form>
  );
}
