/**
 * Navigation tree (#46): own projects → folders → prompts. Beside the page on wide screens, where
 * the choice to keep it open is remembered in this browser; a drawer from the left elsewhere.
 * Primer's TreeView brings the keyboard: arrows move, expand and collapse, Enter opens, letters
 * jump to a name.
 */
import type { ProjectSummary, ProjectTree, Route } from "@prompt-hub/core";
import { FileIcon, RepoIcon } from "@primer/octicons-react";
import { Dialog, TreeView } from "@primer/react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { onProjectsChanged } from "../api";
import { useI18n } from "../i18n";
import { handleLinkClick, navigate } from "../router";
import { useApi } from "../useApi";

const OPEN_KEY = "ph:tree";
const WIDE = "(min-width: 1280px)";

function subscribeWide(onChange: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => {
    query.removeEventListener("change", onChange);
  };
}

/** Whether the tree shows, and whether it stands beside the page or lies over it. */
export function useNavTree() {
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches);
  const [pinned, setPinned] = useState(() => {
    try {
      return localStorage.getItem(OPEN_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [drawer, setDrawer] = useState(false);
  const open = wide ? pinned : drawer;
  const setOpen = (next: boolean) => {
    if (!wide) {
      setDrawer(next);
      return;
    }
    setPinned(next);
    try {
      localStorage.setItem(OPEN_KEY, next ? "1" : "0");
    } catch {
      // Without storage the choice lasts until the page is closed.
    }
  };
  return { wide, open, setOpen };
}

type Open = ReadonlySet<string>;

interface Shared {
  /** URL of the page on the screen. */
  here: string;
  open: Open;
  onToggle: (href: string, expanded: boolean) => void;
  onOpen: () => void;
}

function Item({
  href,
  label,
  icon,
  shared: { here, open, onToggle, onOpen },
  children,
}: {
  href: string;
  label: string;
  icon: ReactNode;
  shared: Shared;
  /** The subtree of a project or folder. */
  children?: ReactNode;
}) {
  return (
    <TreeView.Item
      as="a"
      href={href}
      id={href}
      current={href === here}
      expanded={children ? open.has(href) : null}
      onExpandedChange={(expanded) => {
        onToggle(href, expanded);
      }}
      onSelect={(e) => {
        if (e.nativeEvent instanceof KeyboardEvent) {
          e.preventDefault();
          navigate(href);
        } else handleLinkClick(e as React.MouseEvent<HTMLElement>, href);
        if (e.defaultPrevented) onOpen();
      }}
    >
      <TreeView.LeadingVisual>{icon}</TreeView.LeadingVisual>
      {label}
      {children}
    </TreeView.Item>
  );
}

/** What lies directly in `path`: folders first, both sorted by name. */
function Level({
  tree,
  path,
  base,
  shared,
}: {
  tree: ProjectTree;
  path: string[];
  base: string;
  shared: Shared;
}) {
  const here = (p: string[]) =>
    p.length === path.length + 1 && path.every((segment, i) => p[i] === segment);
  const folders = tree.folders
    .filter((f) => here(f.path))
    .sort((a, b) => a.name.localeCompare(b.name));
  const prompts = tree.prompts
    .filter((p) => here(p.path))
    .sort((a, b) => a.title.localeCompare(b.title));
  return (
    <>
      {folders.map((f) => {
        const href = [base, ...f.path].join("/");
        return (
          <Item
            key={href}
            href={href}
            label={f.name}
            icon={<TreeView.DirectoryIcon />}
            shared={shared}
          >
            <TreeView.SubTree>
              <Level tree={tree} path={f.path} base={base} shared={shared} />
            </TreeView.SubTree>
          </Item>
        );
      })}
      {prompts.map((p) => {
        const href = [base, ...p.path].join("/");
        return <Item key={href} href={href} label={p.title} icon={<FileIcon />} shared={shared} />;
      })}
    </>
  );
}

function Project({
  handle,
  project,
  shared,
}: {
  handle: string;
  project: ProjectSummary;
  shared: Shared;
}) {
  const { t } = useI18n();
  const base = `/${handle}/${project.slug}`;
  const expanded = shared.open.has(base);
  const [loaded, reload] = useApi<ProjectTree>(
    expanded ? `/api/projects/${handle}/${project.slug}/tree` : null,
  );
  useEffect(() => onProjectsChanged(reload), [reload]);
  return (
    <Item href={base} label={project.name} icon={<RepoIcon />} shared={shared}>
      {/* Without `state`: Primer would announce loading in English, through an element whose
          inline style our CSP blocks. */}
      <TreeView.SubTree>
        {loaded.state === "ok" ? (
          <Level tree={loaded.data} path={[]} base={base} shared={shared} />
        ) : (
          <TreeView.Item id={`${base}#state`}>
            {t(loaded.state === "loading" ? "app.loading" : "error.load")}
          </TreeView.Item>
        )}
      </TreeView.SubTree>
    </Item>
  );
}

/** URLs of the project and folders the page lies in, itself included. */
function trail(route: Route): string[] {
  if (route.name !== "project" && route.name !== "item") return [];
  const segments = [route.handle, route.project, ...(route.name === "item" ? route.path : [])];
  return segments.slice(1).map((_, i) => `/${segments.slice(0, i + 2).join("/")}`);
}

function Tree({ handle, route, onOpen }: { handle: string; route: Route; onOpen: () => void }) {
  const { t } = useI18n();
  const [loaded, reload] = useApi<{ projects: ProjectSummary[] }>("/api/projects");
  useEffect(() => onProjectsChanged(reload), [reload]);
  const way = trail(route);
  const here = way.at(-1) ?? "";
  const [open, setOpen] = useState<Open>(() => new Set(way));
  // Going somewhere opens the way there; a branch closed by hand stays closed until then.
  const [seen, setSeen] = useState(here);
  if (seen !== here) {
    setSeen(here);
    setOpen(new Set([...open, ...way]));
  }

  if (loaded.state === "loading") return null;
  if (loaded.state !== "ok") return <p className="ph-muted ph-pad">{t("error.load")}</p>;
  const projects = loaded.data.projects
    .filter((p) => !p.archived)
    .sort((a, b) => a.name.localeCompare(b.name));
  if (projects.length === 0) return <p className="ph-muted ph-pad">{t("dashboard.emptyTitle")}</p>;
  const shared: Shared = {
    here,
    open,
    onOpen,
    onToggle: (href, expanded) => {
      const next = new Set(open);
      if (expanded) next.add(href);
      else next.delete(href);
      setOpen(next);
    },
  };
  return (
    <TreeView aria-label={t("tree.title")}>
      {projects.map((p) => (
        <Project key={p.slug} handle={handle} project={p} shared={shared} />
      ))}
    </TreeView>
  );
}

export function NavTree({
  handle,
  route,
  wide,
  onClose,
}: {
  handle: string;
  route: Route;
  wide: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  if (wide) {
    return (
      <nav className="ph-tree" id="nav-tree" aria-label={t("tree.title")}>
        <Tree handle={handle} route={route} onOpen={() => undefined} />
      </nav>
    );
  }
  return (
    <Dialog title={t("tree.title")} position="left" onClose={onClose}>
      <Tree handle={handle} route={route} onOpen={onClose} />
    </Dialog>
  );
}
