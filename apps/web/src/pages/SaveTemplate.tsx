import { TEMPLATE_NAME_MAX, type PromptDetail } from "@prompt-hub/core";
import { Banner, Button, FormControl, Heading, TextInput } from "@primer/react";
import { useState } from "react";
import { ApiError, post } from "../api";
import { useI18n } from "../i18n";
import { showToast } from "../shell/Toasts";

/** "Save as template" on a prompt (#100): its live version, tags and meta become a template. */
export function SaveTemplate({ detail, onDone }: { detail: PromptDetail; onDone: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(detail.title.slice(0, TEMPLATE_NAME_MAX));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const { body, sections, variables } = detail.version;
    try {
      await post("/api/templates", {
        name,
        body,
        sections,
        variables,
        tags: detail.tags,
        meta: detail.meta,
      });
      showToast(t("templates.saved"));
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("error.generic"));
      setBusy(false);
    }
  }

  return (
    <form
      className="ph-box ph-form ph-pad"
      aria-label={t("templates.save")}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Heading as="h2" className="ph-h2">
        {t("templates.save")}
      </Heading>
      <p className="ph-muted ph-m0">{t("templates.saveHint")}</p>
      {error && (
        <Banner variant="critical" title={error} hideTitle description={error} layout="compact" />
      )}
      <FormControl required>
        <FormControl.Label>{t("templates.name")}</FormControl.Label>
        <TextInput
          block
          autoFocus
          value={name}
          maxLength={TEMPLATE_NAME_MAX}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </FormControl>
      <div className="ph-row">
        <Button type="submit" variant="primary" loading={busy}>
          {t("form.save")}
        </Button>
        <Button onClick={onDone}>{t("form.cancel")}</Button>
      </div>
    </form>
  );
}
