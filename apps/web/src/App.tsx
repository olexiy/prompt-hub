import { parseRoute, pickLocale, safeNext, type Locale, type Theme } from "@prompt-hub/core";
import { BaseStyles, Spinner } from "@primer/react";
import { ThemeProvider } from "@primer/react/next";
import { useEffect, useState, type ReactNode } from "react";
import { get, patch, post, type Me } from "./api";
import { ResetCallback } from "./auth/ResetCallback";
import { SignIn } from "./auth/SignIn";
import { clearAllDrafts } from "./drafts";
import { I18nProvider } from "./i18n";
import { Dashboard } from "./pages/Dashboard";
import { NotFound, Placeholder } from "./pages/Placeholder";
import { ItemPage } from "./pages/ItemPage";
import { SearchPage } from "./pages/SearchPage";
import { Settings } from "./pages/Settings";
import { navigate, usePathname, useQueryParam } from "./router";
import { Header, VisitorHeader } from "./shell/Header";
import { NavTree, useNavTree } from "./shell/NavTree";
import { Shortcuts } from "./shell/Shortcuts";
import { StaleBanner } from "./shell/StaleBanner";
import { Toaster } from "./shell/Toasts";

type Session = { kind: "loading" } | { kind: "signed-out" } | { kind: "signed-in"; me: Me };

/** Current session; the API renews an expired access token from the refresh cookie itself. */
async function resolveSession(): Promise<Session> {
  try {
    const { user } = await get<{ user: Me | null }>("/api/auth/session");
    return user ? { kind: "signed-in", me: user } : { kind: "signed-out" };
  } catch {
    return { kind: "signed-out" };
  }
}

const COLOR_MODE = { system: "auto", light: "light", dark: "dark" } as const;

/** Theme and language for the whole tree: the user's choice, or the browser's before sign-in. */
function Frame({ locale, theme, children }: { locale: Locale; theme: Theme; children: ReactNode }) {
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return (
    <ThemeProvider colorMode={COLOR_MODE[theme]}>
      {/* Theme variables live on the provider's element, so it paints the page background itself. */}
      <BaseStyles className="ph-root">
        <I18nProvider locale={locale}>
          <StaleBanner />
          {children}
          <Toaster />
          <Shortcuts />
        </I18nProvider>
      </BaseStyles>
    </ThemeProvider>
  );
}

/** Session gate, then the app shell: header plus the page for the current URL. */
export function App() {
  const pathname = usePathname();
  const searchQuery = useQueryParam("q");
  const searchTag = useQueryParam("tag");
  const next = useQueryParam("next");
  const route = parseRoute(pathname);
  const [session, setSession] = useState<Session>({ kind: "loading" });
  const tree = useNavTree();

  useEffect(() => {
    if (route.name === "resetCallback") return;
    let current = true;
    void resolveSession().then((s) => {
      if (current) setSession(s);
    });
    return () => {
      current = false;
    };
  }, [route.name]);

  const browserLocale = pickLocale(navigator.languages);
  const me = session.kind === "signed-in" ? session.me : null;
  const locale = me?.locale ?? browserLocale;
  // A theme picked in Settings shows at once, before it is saved (#92).
  const [preview, setPreview] = useState<Theme | null>(null);
  const theme = preview ?? me?.theme ?? "system";

  /** Applies the change at once and saves it; rolls back if the API refuses. */
  async function savePrefs(changes: Partial<Pick<Me, "locale" | "theme">>) {
    if (!me) return;
    setSession({ kind: "signed-in", me: { ...me, ...changes } });
    try {
      setSession({ kind: "signed-in", me: await patch<Me>("/api/me", changes) });
    } catch (err) {
      setSession({ kind: "signed-in", me });
      throw err;
    }
  }

  let content: ReactNode;
  if (route.name === "resetCallback") {
    content = (
      <ResetCallback
        onDone={() => {
          window.location.assign("/");
        }}
      />
    );
  } else if (session.kind === "loading") {
    content = (
      <main className="ph-center">
        <Spinner />
      </main>
    );
  } else if (!me && (route.name === "project" || route.name === "item")) {
    // A signed-out visitor: public projects read-only (#53), anything else is "not found".
    content = (
      <>
        <VisitorHeader route={route} />
        <main className="ph-page" id="content" tabIndex={-1}>
          <ItemPage
            key={pathname}
            access="public"
            signedOut
            handle={route.handle}
            project={route.project}
            path={route.name === "item" ? route.path : []}
          />
        </main>
      </>
    );
  } else if (!me) {
    content = (
      <SignIn
        onSignedIn={() => {
          void resolveSession().then((s) => {
            setSession(s);
            // Back to the page the visitor came from (#91).
            if (next && s.kind === "signed-in") navigate(safeNext(next), { replace: true });
          });
        }}
      />
    );
  } else {
    let page: ReactNode;
    if (route.name === "home") page = <Dashboard handle={me.handle} />;
    else if (route.name === "settings")
      page = <Settings me={me} onTheme={setPreview} onSave={savePrefs} />;
    else if (route.name === "search")
      page = <SearchPage handle={me.handle} query={searchQuery} tag={searchTag} />;
    else if (route.name === "notFound") page = <NotFound />;
    else if (route.name === "project" || route.name === "item") {
      // The project root, a folder or a prompt: the API resolves the path.
      page = (
        <ItemPage
          key={pathname}
          access={route.handle === me.handle ? "owner" : "public"}
          handle={route.handle}
          project={route.project}
          path={route.name === "item" ? route.path : []}
        />
      );
    } else page = <Placeholder route={route} />;
    content = (
      <>
        <Header
          me={me}
          route={route}
          treeOpen={tree.open}
          onTree={() => {
            tree.setOpen(!tree.open);
          }}
          onTheme={(next) => {
            setPreview(null);
            void savePrefs({ theme: next }).catch(() => undefined);
          }}
          onSignOut={() => {
            clearAllDrafts();
            void post("/api/auth/sign-out").finally(() => {
              setSession({ kind: "signed-out" });
            });
          }}
        />
        <div className={tree.open && tree.wide ? "ph-with-tree" : ""}>
          {tree.open && (
            <NavTree
              handle={me.handle}
              route={route}
              wide={tree.wide}
              onClose={() => {
                tree.setOpen(false);
              }}
            />
          )}
          <main className="ph-page" id="content" tabIndex={-1}>
            {page}
          </main>
        </div>
      </>
    );
  }

  return (
    <Frame locale={locale} theme={theme}>
      {content}
    </Frame>
  );
}
