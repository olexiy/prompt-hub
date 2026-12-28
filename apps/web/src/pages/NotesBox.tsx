import { MAX_NOTES, NOTE_MAX, type PromptDetail, type PromptNote } from "@prompt-hub/core";
import { PencilIcon, TrashIcon } from "@primer/octicons-react";
import {
  Button,
  Checkbox,
  FormControl,
  Heading,
  IconButton,
  Textarea,
  useConfirm,
} from "@primer/react";
import { useState } from "react";
import { ApiError, del, patch, post } from "../api";
import { useI18n } from "../i18n";
import { useApi } from "../useApi";

/** The owner's own notes on a prompt (#106), newest first; plain text, never shown to visitors. */
export function NotesBox({ detail, apiNotes }: { detail: PromptDetail; apiNotes: string }) {
  const { t, locale } = useI18n();
  const confirm = useConfirm();
  const [loaded, reload] = useApi<{ notes: PromptNote[] }>(apiNotes);
  const [text, setText] = useState("");
  const [aboutVersion, setAboutVersion] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Kept while the list loads again after a change, so the box does not jump.
  const [shown, setShown] = useState<PromptNote[]>([]);
  if (loaded.state === "ok" && loaded.data.notes !== shown) setShown(loaded.data.notes);
  const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  async function run(action: () => Promise<unknown>, done: () => void) {
    setBusy(true);
    setError(null);
    try {
      await action();
      done();
      reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("error.generic"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(note: PromptNote) {
    const ok = await confirm({
      title: t("notes.delete"),
      content: t("notes.confirmDelete"),
      confirmButtonContent: t("item.delete"),
      cancelButtonContent: t("item.cancel"),
      confirmButtonType: "danger",
    });
    if (ok) {
      await run(
        () => del(`${apiNotes}?id=${note.id}`),
        () => {
          setEditing(null);
        },
      );
    }
  }

  return (
    <section className="ph-box" aria-label={t("notes.title")}>
      <div className="ph-box-head">
        <Heading as="h2" className="ph-h2">
          {t("notes.title")}
        </Heading>
        <span className="ph-muted ph-small">{t("notes.private")}</span>
      </div>
      <form
        className="ph-form ph-pad"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            () => post(apiNotes, { text, version: aboutVersion ? detail.version.number : null }),
            () => {
              setText("");
              setAboutVersion(false);
            },
          );
        }}
      >
        {error && (
          <p className="ph-warn" role="alert">
            {error}
          </p>
        )}
        <Textarea
          block
          rows={2}
          maxLength={NOTE_MAX}
          aria-label={t("notes.new")}
          placeholder={t("notes.placeholder")}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
          }}
        />
        <FormControl>
          <Checkbox
            checked={aboutVersion}
            onChange={(e) => {
              setAboutVersion(e.target.checked);
            }}
          />
          <FormControl.Label>
            {t("notes.aboutVersion", { n: String(detail.version.number) })}
          </FormControl.Label>
        </FormControl>
        <div>
          <Button
            type="submit"
            size="small"
            disabled={busy || text.trim() === "" || shown.length >= MAX_NOTES}
          >
            {t("notes.add")}
          </Button>
        </div>
      </form>
      {loaded.state === "error" && <p className="ph-muted ph-pad">{t("error.load")}</p>}
      <ul className="ph-notes" aria-label={t("notes.title")}>
        {shown.map((note) =>
          editing?.id === note.id ? (
            <li key={note.id}>
              <form
                className="ph-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    () => patch(`${apiNotes}?id=${note.id}`, { text: editing.text }),
                    () => {
                      setEditing(null);
                    },
                  );
                }}
              >
                <Textarea
                  block
                  autoFocus
                  rows={3}
                  maxLength={NOTE_MAX}
                  aria-label={t("notes.edit")}
                  value={editing.text}
                  onChange={(e) => {
                    setEditing({ id: note.id, text: e.target.value });
                  }}
                />
                <div className="ph-row">
                  <Button
                    type="submit"
                    size="small"
                    variant="primary"
                    disabled={busy || editing.text.trim() === ""}
                  >
                    {t("form.save")}
                  </Button>
                  <Button
                    size="small"
                    onClick={() => {
                      setEditing(null);
                    }}
                  >
                    {t("form.cancel")}
                  </Button>
                </div>
              </form>
            </li>
          ) : (
            <li key={note.id}>
              <p className="ph-note-text">{note.text}</p>
              <div className="ph-row ph-muted ph-small">
                <span className="ph-grow">
                  {when.format(new Date(note.createdAt))}
                  {note.version !== null && ` · v${String(note.version)}`}
                  {note.updatedAt !== note.createdAt && ` · ${t("notes.edited")}`}
                </span>
                <IconButton
                  size="small"
                  variant="invisible"
                  icon={PencilIcon}
                  aria-label={t("notes.edit")}
                  onClick={() => {
                    setEditing({ id: note.id, text: note.text });
                  }}
                />
                <IconButton
                  size="small"
                  variant="invisible"
                  icon={TrashIcon}
                  aria-label={t("notes.delete")}
                  onClick={() => void remove(note)}
                />
              </div>
            </li>
          ),
        )}
      </ul>
    </section>
  );
}
