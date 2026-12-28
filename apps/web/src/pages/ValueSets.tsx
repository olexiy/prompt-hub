import { MAX_VALUE_SETS, VALUE_SET_NAME_MAX, type ValueSet } from "@prompt-hub/core";
import { PencilIcon, PlusIcon, TrashIcon } from "@primer/octicons-react";
import { Button, IconButton, TextInput, useConfirm } from "@primer/react";
import { useState } from "react";
import { ApiError, del, patch, post } from "../api";
import { useI18n } from "../i18n";
import { useApi } from "../useApi";

/** Saved values of a prompt (#101): apply with one click, save the current ones, rename, delete. */
export function ValueSets({
  apiValues,
  values,
  onApply,
}: {
  /** `/api/projects/{handle}/{project}/values/{path}`. */
  apiValues: string;
  /** What the form holds now. */
  values: Record<string, string>;
  onApply: (values: Record<string, string>) => void;
}) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const [loaded, reload] = useApi<{ sets: ValueSet[] }>(apiValues);
  // Kept while the list loads again after a change, so the panel does not jump.
  const [shown, setShown] = useState<ValueSet[]>([]);
  if (loaded.state === "ok" && loaded.data.sets !== shown) setShown(loaded.data.sets);
  /** The name being typed: for a new set, or for the one with this id. */
  const [naming, setNaming] = useState<{ id: string | null; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      setNaming(null);
      reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("error.generic"));
    }
  }

  async function remove(set: ValueSet) {
    const ok = await confirm({
      title: t("sets.delete"),
      content: t("sets.confirmDelete", { name: set.name }),
      confirmButtonContent: t("item.delete"),
      cancelButtonContent: t("item.cancel"),
      confirmButtonType: "danger",
    });
    if (ok) await run(() => del(`${apiValues}?id=${set.id}`));
  }

  const nameForm = naming && (
    <form
      className="ph-row"
      onSubmit={(e) => {
        e.preventDefault();
        const { id, name } = naming;
        void run(() =>
          id === null
            ? post(apiValues, { name, values })
            : patch(`${apiValues}?id=${id}`, { name }),
        );
      }}
    >
      <div className="ph-grow">
        <TextInput
          block
          autoFocus
          size="small"
          aria-label={t("sets.name")}
          placeholder={t("sets.name")}
          maxLength={VALUE_SET_NAME_MAX}
          value={naming.name}
          onChange={(e) => {
            setNaming({ ...naming, name: e.target.value });
          }}
        />
      </div>
      <Button type="submit" size="small" disabled={naming.name.trim() === ""}>
        {t("form.save")}
      </Button>
      <Button
        size="small"
        onClick={() => {
          setNaming(null);
        }}
      >
        {t("form.cancel")}
      </Button>
    </form>
  );

  return (
    <section className="ph-form ph-pad ph-sets" aria-label={t("sets.title")}>
      {error && (
        <p className="ph-warn ph-m0" role="alert">
          {error}
        </p>
      )}
      {shown.length > 0 && (
        <ul className="ph-plain-list" aria-label={t("sets.title")}>
          {shown.map((set) =>
            naming?.id === set.id ? (
              <li key={set.id}>{nameForm}</li>
            ) : (
              <li key={set.id} className="ph-row">
                <div className="ph-grow ph-min0">
                  <Button
                    size="small"
                    block
                    alignContent="start"
                    aria-label={t("sets.apply", { name: set.name })}
                    onClick={() => {
                      onApply(set.values);
                    }}
                  >
                    {set.name}
                  </Button>
                </div>
                <IconButton
                  size="small"
                  variant="invisible"
                  icon={PencilIcon}
                  aria-label={t("sets.rename", { name: set.name })}
                  onClick={() => {
                    setNaming({ id: set.id, name: set.name });
                  }}
                />
                <IconButton
                  size="small"
                  variant="invisible"
                  icon={TrashIcon}
                  aria-label={t("sets.deleteNamed", { name: set.name })}
                  onClick={() => void remove(set)}
                />
              </li>
            ),
          )}
        </ul>
      )}
      {naming?.id === null ? (
        nameForm
      ) : (
        <div>
          <Button
            size="small"
            leadingVisual={PlusIcon}
            disabled={
              shown.length >= MAX_VALUE_SETS || Object.values(values).every((value) => value === "")
            }
            onClick={() => {
              setNaming({ id: null, name: "" });
            }}
          >
            {t("sets.save")}
          </Button>
        </div>
      )}
    </section>
  );
}
