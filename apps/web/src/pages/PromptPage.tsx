import {
  renderPrompt,
  tokenizePrompt,
  valueToInsert,
  type PromptDetail,
  type VariableDef,
} from "@prompt-hub/core";
import {
  AlertIcon,
  CheckIcon,
  CopyIcon,
  DuplicateIcon,
  FileDirectoryIcon,
  HistoryIcon,
  PencilIcon,
  ProjectTemplateIcon,
  StarFillIcon,
  StarIcon,
  TrashIcon,
} from "@primer/octicons-react";
import {
  ActionList,
  ActionMenu,
  Banner,
  Button,
  Heading,
  IconButton,
  Label,
  useConfirm,
} from "@primer/react";
import { useRef, useState } from "react";
import { clearDraft, readDraft, type Draft } from "../drafts";
import { useI18n } from "../i18n";
import { showToast } from "../shell/Toasts";
import { ApiError, del, patch, put } from "../api";
import { navigate } from "../router";
import { useApi } from "../useApi";
import { TagEditor, tagSearch } from "../shell/Tags";
import { DuplicatePrompt } from "./DuplicatePrompt";
import { EditPrompt } from "./EditPrompt";
import { History } from "./History";
import { MetaBox } from "./MetaBox";
import { NotesBox } from "./NotesBox";
import { SaveTemplate } from "./SaveTemplate";
import { ValueSets } from "./ValueSets";
import { VariableInput } from "./VariableInput";

/** Prompt text with the variables filled in and marked. */
function Rendered({
  body,
  values,
  defs,
}: {
  body: string;
  values: Record<string, string>;
  defs: readonly VariableDef[];
}) {
  const byName = new Map(defs.map((d) => [d.name, d]));
  return tokenizePrompt(body).map((s, i) => {
    if ("text" in s) return s.text;
    const { value } = valueToInsert(byName.get(s.variable), values[s.variable]);
    return value !== null ? (
      <mark key={i} className="ph-var-filled" title={s.variable}>
        {value}
      </mark>
    ) : (
      <mark key={i} className="ph-var-empty">
        {s.placeholder}
      </mark>
    );
  });
}

/**
 * `/{handle}/{project}/{prompt}` (mockup: prompt): the body with variables filled in as you
 * type, the Variables panel and Copy. Rendering is the shared core function, so the copy is
 * exactly what the preview shows.
 */
