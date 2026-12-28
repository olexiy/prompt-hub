import type { ProjectSummary } from "@prompt-hub/core";
import { ArchiveIcon, EyeIcon, TrashIcon } from "@primer/octicons-react";
import {
  Banner,
  Button,
  FormControl,
  Heading,
  Textarea,
  TextInput,
  useConfirm,
} from "@primer/react";
import { useState } from "react";
import { ApiError, del, patch } from "../api";
import { useI18n } from "../i18n";
import { showToast } from "../shell/Toasts";
import { navigate } from "../router";
import { parseTags } from "../shell/Tags";

/**
 * Project settings (#51, mockup: project → Settings): name, URL slug and description; archive or
 * unarchive; delete for good after typing the project name. A new slug changes every URL of the
 * project, old links answer "not found".
 */
export function ProjectSettings({
  owner,
  project,
  onChanged,
  onClose,
}: {
  owner: string;
  project: ProjectSummary;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(project.name);
  const [slug, setSlug] = useState(project.slug);
  const [description, setDescription] = useState(project.description);
  const [topics, setTopics] = useState(project.tags.join(", "));
  const [confirmName, setConfirmName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const api = `/api/projects/${owner}/${project.slug}`;

  /** Runs one change; shows the server's message when it is refused. */
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("error.generic"));
    } finally {
      setBusy(false);
    }
  }

  const save = () => {
    const parsed = parseTags(topics);
    if ("invalid" in parsed) {
      setError(t("tags.invalid", { tag: parsed.invalid }));
      return;
    }
    void run(async () => {
      const saved = await patch<ProjectSummary>(api, {
        name,
        slug,
        description,
        tags: parsed.tags,
      });
      if (saved.slug !== project.slug) navigate(`/${owner}/${saved.slug}`);
      else onChanged();
      onClose();
    });
  };

  const toggleArchive = () =>
    run(async () => {
      await patch(api, { archived: !project.archived });
      showToast(t(project.archived ? "toast.unarchived" : "toast.archived"), async () => {
        await patch(api, { archived: project.archived });
        onChanged();
      });
      onChanged();
    });

  const confirm = useConfirm();
  const [notice, setNotice] = useState<string | null>(null);

  /** Going public is confirmed first, and says where the project can now be read (#38). */
  async function toggleVisibility() {
    const goPublic = project.visibility !== "PUBLIC";
    if (
      goPublic &&
      !(await confirm({
        title: t("settings.confirmPublicTitle", { name: project.name }),
        content: t("settings.makePublicHint"),
        confirmButtonContent: t("settings.makePublic"),
        cancelButtonContent: t("item.cancel"),
        confirmButtonType: "danger",
      }))
    ) {
      return;
    }
    setNotice(null);
    await run(async () => {
      await patch(api, { visibility: goPublic ? "PUBLIC" : "PRIVATE" });
      const url = `${window.location.origin}/${owner}/${project.slug}`;
      setNotice(goPublic ? t("settings.nowPublic", { url }) : t("settings.nowPrivate"));
      onChanged();
    });
  }

  const remove = () =>
    run(async () => {
      await del(api);
      showToast(t("toast.deleted", { name: project.name }));
      navigate("/");
    });

  return (
    <div className="ph-stack">
      {error && (
        <Banner variant="critical" title={error} hideTitle description={error} layout="compact" />
      )}
      {notice && (
        <Banner variant="success" title={notice} hideTitle description={notice} layout="compact" />
      )}
      <form
        className="ph-box ph-form ph-pad"
        aria-label={t("settings.projectTitle")}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Heading as="h2" className="ph-h2">
          {t("settings.projectTitle")}
        </Heading>
        <FormControl required>
          <FormControl.Label>{t("form.name")}</FormControl.Label>
          <TextInput
            block
            value={name}
            maxLength={100}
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
            value={slug}
            maxLength={64}
            onChange={(e) => {
              setSlug(e.target.value);
            }}
          />
          <FormControl.Caption>
            {slug === project.slug
              ? t("form.slugHint", { url: `${window.location.host}/${owner}/${slug}` })
              : t("settings.slugChange", { url: `${window.location.host}/${owner}/${slug}` })}
          </FormControl.Caption>
        </FormControl>
        <FormControl>
          <FormControl.Label>{t("form.description")}</FormControl.Label>
          <Textarea
            block
            rows={3}
            value={description}
            maxLength={1000}
            onChange={(e) => {
              setDescription(e.target.value);
            }}
          />
        </FormControl>
        <FormControl>
          <FormControl.Label>{t("tags.label")}</FormControl.Label>
          <TextInput
            block
            value={topics}
            placeholder={t("tags.placeholder")}
            onChange={(e) => {
              setTopics(e.target.value);
            }}
          />
          <FormControl.Caption>{t("tags.hint")}</FormControl.Caption>
        </FormControl>
        <div className="ph-row">
          <Button type="submit" variant="primary" loading={busy}>
            {t("form.save")}
          </Button>
          <Button onClick={onClose}>{t("form.cancel")}</Button>
        </div>
      </form>

      <section className="ph-box ph-danger" aria-label={t("settings.dangerZone")}>
        <Heading as="h2" className="ph-h2 ph-pad">
          {t("settings.dangerZone")}
        </Heading>
        <div className="ph-danger-row">
          <p className="ph-m0">
            <b>
              {project.visibility === "PUBLIC"
                ? t("settings.makePrivate")
                : t("settings.makePublic")}
            </b>
            <br />
            <span className="ph-muted">
              {project.visibility === "PUBLIC"
                ? t("settings.makePrivateHint")
                : t("settings.makePublicHint")}
            </span>
          </p>
          <Button leadingVisual={EyeIcon} disabled={busy} onClick={() => void toggleVisibility()}>
            {project.visibility === "PUBLIC" ? t("settings.makePrivate") : t("settings.makePublic")}
          </Button>
        </div>
        <div className="ph-danger-row">
          <p className="ph-m0">
            <b>{project.archived ? t("settings.unarchive") : t("settings.archive")}</b>
            <br />
            <span className="ph-muted">
              {project.archived ? t("settings.unarchiveHint") : t("settings.archiveHint")}
            </span>
          </p>
          <Button leadingVisual={ArchiveIcon} disabled={busy} onClick={() => void toggleArchive()}>
            {project.archived ? t("settings.unarchive") : t("settings.archive")}
          </Button>
        </div>
        <form
          className="ph-danger-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (confirmName === project.name) void remove();
          }}
        >
          <div className="ph-form">
            <p className="ph-m0">
              <b>{t("settings.deleteProject")}</b>
              <br />
              <span className="ph-muted">{t("settings.deleteHint")}</span>
            </p>
            <FormControl>
              <FormControl.Label>
                {t("settings.typeName", { name: project.name })}
              </FormControl.Label>
              <TextInput
                block
                autoComplete="off"
                value={confirmName}
                onChange={(e) => {
                  setConfirmName(e.target.value);
                }}
              />
            </FormControl>
          </div>
          <Button
            type="submit"
            variant="danger"
            leadingVisual={TrashIcon}
            disabled={busy || confirmName !== project.name}
          >
            {t("settings.deleteProject")}
          </Button>
        </form>
      </section>
    </div>
  );
}
