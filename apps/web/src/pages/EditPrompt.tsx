import { syncDefinitions, type PromptDetail, type VariableDef } from "@prompt-hub/core";
import { Banner, Button, FormControl, TextInput, useConfirm } from "@primer/react";
import { useEffect, useRef, useState } from "react";
import { ApiError, patch, post, put } from "../api";
import { clearDraft, writeDraft, type Draft } from "../drafts";
import { useI18n } from "../i18n";
import { SectionsEditor, type PromptText } from "./SectionsEditor";
import { filledDefs, PlaceholderWarning, VariableDefs } from "./VariableDefs";
import { showToast } from "../shell/Toasts";

/**
 * Edit mode of a prompt: title, text and variable defaults/descriptions. "Save" edits the current
 * version in place; "Save as new version" keeps it in History and makes the edit the next one.
 * Title and URL slug are saved on their own (they are not versioned).
 */
export function EditPrompt({
  detail,
  draft,
  draftKey,
  api,
  urlPrefix,
  onSaved,
  onCancel,
}: {
  detail: PromptDetail;
  /** Unsaved edits to start from instead of the saved prompt (#103). */
  draft: Draft | null;
  draftKey: string;
  /** API address of the project. */
  api: string;
  urlPrefix: string;
  /** The slug may be a new one (#91). */
  onSaved: (slug: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState(draft?.title ?? detail.title);
  const [slug, setSlug] = useState(draft?.slug ?? detail.slug);
  // What the server has: it is ahead of `detail` when a later step of a save failed.
  const [savedSlug, setSavedSlug] = useState(detail.slug);
  const [text, setText] = useState<PromptText>(
    draft
      ? { body: draft.body, sections: draft.sections ?? null }
      : { body: detail.version.body, sections: detail.version.sections },
  );
  const { body, sections } = text;
  const [defs, setDefs] = useState<VariableDef[]>(draft?.variables ?? detail.version.variables);
  const [busy, setBusy] = useState<"save" | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Definitions follow the text as it is typed: new variables appear, removed ones disappear.
  const shown = syncDefinitions(body, defs);
  const confirm = useConfirm();
  const changed =
    body !== detail.version.body ||
    JSON.stringify(sections) !== JSON.stringify(detail.version.sections) ||
    JSON.stringify(shown) !== JSON.stringify(detail.version.variables);
  const dirty = changed || title !== detail.title || slug !== savedSlug;

  // Every edit goes to the draft at once, so there is no moment in which it could be lost. An
  // untouched editor leaves the stored draft alone: it may be the one still on offer.
  const stored = useRef(draft !== null);
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    if (dirty) {
      writeDraft(draftKey, {
        title,
        slug,
        body,
        sections,
        variables: defs,
        base: detail.updatedAt,
      });
      stored.current = true;
    } else if (stored.current) {
      clearDraft(draftKey);
      stored.current = false;
    }
  }, [dirty, draftKey, title, slug, body, sections, defs, detail.updatedAt]);

  /** The edit is over: saved, or thrown away on purpose. */
  function finish() {
    done.current = true;
    if (stored.current) clearDraft(draftKey);
  }

  /** Cancel asks before throwing edits away (UX review #38). */
  async function cancel() {
    if (
      dirty &&
      !(await confirm({
        title: t("edit.discardTitle"),
        content: t("edit.discardBody"),
        confirmButtonContent: t("edit.discard"),
        cancelButtonContent: t("edit.keepEditing"),
        confirmButtonType: "danger",
      }))
    ) {
      return;
    }
    finish();
    onCancel();
  }

  async function save(asNewVersion: boolean) {
    setBusy(asNewVersion ? "new" : "save");
    setError(null);
    try {
      const at = (kind: "path" | "versions", name: string) =>
        [api, kind, ...detail.folder, name].join("/");
      // First, because it is the only step likely to be refused (name taken, not a valid slug).
      if (slug !== savedSlug) {
        await patch(at("path", savedSlug), { slug });
        setSavedSlug(slug);
      }
      if (title.trim() !== detail.title) await patch(at("path", slug), { title });
      const apiVersions = at("versions", slug);
      const content = {
        body,
        sections,
        variables: filledDefs(shown),
      };
      // A new version only on request (even unchanged: a snapshot before experimenting).
      if (asNewVersion) await post(apiVersions, content);
      else if (changed) await put(apiVersions, content);
      showToast(t(asNewVersion ? "toast.newVersion" : "toast.saved"));
      finish();
      onSaved(slug);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("error.generic"));
      setBusy(null);
    }
  }

  return (
    <form
      className="ph-prompt"
      onSubmit={(e) => {
        e.preventDefault();
        void save(false);
      }}
    >
      <div className="ph-box ph-form ph-pad ph-main-col">
        {error && (
          <Banner variant="critical" title={error} hideTitle description={error} layout="compact" />
        )}
        <FormControl required>
          <FormControl.Label>{t("form.title")}</FormControl.Label>
          <TextInput
            block
            value={title}
            maxLength={200}
            onChange={(e) => {
              setTitle(e.target.value);
            }}
          />
        </FormControl>
        <FormControl required>
          <FormControl.Label>{t("form.slug")}</FormControl.Label>
          <TextInput
            block
            className="ph-mono"
            value={slug}
            maxLength={64}
            onChange={(e) => {
              setSlug(e.target.value);
            }}
          />
          <FormControl.Caption>
            {t("form.slugHint", { url: `${urlPrefix}/${slug || "…"}` })}
            {slug !== detail.slug && ` ${t("edit.slugChanges")}`}
          </FormControl.Caption>
        </FormControl>
        <SectionsEditor value={text} onChange={setText} rows={14} />
        <PlaceholderWarning body={body} />
        <p className="ph-muted ph-small">
          {t("edit.saveHint", { n: String(detail.version.number) })}
        </p>
        <div className="ph-row ph-wrap">
          <Button
            type="submit"
            variant="primary"
            loading={busy === "save"}
            disabled={busy !== null}
          >
            {t("form.save")}
          </Button>
          <Button loading={busy === "new"} disabled={busy !== null} onClick={() => void save(true)}>
            {t("prompt.saveVersion")}
          </Button>
          <Button onClick={() => void cancel()}>{t("form.cancel")}</Button>
        </div>
      </div>
      <aside className="ph-box ph-form ph-pad">
        <VariableDefs defs={shown} onChange={setDefs} />
      </aside>
    </form>
  );
}