export function PromptPage({
  handle,
  project,
  detail,
  onChanged,
}: {
  handle: string;
  project: string;
  detail: PromptDetail;
  /** Reload the prompt after a save, restore or delete of a version. */
  onChanged: () => void;
}) {
  const { t, locale } = useI18n();
  const confirm = useConfirm();
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const preview = useRef<HTMLDivElement & HTMLPreElement>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  /** Number of the section copied last; null for the whole prompt. */
  const [copiedPart, setCopiedPart] = useState<number | null>(null);
  const [starred, setStarred] = useState(detail.favourite);
  // Unsaved edits from an earlier visit (#103): offered until answered, then given to the editor.
  const draftKey = [handle, project, ...detail.folder, detail.slug].join("/");
  const [offered, setOffered] = useState(() =>
    detail.access === "owner" ? readDraft(draftKey) : null,
  );
  const [restored, setRestored] = useState<Draft | null>(null);
  const [mode, setMode] = useState<"view" | "edit" | "history" | "duplicate" | "template">("view");
  const isOwner = detail.access === "owner";
  const api = `/api/projects/${handle}/${project}`;
  const itemPath = [...detail.folder, detail.slug].join("/");
  const apiVersions = `${api}/versions/${itemPath}`;
  const apiMark = `${api}/mark/${itemPath}`;
  // Folder list for "Move", loaded once per prompt page (owner only: the endpoint is private).
  const [folders] = useApi<{ folders: { path: string[]; name: string }[] }>(
    isOwner ? `${api}/folders` : null,
  );

  /** "Portraits / Night": the names along a folder path, slugs only until they are loaded. */
  const folderName = (path: string[]) => {
    const all = folders.state === "ok" ? folders.data.folders : [];
    return path
      .map((slug, i) => {
        const key = path.slice(0, i + 1).join("/");
        return all.find((f) => f.path.join("/") === key)?.name ?? slug;
      })
      .join(" / ");
  };

  async function moveTo(to: string[]) {
    if (to.join("/") === detail.folder.join("/")) return;
    const from = detail.folder;
    const pathIn = (folder: string[]) => [...folder, detail.slug].join("/");
    try {
      await patch(`${api}/path/${itemPath}`, { to });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("error.generic"));
      return;
    }
    const name = to.length === 0 ? t("prompt.root") : folderName(to);
    showToast(t("toast.moved", { name }), async () => {
      await patch(`${api}/path/${pathIn(to)}`, { to: from });
      navigate(`/${handle}/${project}/${pathIn(from)}`);
    });
    navigate(`/${handle}/${project}/${pathIn(to)}`);
  }

  async function remove() {
    const ok = await confirm({
      title: t("prompt.delete"),
      content: t("prompt.confirmDelete", { name: detail.title }),
      confirmButtonContent: t("item.delete"),
      cancelButtonContent: t("item.cancel"),
      confirmButtonType: "danger",
    });
    if (!ok) return;
    await del(`${api}/path/${itemPath}`);
    showToast(t("toast.deleted", { name: detail.title }));
    navigate(["", handle, project, ...detail.folder].join("/"));
  }

  const { title, version } = detail;
  const defs = version.variables;
  const { text, unfilled, invalid } = renderPrompt(version.body, values, defs);

  const copiedAll = copyState === "copied" && copiedPart === null;

  async function star() {
    setStarred(!starred);
    try {
      await put(apiMark, { favourite: !starred });
    } catch (err) {
      setStarred(starred);
      setError(err instanceof ApiError ? err.message : t("error.generic"));
    }
  }

  /** Copies the whole prompt, or one section of it (#99). */
  async function copy(what = text, part: number | null = null, shown: Element | null = null) {
    setCopiedPart(part);
    try {
      await navigator.clipboard.writeText(what);
      setCopyState("copied");
      // For the "recently copied" list; the copy itself is done either way.
      if (isOwner) put(apiMark, { copied: true }).catch(() => undefined);
      window.setTimeout(() => {
        setCopyState((state) => (state === "copied" ? "idle" : state));
      }, 2000);
    } catch {
      setCopyState("failed");
      // The clipboard is blocked: select the text, so Ctrl+C is all that is left to do.
      const target = shown ?? preview.current;
      if (target) window.getSelection()?.selectAllChildren(target);
    }
  }

  return (
    <div className="ph-stack">
      <div className="ph-toolbar">
        <Heading as="h1" className="ph-h3 ph-title ph-grow">
          {title}
        </Heading>
        {isOwner && (
          <>
            <IconButton
              size="small"
              variant="invisible"
              icon={starred ? StarFillIcon : StarIcon}
              aria-label={t("prompts.star")}
              aria-pressed={starred}
              onClick={() => void star()}
            />
            <Button
              size="small"
              leadingVisual={PencilIcon}
              aria-pressed={mode === "edit"}
              aria-keyshortcuts="e"
              onClick={() => {
                setMode(mode === "edit" ? "view" : "edit");
              }}
            >
              {t("prompt.edit")}
            </Button>
            <Button
              size="small"
              leadingVisual={HistoryIcon}
              aria-pressed={mode === "history"}
              aria-keyshortcuts="h"
              count={detail.versionCount}
              onClick={() => {
                setMode(mode === "history" ? "view" : "history");
              }}
            >
              {t("prompt.history")}
            </Button>
            <Button
              size="small"
              leadingVisual={DuplicateIcon}
              aria-pressed={mode === "duplicate"}
              onClick={() => {
                setMode(mode === "duplicate" ? "view" : "duplicate");
              }}
            >
              {t("prompt.duplicate")}
            </Button>
            <Button
              size="small"
              leadingVisual={ProjectTemplateIcon}
              aria-pressed={mode === "template"}
              onClick={() => {
                setMode(mode === "template" ? "view" : "template");
              }}
            >
              {t("templates.save")}
            </Button>
            <ActionMenu>
              <ActionMenu.Button size="small" leadingVisual={FileDirectoryIcon}>
                {t("prompt.move")}
              </ActionMenu.Button>
              <ActionMenu.Overlay>
                <ActionList selectionVariant="single">
                  <ActionList.GroupHeading>{t("prompt.moveHint")}</ActionList.GroupHeading>
                  {[
                    { path: [] as string[], name: t("prompt.root") },
                    ...(folders.state === "ok" ? folders.data.folders : []),
                  ].map((f) => (
                    <ActionList.Item
                      key={f.path.join("/")}
                      selected={f.path.join("/") === detail.folder.join("/")}
                      onSelect={() => void moveTo(f.path)}
                    >
                      {f.path.length === 0 ? f.name : folderName(f.path)}
                    </ActionList.Item>
                  ))}
                </ActionList>
              </ActionMenu.Overlay>
            </ActionMenu>
            <Button
              size="small"
              variant="danger"
              leadingVisual={TrashIcon}
              onClick={() => void remove()}
            >
              {t("item.delete")}
            </Button>
          </>
        )}
      </div>
      {offered && (mode === "view" || mode === "edit") && (
        <Banner
          variant="warning"
          title={t("draft.title")}
          hideTitle
          description={t(offered.base === detail.updatedAt ? "draft.offer" : "draft.offerChanged", {
            date: new Intl.DateTimeFormat(locale, {
              dateStyle: "medium",
              timeStyle: "short",
            }).format(new Date(offered.savedAt)),
          })}
          primaryAction={
            <Banner.PrimaryAction
              onClick={() => {
                setRestored(offered);
                setOffered(null);
                setMode("edit");
              }}
            >
              {t("draft.restore")}
            </Banner.PrimaryAction>
          }
          secondaryAction={
            <Banner.SecondaryAction
              onClick={() => {
                // An edit going on has replaced it in the storage already; that one stays.
                if (readDraft(draftKey)?.savedAt === offered.savedAt) clearDraft(draftKey);
                setOffered(null);
              }}
            >
              {t("draft.discard")}
            </Banner.SecondaryAction>
          }
        />
      )}
      {error && (
        <p className="ph-warn ph-m0" role="alert">
          {error}
        </p>
      )}
      <TagEditor
        key={detail.tags.join(",")}
        tags={detail.tags}
        // A visitor has no search; the prompt's folder, filtered by the tag, is the next best.
        href={
          isOwner
            ? tagSearch
            : (tag) =>
                `${["", handle, project, ...detail.folder].join("/")}?tag=${encodeURIComponent(tag)}`
        }
        api={isOwner ? `${api}/path/${itemPath}` : null}
        onSaved={onChanged}
      />
      {mode === "edit" && (
        <EditPrompt
          key={restored?.savedAt ?? ""}
          detail={detail}
          draft={restored}
          draftKey={draftKey}
          api={api}
          urlPrefix={`${window.location.host}/${[handle, project, ...detail.folder].join("/")}`}
          onSaved={(slug) => {
            setRestored(null);
            setOffered(null);
            setMode("view");
            if (slug === detail.slug) onChanged();
            else navigate(["", handle, project, ...detail.folder, slug].join("/"));
          }}
          onCancel={() => {
            setRestored(null);
            setMode("view");
          }}
        />
      )}
      {mode === "duplicate" && (
        <DuplicatePrompt
          detail={detail}
          apiCopy={`${api}/copy/${itemPath}`}
          urlPrefix={[window.location.host, handle, project, ...detail.folder].join("/")}
          onCreated={(slug) => {
            navigate(["", handle, project, ...detail.folder, slug].join("/"));
          }}
          onCancel={() => {
            setMode("view");
          }}
        />
      )}
      {mode === "template" && (
        <SaveTemplate
          detail={detail}
          onDone={() => {
            setMode("view");
          }}
        />
      )}
      {mode === "history" && <History apiVersions={apiVersions} onChanged={onChanged} />}
      {mode === "view" && (
        <div className="ph-prompt">
          <div className="ph-box ph-main-col">
            <div className="ph-box-head">
              <Label variant="success">{t("prompt.live")}</Label>
              {isOwner && <b>v{version.number}</b>}
            </div>
            {version.sections ? (
              <div ref={preview} data-testid="prompt-preview">
                {version.sections.map((s, i) => (
                  <section key={s.name} className="ph-section" aria-label={s.name}>
                    <div className="ph-section-head">
                      <Heading as="h2" className="ph-h3 ph-grow">
                        {s.name}
                      </Heading>
                      <Button
                        size="small"
                        leadingVisual={
                          copyState === "copied" && copiedPart === i ? CheckIcon : CopyIcon
                        }
                        aria-label={t("sections.copy", { name: s.name })}
                        disabled={s.body.trim() === ""}
                        onClick={(e) =>
                          void copy(
                            renderPrompt(s.body, values, defs).text,
                            i,
                            e.currentTarget.closest("section")?.querySelector("pre") ?? null,
                          )
                        }
                      >
                        {copyState === "copied" && copiedPart === i
                          ? t("prompt.copiedShort")
                          : t("sections.copyShort")}
                      </Button>
                    </div>
                    <pre className="ph-prompt-body">
                      <Rendered body={s.body} values={values} defs={defs} />
                    </pre>
                  </section>
                ))}
              </div>
            ) : (
              <pre className="ph-prompt-body" ref={preview} data-testid="prompt-preview">
                <Rendered body={version.body} values={values} defs={defs} />
              </pre>
            )}
            <div className="ph-stats ph-muted">
              <span>{t("prompt.chars", { count: String(text.length) })}</span>
              <span>{t("prompt.variablesCount", { count: String(defs.length) })}</span>
            </div>
          </div>
          <aside className="ph-stack">
            <div className="ph-box">
              <form
                className="ph-form ph-pad"
                // Values that do not fit are explained below; they never stop the copy.
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  void copy();
                }}
              >
                <Heading as="h2" className="ph-h2">
                  {t("prompt.variables")}{" "}
                  <span className="ph-muted ph-small">{t("prompt.fillThenCopy")}</span>
                </Heading>
                {defs.length === 0 && <p className="ph-muted">{t("prompt.noVariables")}</p>}
                {defs.map((d) => (
                  <VariableInput
                    key={d.name}
                    def={d}
                    value={values[d.name] ?? ""}
                    onChange={(value) => {
                      setValues((v) => ({ ...v, [d.name]: value }));
                      setCopyState("idle");
                    }}
                  />
                ))}
                {unfilled.length > 0 && (
                  <p className="ph-warn" role="note">
                    <AlertIcon /> {t("prompt.unfilled", { names: unfilled.join(", ") })}
                  </p>
                )}
                {invalid.length > 0 && (
                  <p className="ph-warn" role="note">
                    <AlertIcon /> {t("vars.invalid", { names: invalid.join(", ") })}
                  </p>
                )}
                <Button
                  type="submit"
                  aria-keyshortcuts="c"
                  variant="primary"
                  leadingVisual={copiedAll ? CheckIcon : CopyIcon}
                  block
                >
                  {copiedAll
                    ? t("prompt.copiedShort")
                    : t(version.sections ? "sections.copyAll" : "prompt.copy")}
                </Button>
                <p className="ph-muted ph-small" aria-live="polite">
                  {copyState === "copied" && t("prompt.copied")}
                  {copyState === "failed" && t("prompt.copyFailed")}
                </p>
              </form>
              {isOwner && defs.length > 0 && (
                <ValueSets
                  apiValues={`${api}/values/${itemPath}`}
                  values={Object.fromEntries(defs.map((d) => [d.name, values[d.name] ?? ""]))}
                  onApply={(set) => {
                    setValues(set);
                    setCopyState("idle");
                  }}
                />
              )}
            </div>
            <MetaBox
              detail={detail}
              apiItem={isOwner ? `${api}/path/${itemPath}` : null}
              onSaved={onChanged}
            />
            {isOwner && <NotesBox detail={detail} apiNotes={`${api}/notes/${itemPath}`} />}
          </aside>
        </div>
      )}
    </div>
  );
}
