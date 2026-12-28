import { PROMPT_SORTS, type PromptRef, type PromptSort } from "@prompt-hub/core";
import { StarFillIcon } from "@primer/octicons-react";
import { Heading, Select } from "@primer/react";
import { useState } from "react";
import { useI18n } from "../i18n";
import { RouterLink } from "../router";
import { useApi } from "../useApi";

function List({ handle, prompts }: { handle: string; prompts: PromptRef[] }) {
  return (
    <ul className="ph-side-list">
      {prompts.map((p) => {
        const path = [handle, p.project, ...p.folder, p.slug].join("/");
        return (
          <li key={path}>
            <RouterLink href={`/${path}`}>{p.title}</RouterLink>
            <div className="ph-muted ph-small">{p.projectName}</div>
          </li>
        );
      })}
    </ul>
  );
}

/** Dashboard sidebar (#104): starred prompts, and the first ten in the chosen order. */
export function PromptLists({ handle }: { handle: string }) {
  const { t } = useI18n();
  const [sort, setSort] = useState<PromptSort>("edited");
  const [starred] = useApi<{ prompts: PromptRef[] }>("/api/prompts?favourite=1&sort=title");
  const [recent] = useApi<{ prompts: PromptRef[] }>(`/api/prompts?sort=${sort}`);
  const favourites = starred.state === "ok" ? starred.data.prompts : [];

  return (
    <>
      <section className="ph-side" aria-label={t("prompts.favourites")}>
        <Heading as="h2" className="ph-h2">
          <StarFillIcon /> {t("prompts.favourites")}
        </Heading>
        {starred.state === "ok" && favourites.length === 0 && (
          <p className="ph-muted ph-small ph-m0">{t("prompts.noFavourites")}</p>
        )}
        <List handle={handle} prompts={favourites} />
      </section>
      <section className="ph-side" aria-label={t("project.prompts")}>
        <Heading as="h2" className="ph-h2">
          {t("project.prompts")}
        </Heading>
        <Select
          block
          aria-label={t("prompts.sort")}
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as PromptSort);
          }}
        >
          {PROMPT_SORTS.map((s) => (
            <Select.Option key={s} value={s}>
              {t(`prompts.${s}`)}
            </Select.Option>
          ))}
        </Select>
        {recent.state === "ok" && recent.data.prompts.length === 0 && (
          <p className="ph-muted ph-small ph-m0">
            {t(sort === "copied" ? "prompts.noCopied" : "prompts.none")}
          </p>
        )}
        <List handle={handle} prompts={recent.state === "ok" ? recent.data.prompts : []} />
      </section>
    </>
  );
}
