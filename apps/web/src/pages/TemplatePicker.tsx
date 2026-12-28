import {
  BUILT_IN_TEMPLATE_IDS,
  BUILT_IN_TEMPLATES,
  type TemplateContent,
  type TemplateSummary,
} from "@prompt-hub/core";
import { TrashIcon } from "@primer/octicons-react";
import { FormControl, IconButton, Select, useConfirm } from "@primer/react";
import { useState } from "react";
import { ApiError, del, get } from "../api";
import { useI18n } from "../i18n";
import { showToast } from "../shell/Toasts";
import { useApi } from "../useApi";

const EMPTY: TemplateContent = { body: "", sections: null, variables: [], tags: [], meta: {} };

/** "Start from" in the New prompt form (#100): nothing, a built-in template or an own one. */
export function TemplatePicker({
  touched,
  onPick,
  onError,
}: {
  /** The text has been edited: ask before a template replaces it. */
  touched: boolean;
  onPick: (content: TemplateContent) => void;
  onError: (message: string | null) => void;
}) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const [own, reload] = useApi<{ templates: TemplateSummary[] }>("/api/templates");
  const [picked, setPicked] = useState("");
  const templates = own.state === "ok" ? own.data.templates : [];
  const pickedOwn = templates.find((x) => x.id === picked);

  async function attempt(action: () => Promise<void>) {
    onError(null);
    try {
      await action();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : t("error.generic"));
    }
  }

  async function pick(id: string) {
    if (
      touched &&
      !(await confirm({
        title: t("templates.replaceTitle"),
        content: t("templates.replaceBody"),
        confirmButtonContent: t("templates.replace"),
        cancelButtonContent: t("edit.keepEditing"),
        confirmButtonType: "danger",
      }))
    ) {
      return;
    }
    await attempt(async () => {
      const builtIn = BUILT_IN_TEMPLATE_IDS.find((b) => b === id);
      onPick(
        id === ""
          ? EMPTY
          : builtIn
            ? BUILT_IN_TEMPLATES[builtIn]
            : await get<TemplateContent>(`/api/templates/${id}`),
      );
      setPicked(id);
    });
  }

  async function remove(template: TemplateSummary) {
    const ok = await confirm({
      title: t("templates.delete"),
      content: t("templates.confirmDelete", { name: template.name }),
      confirmButtonContent: t("item.delete"),
      cancelButtonContent: t("item.cancel"),
      confirmButtonType: "danger",
    });
    if (!ok) return;
    await attempt(async () => {
      await del(`/api/templates/${template.id}`);
      showToast(t("toast.deleted", { name: template.name }));
      setPicked("");
      reload();
    });
  }

  return (
    <div className="ph-row ph-align-end">
      <div className="ph-grow">
        <FormControl>
          <FormControl.Label>{t("templates.start")}</FormControl.Label>
          <Select
            block
            value={picked}
            onChange={(e) => {
              void pick(e.target.value);
            }}
          >
            <Select.Option value="">{t("templates.none")}</Select.Option>
            <Select.OptGroup label={t("templates.builtIn")}>
              {BUILT_IN_TEMPLATE_IDS.map((id) => (
                <Select.Option key={id} value={id}>
                  {t(`templates.${id}`)}
                </Select.Option>
              ))}
            </Select.OptGroup>
            {templates.length > 0 && (
              <Select.OptGroup label={t("templates.own")}>
                {templates.map((x) => (
                  <Select.Option key={x.id} value={x.id}>
                    {x.name}
                  </Select.Option>
                ))}
              </Select.OptGroup>
            )}
          </Select>
        </FormControl>
      </div>
      {pickedOwn && (
        <IconButton
          icon={TrashIcon}
          variant="invisible"
          aria-label={t("templates.delete")}
          onClick={() => void remove(pickedOwn)}
        />
      )}
    </div>
  );
}
