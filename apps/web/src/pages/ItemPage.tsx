import type { Access, ProjectItem } from "@prompt-hub/core";
import { Spinner } from "@primer/react";
import { useEffect } from "react";
import { useI18n } from "../i18n";
import { learnNames } from "../names";
import { useApi } from "../useApi";
import { FolderView } from "./FolderView";
import { NotFound } from "./Placeholder";
import { PromptPage } from "./PromptPage";

/**
 * Everything under `/{handle}/{project}`: the API resolves the path to the project root, a folder
 * or a prompt, and this page shows the matching view. The owner reads through the full API;
 * everyone else through the public one (#53), which answers 404 for private projects.
 */
export function ItemPage({
  access,
  handle,
  project,
  path,
  signedOut = false,
}: {
  access: Access;
  handle: string;
  project: string;
  path: string[];
  signedOut?: boolean;
}) {
  const { t } = useI18n();
  const base = `/api/${access === "owner" ? "projects" : "public/projects"}/${handle}/${project}`;
  const [loaded, reload] = useApi<ProjectItem>(
    path.length === 0 ? base : `${base}/path/${path.join("/")}`,
  );

  const crumbs = loaded.state === "ok" ? loaded.data.crumbs : null;
  const slugs = [project, ...path].join("/");
  useEffect(() => {
    if (crumbs) learnNames(handle, slugs.split("/"), crumbs);
  }, [handle, slugs, crumbs]);

  if (loaded.state === "loading") {
    return (
      <div className="ph-center">
        <Spinner />
      </div>
    );
  }
  if (loaded.state === "notFound") return <NotFound signedOut={signedOut} />;
  if (loaded.state === "error") return <p className="ph-muted">{t("error.load")}</p>;
  return loaded.data.kind === "folder" ? (
    <FolderView listing={loaded.data} onChanged={reload} />
  ) : (
    <PromptPage handle={handle} project={project} detail={loaded.data} onChanged={reload} />
  );
}
